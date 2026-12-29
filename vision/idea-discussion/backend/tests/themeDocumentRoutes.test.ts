/**
 * テーマの参考資料を管理するAPIのテスト（issue #200）
 *
 * 目的: 管理者がテーマに参考資料を添付・一覧・テキスト編集・削除できることと、
 *       テーマのステータスに応じた変更の制限を、HTTP の振る舞いとして検証する。
 *       - draft: 理由なしで変更できる。変更履歴は残さない
 *       - active: 変更理由（reason）が必須。変更すると変更履歴を残す
 *       - closed / archived: 変更できない（409）
 *       - 1ファイル5MB、テーマ合計100万字を超える資料は登録できない
 *       - ソースガイドは、準備中のテーマでは自動で作らず、管理者の操作（一括作成・再生成）で作る。
 *         意見募集中のテーマでは、添付・編集の保存時に作り直す（issue #273）
 * 前提: 実際のルーター・multer・コントローラーを使い、Mongoose のモデルだけを
 *       メモリ上の偽物（fakeDb）に置き換える。JWT の検証と管理者ユーザーの取得もモックする。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

/** メモリ上の参考資料の行 */
interface FakeThemeDocument {
  _id: string;
  themeId: string;
  fileName: string;
  fileType: string;
  text: string;
  sourceGuide?: { summary: string; topics: string[] } | null;
  sourceGuideStatus?: string;
  sourceGuideRevision?: number;
  textRevision?: number;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

const fixtures = vi.hoisted(() => ({
  themeId: "650000000000000000000001",
  otherThemeId: "650000000000000000000002",
  missingThemeId: "650000000000000000000099",
  // トークンは Authorization ヘッダに載せるため ASCII にする
  adminToken: "token-of-general-affairs-admin",
  editorToken: "token-of-editor-without-admin-role",
  adminUserId: "650000000000000000000010",
  editorUserId: "650000000000000000000011",
}));

/** テストごとに作り直す、メモリ上のデータベース */
const fakeDb = vi.hoisted(() => ({
  themes: new Map<string, { _id: string; status: string }>(),
  documents: [] as FakeThemeDocument[],
  changeLogs: [] as Record<string, unknown>[],
  nextId: 1,
}));

vi.mock("../models/Theme.js", () => ({
  default: {
    findById: vi.fn((id: string) => ({
      select: () => ({
        lean: async () => fakeDb.themes.get(id) ?? null,
      }),
    })),
  },
}));

vi.mock("../models/ThemeDocument.js", () => {
  /**
   * 検索条件に合う行かを判定する（指定のない項目は問わない）
   *
   * MongoDB と同じく、項目のない行は値の一致では見つからず、{ $in: [..., null] } なら見つかる
   */
  const matches = (doc: FakeThemeDocument, filter: Record<string, unknown>) =>
    Object.entries(filter).every(([key, expected]) => {
      const actual = (doc as unknown as Record<string, unknown>)[key];
      if (
        typeof expected === "object" &&
        expected !== null &&
        "$in" in expected
      ) {
        return (expected as { $in: unknown[] }).$in.includes(actual ?? null);
      }
      return actual === expected;
    });
  /** $set と $inc を行に適用する */
  const applyUpdate = (
    doc: FakeThemeDocument,
    update: { $set?: Partial<FakeThemeDocument>; $inc?: Record<string, number> }
  ) => {
    Object.assign(doc, update.$set ?? {});
    const record = doc as unknown as Record<string, number | undefined>;
    for (const [key, amount] of Object.entries(update.$inc ?? {})) {
      record[key] = (record[key] ?? 0) + amount;
    }
  };
  return {
    default: {
      find: vi.fn((filter: { themeId: string }) => ({
        sort: () => ({
          lean: async () =>
            fakeDb.documents
              .filter((doc) => matches(doc, filter))
              .map((doc) => ({ ...doc })),
        }),
      })),
      create: vi.fn(
        async (
          input: Omit<FakeThemeDocument, "_id" | "createdAt" | "updatedAt"> & {
            _id?: string;
            createdAt?: Date;
            updatedAt?: Date;
          }
        ) => {
          const now = new Date("2026-12-04T09:00:00.000Z");
          const created: FakeThemeDocument = {
            createdAt: now,
            updatedAt: now,
            ...input,
            _id:
              input._id ??
              `65000000000000000000${String(fakeDb.nextId++).padStart(4, "0")}`,
          };
          fakeDb.documents.push(created);
          return { toObject: () => ({ ...created }) };
        }
      ),
      findOneAndUpdate: vi.fn(
        (
          filter: Record<string, unknown>,
          update: {
            $set?: Partial<FakeThemeDocument>;
            $inc?: Record<string, number>;
          }
        ) => ({
          lean: async () => {
            const found = fakeDb.documents.find((doc) => matches(doc, filter));
            if (!found) return null;
            applyUpdate(found, update);
            return { ...found };
          },
        })
      ),
      findOneAndDelete: vi.fn((filter: { _id: string; themeId: string }) => ({
        lean: async () => {
          const found = fakeDb.documents.find((doc) => matches(doc, filter));
          if (!found) return null;
          fakeDb.documents = fakeDb.documents.filter((doc) => doc !== found);
          return { ...found };
        },
      })),
      deleteOne: vi.fn(async (filter: { _id: string; themeId: string }) => {
        const before = fakeDb.documents.length;
        fakeDb.documents = fakeDb.documents.filter(
          (doc) => !matches(doc, filter)
        );
        return { deletedCount: before - fakeDb.documents.length };
      }),
    },
  };
});

vi.mock("../models/ThemeDocumentChangeLog.js", () => ({
  default: {
    create: vi.fn(async (input: Record<string, unknown>) => {
      fakeDb.changeLogs.push(input);
      return input;
    }),
  },
}));

// ソースガイドの生成（LLM）は起動されたことだけを観測する。費用の見積もりは実物を使う
vi.mock("../services/themeDocumentSourceGuide.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../services/themeDocumentSourceGuide.js")
  >()),
  scheduleSourceGuideGeneration: vi.fn(),
}));
// ソースガイドの生成に使うモデルは、テーマのパイプライン設定から決まる
vi.mock("../services/pipelineConfigService.js", () => ({
  resolveStageConfig: vi.fn().mockResolvedValue({
    model: "google/gemini-3.1-flash-lite",
    prompt: "参加者に分かりやすい言葉で要約してください。",
  }),
}));

vi.mock("../services/auth/authService.js", () => ({
  default: {
    verifyToken: vi.fn((token: string) => {
      if (token === fixtures.adminToken) return { id: fixtures.adminUserId };
      if (token === fixtures.editorToken) return { id: fixtures.editorUserId };
      throw new Error("トークンが無効です");
    }),
  },
}));
vi.mock("../models/AdminUser.js", () => ({
  default: {
    findById: vi.fn(async (id: string) => {
      if (id === fixtures.adminUserId) {
        return { _id: id, email: "soumu@example.co.jp", role: "admin" };
      }
      if (id === fixtures.editorUserId) {
        return { _id: id, email: "henshu@example.co.jp", role: "editor" };
      }
      return null;
    }),
  },
}));

import {
  MAX_THEME_DOCUMENT_TOTAL_CHARS,
  SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
} from "../constants/themeDocuments.js";
import ThemeDocument from "../models/ThemeDocument.js";
import ThemeDocumentChangeLog from "../models/ThemeDocumentChangeLog.js";
import themeDocumentRoutes from "../routes/themeDocumentRoutes.js";
import { scheduleSourceGuideGeneration } from "../services/themeDocumentSourceGuide.js";

/** server.ts と同じパスにルーターをマウントしたアプリを作る */
const createApp = () => {
  const app = express();
  app.use("/api/themes/:themeId/documents", themeDocumentRoutes);
  return app;
};

const documentsPath = (themeId: string = fixtures.themeId) =>
  `/api/themes/${themeId}/documents`;
const adminAuth = `Bearer ${fixtures.adminToken}`;

/** テーマを指定のステータスで登録する */
const givenTheme = (status: string, themeId: string = fixtures.themeId) => {
  fakeDb.themes.set(themeId, { _id: themeId, status });
};

/** 登録済みの参考資料を用意する */
const givenDocument = (
  overrides: Partial<FakeThemeDocument> = {}
): FakeThemeDocument => {
  const doc: FakeThemeDocument = {
    _id: `65000000000000000000${String(fakeDb.nextId++).padStart(4, "0")}`,
    themeId: fixtures.themeId,
    fileName: "就業規則.md",
    fileType: "md",
    text: "在宅勤務は週2日まで認められています。",
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    // 生成中の資料は、生成を始めたばかりとする（長く生成中のままの資料は、失敗として扱われる）
    updatedAt:
      overrides.sourceGuideStatus === "generating"
        ? new Date()
        : new Date("2026-12-01T09:00:00.000Z"),
    ...overrides,
  };
  fakeDb.documents.push(doc);
  return doc;
};

/** UTF-8 の Markdown 資料をアップロードする */
const uploadMarkdown = async (
  fileName: string,
  content: string,
  reason?: string
) => {
  const req = request(await listenOnLoopback(createApp()))
    .post(documentsPath())
    .set("Authorization", adminAuth);
  if (reason !== undefined) {
    req.field("reason", reason);
  }
  return req.attach("file", Buffer.from(content, "utf8"), fileName);
};

beforeEach(() => {
  fakeDb.themes.clear();
  fakeDb.documents = [];
  fakeDb.changeLogs = [];
  fakeDb.nextId = 1;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("認可", () => {
  test("ログインしていなければ 401 を返し、資料を登録しない", async () => {
    givenTheme("draft");

    const res = await request(await listenOnLoopback(createApp()))
      .post(documentsPath())
      .attach("file", Buffer.from("社外秘の資料", "utf8"), "メモ.txt");

    expect(res.status).toBe(401);
    expect(fakeDb.documents).toHaveLength(0);
  });

  test("admin 以外のロール（editor）には 403 を返す", async () => {
    givenTheme("draft");

    const res = await request(await listenOnLoopback(createApp()))
      .get(documentsPath())
      .set("Authorization", `Bearer ${fixtures.editorToken}`);

    expect(res.status).toBe(403);
  });
});

describe("GET 参考資料の一覧", () => {
  test("そのテーマの資料だけを、文字数と合計文字数・上限つきで返す", async () => {
    givenTheme("draft");
    givenDocument({ fileName: "就業規則.md", text: "在宅勤務は週2日まで" });
    givenDocument({
      themeId: fixtures.otherThemeId,
      fileName: "別テーマの資料.md",
      text: "別のテーマの資料です",
    });

    const res = await request(await listenOnLoopback(createApp()))
      .get(documentsPath())
      .set("Authorization", adminAuth);

    expect(res.status).toBe(200);
    expect(res.body.documents).toHaveLength(1);
    expect(res.body.documents[0]).toMatchObject({
      fileName: "就業規則.md",
      fileType: "md",
      text: "在宅勤務は週2日まで",
      charCount: 10,
    });
    expect(res.body.totalChars).toBe(10);
    expect(res.body.maxTotalChars).toBe(MAX_THEME_DOCUMENT_TOTAL_CHARS);
  });

  test("テーマが存在しなければ 404 を返す", async () => {
    const res = await request(await listenOnLoopback(createApp()))
      .get(documentsPath(fixtures.missingThemeId))
      .set("Authorization", adminAuth);

    expect(res.status).toBe(404);
  });

  test("テーマIDの形式が不正なら 400 を返す", async () => {
    const res = await request(await listenOnLoopback(createApp()))
      .get(documentsPath("不正なテーマID"))
      .set("Authorization", adminAuth);

    expect(res.status).toBe(400);
  });
});

describe("POST 参考資料の添付", () => {
  test("draft のテーマでは、理由なしで資料を登録でき、日本語のファイル名が化けない。変更履歴は残さない", async () => {
    givenTheme("draft");

    const res = await uploadMarkdown(
      "昨年度の経緯.md",
      "# 経緯\r\n予算の都合で見送られました。\r\n"
    );

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      fileName: "昨年度の経緯.md",
      fileType: "md",
      text: "# 経緯\n予算の都合で見送られました。",
    });
    expect(fakeDb.documents).toHaveLength(1);
    expect(fakeDb.documents[0]).toMatchObject({
      themeId: fixtures.themeId,
      fileName: "昨年度の経緯.md",
      createdBy: fixtures.adminUserId,
    });
    expect(fakeDb.changeLogs).toHaveLength(0);
  });

  test("ファイルが添付されていなければ 400 を返す", async () => {
    givenTheme("draft");

    const res = await request(await listenOnLoopback(createApp()))
      .post(documentsPath())
      .set("Authorization", adminAuth)
      .field("reason", "資料の追加");

    expect(res.status).toBe(400);
    expect(fakeDb.documents).toHaveLength(0);
  });

  test("対応していない形式は 400 と UNSUPPORTED_TYPE を返し、登録しない", async () => {
    givenTheme("draft");

    const res = await uploadMarkdown("予算表.xlsx", "表計算のデータ");

    expect(res.status).toBe(400);
    expect(res.body.code).toBe("UNSUPPORTED_TYPE");
    expect(fakeDb.documents).toHaveLength(0);
  });

  test("5MB を超えるファイルは 413 を返し、登録しない", async () => {
    givenTheme("draft");

    const res = await request(await listenOnLoopback(createApp()))
      .post(documentsPath())
      .set("Authorization", adminAuth)
      .attach(
        "file",
        Buffer.alloc(5 * 1024 * 1024 + 1, "あ"),
        "大きな資料.txt"
      );

    expect(res.status).toBe(413);
    expect(fakeDb.documents).toHaveLength(0);
  });

  test("登録するとテーマの合計が上限（100万字）を超える場合は 400 を返し、登録しない", async () => {
    givenTheme("draft");
    givenDocument({ text: "あ".repeat(MAX_THEME_DOCUMENT_TOTAL_CHARS - 5) });

    const res = await uploadMarkdown("追加の資料.md", "六文字の資料");

    expect(res.status).toBe(400);
    expect(fakeDb.documents).toHaveLength(1);
  });

  test("合計がちょうど上限（100万字）になる資料は登録できる", async () => {
    givenTheme("draft");
    givenDocument({ text: "あ".repeat(MAX_THEME_DOCUMENT_TOTAL_CHARS - 5) });

    const res = await uploadMarkdown("追加の資料.md", "五文字です");

    expect(res.status).toBe(201);
    expect(fakeDb.documents).toHaveLength(2);
  });

  test("active のテーマで理由がなければ 400 を返し、登録しない", async () => {
    givenTheme("active");

    const res = await uploadMarkdown("就業規則.md", "在宅勤務は週2日まで");

    expect(res.status).toBe(400);
    expect(fakeDb.documents).toHaveLength(0);
    expect(fakeDb.changeLogs).toHaveLength(0);
  });

  test("active のテーマで理由があれば登録し、追加の変更履歴（理由・変更者・本文）を残す", async () => {
    givenTheme("active");

    const res = await uploadMarkdown(
      "就業規則.md",
      "在宅勤務は週2日まで",
      "最新の就業規則を参照させるため"
    );

    expect(res.status).toBe(201);
    expect(fakeDb.documents).toHaveLength(1);
    expect(fakeDb.changeLogs).toEqual([
      expect.objectContaining({
        themeId: fixtures.themeId,
        documentId: fakeDb.documents[0]._id,
        action: "add",
        fileName: "就業規則.md",
        newText: "在宅勤務は週2日まで",
        reason: "最新の就業規則を参照させるため",
        changedBy: fixtures.adminUserId,
      }),
    ]);
  });

  test.each(["closed", "archived"])(
    "%s のテーマには資料を登録できず 409 を返す",
    async (status) => {
      givenTheme(status);

      const res = await uploadMarkdown(
        "就業規則.md",
        "在宅勤務は週2日まで",
        "終了後に資料を足したい"
      );

      expect(res.status).toBe(409);
      expect(fakeDb.documents).toHaveLength(0);
    }
  );
});

describe("PUT 参考資料のテキスト編集", () => {
  test("draft のテーマでは、理由なしでテキストを編集できる（改行をそろえ前後の空白を除く）", async () => {
    givenTheme("draft");
    const doc = givenDocument({
      text: "担当者: 山田太郎\n在宅勤務は週2日まで",
    });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "  担当者: （削除）\r\n在宅勤務は週2日まで  " });

    expect(res.status).toBe(200);
    expect(res.body.text).toBe("担当者: （削除）\n在宅勤務は週2日まで");
    expect(fakeDb.documents[0].text).toBe(
      "担当者: （削除）\n在宅勤務は週2日まで"
    );
    expect(fakeDb.changeLogs).toHaveLength(0);
  });

  test("テキストを編集すると、本文の版（textRevision）を1つ進める（引用した箇所が古い本文のものかを見分けるため。issue #273）", async () => {
    givenTheme("draft");
    const doc = givenDocument({
      text: "在宅勤務は週2日まで",
      textRevision: 3,
    });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "在宅勤務は週3日まで" });

    expect(res.status).toBe(200);
    expect(fakeDb.documents[0].textRevision).toBe(4);
  });

  test("内容の変わらない編集では、本文の版を進めない", async () => {
    givenTheme("draft");
    const doc = givenDocument({
      text: "在宅勤務は週2日まで",
      textRevision: 3,
    });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "在宅勤務は週2日まで" });

    expect(res.status).toBe(200);
    expect(fakeDb.documents[0].textRevision).toBe(3);
  });

  test("上限（100万字）ちょうどの長い資料でも、全文を送って編集できる（UTF-8 で約3MB の本文を受け取れる）", async () => {
    givenTheme("draft");
    const doc = givenDocument({ text: "在宅勤務は週2日まで" });
    const longText = "あ".repeat(MAX_THEME_DOCUMENT_TOTAL_CHARS);

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: longText });

    expect(res.status).toBe(200);
    expect(fakeDb.documents[0].text).toBe(longText);
  });

  test("空のテキストには編集できず 400 を返す", async () => {
    givenTheme("draft");
    const doc = givenDocument({ text: "在宅勤務は週2日まで" });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "   " });

    expect(res.status).toBe(400);
    expect(fakeDb.documents[0].text).toBe("在宅勤務は週2日まで");
  });

  test("編集後にテーマの合計が上限（100万字）を超える場合は 400 を返し、編集しない", async () => {
    givenTheme("draft");
    givenDocument({ text: "あ".repeat(MAX_THEME_DOCUMENT_TOTAL_CHARS - 10) });
    const doc = givenDocument({ text: "十文字の短い資料です" });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "十一文字の短い資料です" });

    expect(res.status).toBe(400);
    expect(fakeDb.documents[1].text).toBe("十文字の短い資料です");
  });

  test("別のテーマの資料は編集できず 404 を返す", async () => {
    givenTheme("draft");
    const doc = givenDocument({
      themeId: fixtures.otherThemeId,
      text: "別のテーマの資料の本文",
    });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "書き換えたい内容" });

    expect(res.status).toBe(404);
    expect(fakeDb.documents[0].text).toBe("別のテーマの資料の本文");
  });

  test("資料IDが大文字の16進表記でも、同じ資料として編集できる", async () => {
    givenTheme("draft");
    const doc = givenDocument({ _id: "65000000000000000000abcd" });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id.toUpperCase()}`)
      .set("Authorization", adminAuth)
      .send({ text: "在宅勤務は週3日まで" });

    expect(res.status).toBe(200);
    expect(fakeDb.documents[0].text).toBe("在宅勤務は週3日まで");
  });

  test("読み込んだ後に別の操作でテキストが変わっていたら 409 を返し、上書きしない", async () => {
    givenTheme("draft");
    const doc = givenDocument({ text: "別の管理者が保存した最新の本文" });
    // 準備: この編集が読み込む時点では、まだ古い本文が見えていた（その後に別の管理者が保存した）状況を再現する
    vi.mocked(ThemeDocument.find).mockReturnValueOnce({
      sort: () => ({
        lean: async () => [{ ...doc, text: "古い本文" }],
      }),
    } as never);

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "古い本文をもとに書き換えた本文" });

    expect(res.status).toBe(409);
    expect(fakeDb.documents[0].text).toBe("別の管理者が保存した最新の本文");
  });

  test("active のテーマで理由があれば編集し、変更前後のテキストを変更履歴に残す", async () => {
    givenTheme("active");
    const doc = givenDocument({ text: "在宅勤務は週2日まで" });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "在宅勤務は週3日まで", reason: "規程の改定を反映" });

    expect(res.status).toBe(200);
    expect(fakeDb.changeLogs).toEqual([
      expect.objectContaining({
        documentId: doc._id,
        action: "update",
        previousText: "在宅勤務は週2日まで",
        newText: "在宅勤務は週3日まで",
        reason: "規程の改定を反映",
        changedBy: fixtures.adminUserId,
      }),
    ]);
  });

  test("active のテーマで理由がなければ 400 を返し、編集しない", async () => {
    givenTheme("active");
    const doc = givenDocument({ text: "在宅勤務は週2日まで" });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "在宅勤務は週3日まで" });

    expect(res.status).toBe(400);
    expect(fakeDb.documents[0].text).toBe("在宅勤務は週2日まで");
  });

  test("active のテーマで内容が変わらない編集は 400 を返し、変更履歴を汚さない", async () => {
    givenTheme("active");
    const doc = givenDocument({ text: "在宅勤務は週2日まで" });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "在宅勤務は週2日まで", reason: "念のため保存" });

    expect(res.status).toBe(400);
    expect(fakeDb.changeLogs).toHaveLength(0);
  });
});

describe("active のテーマで変更履歴の保存に失敗したとき", () => {
  beforeEach(() => {
    vi.mocked(ThemeDocumentChangeLog.create).mockRejectedValueOnce(
      new Error("変更履歴の保存に失敗しました")
    );
  });

  test("添付は 500 を返し、登録した資料を取り消す（履歴のない変更を残さない）", async () => {
    givenTheme("active");

    const res = await uploadMarkdown(
      "就業規則.md",
      "在宅勤務は週2日まで",
      "最新の就業規則を参照させるため"
    );

    expect(res.status).toBe(500);
    expect(fakeDb.documents).toHaveLength(0);
  });

  test("編集は 500 を返し、テキストを編集前に戻す", async () => {
    givenTheme("active");
    const doc = givenDocument({ text: "在宅勤務は週2日まで" });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "在宅勤務は週3日まで", reason: "規程の改定を反映" });

    expect(res.status).toBe(500);
    expect(fakeDb.documents[0].text).toBe("在宅勤務は週2日まで");
    // 本文を戻すことも本文の変更として版を進める（編集後の版を指す引用を、戻した本文に当てはめないため）
    expect(fakeDb.documents[0].textRevision).toBe(2);
  });

  test("削除は 500 を返し、資料を元どおりに戻す", async () => {
    givenTheme("active");
    const doc = givenDocument({
      fileName: "就業規則.md",
      text: "古い就業規則の本文",
    });

    const res = await request(await listenOnLoopback(createApp()))
      .delete(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ reason: "古い規程を参照させないため" });

    expect(res.status).toBe(500);
    expect(fakeDb.documents).toEqual([
      expect.objectContaining({
        _id: doc._id,
        themeId: fixtures.themeId,
        fileName: "就業規則.md",
        text: "古い就業規則の本文",
      }),
    ]);
  });
});

describe("DELETE 参考資料の削除", () => {
  test("draft のテーマでは、理由なしで資料を削除できる", async () => {
    givenTheme("draft");
    const doc = givenDocument();

    const res = await request(await listenOnLoopback(createApp()))
      .delete(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth);

    expect(res.status).toBe(204);
    expect(fakeDb.documents).toHaveLength(0);
    expect(fakeDb.changeLogs).toHaveLength(0);
  });

  test("active のテーマで理由がなければ 400 を返し、削除しない", async () => {
    givenTheme("active");
    givenDocument();

    const res = await request(await listenOnLoopback(createApp()))
      .delete(`${documentsPath()}/${fakeDb.documents[0]._id}`)
      .set("Authorization", adminAuth);

    expect(res.status).toBe(400);
    expect(fakeDb.documents).toHaveLength(1);
  });

  test("active のテーマで理由があれば削除し、削除前のテキストを変更履歴に残す", async () => {
    givenTheme("active");
    const doc = givenDocument({ text: "古い就業規則の本文" });

    const res = await request(await listenOnLoopback(createApp()))
      .delete(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ reason: "古い規程を参照させないため" });

    expect(res.status).toBe(204);
    expect(fakeDb.documents).toHaveLength(0);
    expect(fakeDb.changeLogs).toEqual([
      expect.objectContaining({
        documentId: doc._id,
        action: "delete",
        fileName: "就業規則.md",
        previousText: "古い就業規則の本文",
        reason: "古い規程を参照させないため",
      }),
    ]);
  });

  test("存在しない資料の削除は 404 を返す", async () => {
    givenTheme("draft");

    const res = await request(await listenOnLoopback(createApp()))
      .delete(`${documentsPath()}/650000000000000000009999`)
      .set("Authorization", adminAuth);

    expect(res.status).toBe(404);
  });
});

describe("ソースガイド（issue #200）", () => {
  /** 生成済みのソースガイド */
  const readyGuide = {
    summary: "在宅勤務の日数と申請の方法を定めた規程です。",
    topics: ["在宅勤務の日数", "申請の方法"],
  };

  test("準備中のテーマで資料を添付しても、ソースガイドは作らず未作成（none）で登録する（API の費用を抑えるため）", async () => {
    givenTheme("draft");

    const res = await uploadMarkdown("就業規則.md", "在宅勤務は週2日まで");

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      sourceGuide: null,
      sourceGuideStatus: "none",
    });
    expect(fakeDb.documents[0]).toMatchObject({
      sourceGuide: null,
      sourceGuideStatus: "none",
    });
    expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
  });

  test("意見募集中のテーマで資料を添付すると、生成中の状態で登録し、添付したテキストでソースガイドの生成を起動する", async () => {
    givenTheme("active");

    const res = await uploadMarkdown(
      "就業規則.md",
      "在宅勤務は週2日まで",
      "最新の就業規則を参照させるため"
    );

    expect(res.status).toBe(201);
    expect(fakeDb.documents[0]).toMatchObject({
      sourceGuide: null,
      sourceGuideStatus: "generating",
    });
    expect(scheduleSourceGuideGeneration).toHaveBeenCalledWith({
      themeId: fixtures.themeId,
      documentId: fakeDb.documents[0]._id,
      fileName: "就業規則.md",
      text: "在宅勤務は週2日まで",
      // 生成の結果は、この版のままの資料にだけ保存される
      sourceGuideRevision: 1,
    });
  });

  test("準備中のテーマでテキストを編集すると、ソースガイドは作り直さず、古い（stale）にして管理者の確認用に残す", async () => {
    givenTheme("draft");
    const doc = givenDocument({
      text: "在宅勤務は週2日まで",
      sourceGuide: readyGuide,
      sourceGuideStatus: "ready",
      sourceGuideRevision: 3,
    });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "在宅勤務は週3日まで" });

    expect(res.status).toBe(200);
    expect(fakeDb.documents[0]).toMatchObject({
      text: "在宅勤務は週3日まで",
      sourceGuide: readyGuide,
      sourceGuideStatus: "stale",
      // 版を進め、編集前の本文で生成中だった結果を保存させない
      sourceGuideRevision: 4,
    });
    expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
  });

  test.each(["none", "failed"])(
    "準備中のテーマで、ソースガイドのない資料（%s）のテキストを編集すると、未作成（none）にする",
    async (sourceGuideStatus) => {
      givenTheme("draft");
      const doc = givenDocument({
        text: "在宅勤務は週2日まで",
        sourceGuide: null,
        sourceGuideStatus,
      });

      await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}`)
        .set("Authorization", adminAuth)
        .send({ text: "在宅勤務は週3日まで" });

      expect(fakeDb.documents[0]).toMatchObject({
        sourceGuide: null,
        sourceGuideStatus: "none",
      });
      expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
    }
  );

  test("意見募集中のテーマでテキストを編集すると、古いソースガイドを外して生成中にし、新しいテキストで生成を起動する", async () => {
    givenTheme("active");
    const doc = givenDocument({
      text: "在宅勤務は週2日まで",
      sourceGuide: readyGuide,
      sourceGuideStatus: "ready",
      sourceGuideRevision: 3,
    });

    const res = await request(await listenOnLoopback(createApp()))
      .put(`${documentsPath()}/${doc._id}`)
      .set("Authorization", adminAuth)
      .send({ text: "在宅勤務は週3日まで", reason: "規程の改定を反映" });

    expect(res.status).toBe(200);
    expect(fakeDb.documents[0]).toMatchObject({
      text: "在宅勤務は週3日まで",
      sourceGuide: null,
      sourceGuideStatus: "generating",
    });
    expect(scheduleSourceGuideGeneration).toHaveBeenCalledWith({
      themeId: fixtures.themeId,
      documentId: doc._id,
      fileName: doc.fileName,
      text: "在宅勤務は週3日まで",
      // 編集前の版（3）から1つ進めた版で生成する
      sourceGuideRevision: 4,
    });
  });

  test("添付・編集に失敗したときは、生成を起動しない", async () => {
    givenTheme("active");

    // 理由がないため拒否される
    const res = await uploadMarkdown("就業規則.md", "在宅勤務は週2日まで");

    expect(res.status).toBe(400);
    expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
  });

  test("一覧に、ソースガイドとその状態を含める", async () => {
    givenTheme("draft");
    givenDocument({ sourceGuide: readyGuide, sourceGuideStatus: "ready" });

    const res = await request(await listenOnLoopback(createApp()))
      .get(documentsPath())
      .set("Authorization", adminAuth);

    expect(res.body.documents[0]).toMatchObject({
      sourceGuide: readyGuide,
      sourceGuideStatus: "ready",
    });
  });

  test("一覧に、ソースガイドの作成に使うモデルと、資料ごとの作成の見積もり（呼び出し回数・トークン数）を含める", async () => {
    givenTheme("draft");
    // 3万字の資料は、全文を1回で読ませる
    givenDocument({ text: "あ".repeat(30_000), sourceGuideStatus: "none" });

    const res = await request(await listenOnLoopback(createApp()))
      .get(documentsPath())
      .set("Authorization", adminAuth);

    expect(res.body.sourceGuideModel).toBe("google/gemini-3.1-flash-lite");
    expect(res.body.documents[0].sourceGuideEstimate).toEqual({
      llmCalls: 1,
      inputTokens: 30_000,
      outputTokens: SOURCE_GUIDE_ESTIMATED_OUTPUT_TOKENS,
    });
  });

  describe("POST ソースガイドの一括作成", () => {
    const generatePath = () => `${documentsPath()}/source-guides/generate`;

    test("ソースガイドが未作成・古い・失敗の資料だけを生成中にして生成を起動し、202 を返す", async () => {
      givenTheme("draft");
      const missing = givenDocument({
        fileName: "制度要領.md",
        text: "支給の対象は市内在住の方です",
        sourceGuideStatus: "none",
      });
      const stale = givenDocument({
        fileName: "就業規則.md",
        text: "在宅勤務は週3日まで",
        sourceGuide: readyGuide,
        sourceGuideStatus: "stale",
        sourceGuideRevision: 2,
      });
      const failed = givenDocument({
        fileName: "議事録.md",
        sourceGuideStatus: "failed",
      });
      givenDocument({
        fileName: "作成済みの資料.md",
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });
      givenDocument({
        fileName: "作成中の資料.md",
        sourceGuideStatus: "generating",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .post(generatePath())
        .set("Authorization", adminAuth);

      expect(res.status).toBe(202);
      const startedIds = vi
        .mocked(scheduleSourceGuideGeneration)
        .mock.calls.map(([target]) => target.documentId);
      // 登録順に起動する
      expect(startedIds).toEqual([missing._id, stale._id, failed._id]);
      expect(scheduleSourceGuideGeneration).toHaveBeenCalledWith({
        themeId: fixtures.themeId,
        documentId: stale._id,
        fileName: "就業規則.md",
        text: "在宅勤務は週3日まで",
        sourceGuideRevision: 3,
      });
      expect(
        fakeDb.documents.map((doc) => [doc.fileName, doc.sourceGuideStatus])
      ).toEqual([
        ["制度要領.md", "generating"],
        ["就業規則.md", "generating"],
        ["議事録.md", "generating"],
        ["作成済みの資料.md", "ready"],
        ["作成中の資料.md", "generating"],
      ]);
      expect(res.body.documents).toHaveLength(5);
    });

    test("作成が必要な資料がなければ 400 を返し、何も起動しない", async () => {
      givenTheme("draft");
      givenDocument({ sourceGuide: readyGuide, sourceGuideStatus: "ready" });

      const res = await request(await listenOnLoopback(createApp()))
        .post(generatePath())
        .set("Authorization", adminAuth);

      expect(res.status).toBe(400);
      expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
    });

    test("closed のテーマでは作成できず 409 を返す", async () => {
      givenTheme("closed");
      givenDocument({ sourceGuideStatus: "none" });

      const res = await request(await listenOnLoopback(createApp()))
        .post(generatePath())
        .set("Authorization", adminAuth);

      expect(res.status).toBe(409);
      expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
    });

    test("別のテーマの資料は作成の対象にしない", async () => {
      givenTheme("draft");
      givenDocument({ sourceGuideStatus: "none" });
      givenDocument({
        themeId: fixtures.otherThemeId,
        sourceGuideStatus: "none",
      });

      await request(await listenOnLoopback(createApp()))
        .post(generatePath())
        .set("Authorization", adminAuth);

      expect(scheduleSourceGuideGeneration).toHaveBeenCalledTimes(1);
      expect(
        fakeDb.documents.find((doc) => doc.themeId === fixtures.otherThemeId)
          ?.sourceGuideStatus
      ).toBe("none");
    });
  });

  describe("PUT ソースガイドの編集", () => {
    const editedGuide = {
      summary:
        "在宅勤務の日数（週2日まで）と、前日までの申請を定めた規程です。",
      topics: ["在宅勤務の日数", "申請の期限"],
    };

    test("draft のテーマでは、理由なしで編集でき、前後の空白を除いて生成済みとして保存する。変更履歴は残さない", async () => {
      givenTheme("draft");
      const doc = givenDocument({
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send({
          summary: ` ${editedGuide.summary} `,
          topics: editedGuide.topics.map((topic) => ` ${topic}`),
        });

      expect(res.status).toBe(200);
      expect(fakeDb.documents[0]).toMatchObject({
        sourceGuide: editedGuide,
        sourceGuideStatus: "ready",
      });
      expect(fakeDb.changeLogs).toHaveLength(0);
    });

    test("生成に失敗した資料でも、管理者が書けば生成済みとして公開できる", async () => {
      givenTheme("draft");
      const doc = givenDocument({
        sourceGuide: null,
        sourceGuideStatus: "failed",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send(editedGuide);

      expect(res.status).toBe(200);
      expect(fakeDb.documents[0].sourceGuideStatus).toBe("ready");
    });

    test("active のテーマで理由があれば編集し、変更前後のソースガイドを変更履歴に残す", async () => {
      givenTheme("active");
      const doc = givenDocument({
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send({ ...editedGuide, reason: "申請の期限を要約に加えるため" });

      expect(res.status).toBe(200);
      expect(fakeDb.changeLogs).toEqual([
        expect.objectContaining({
          documentId: doc._id,
          action: "update_source_guide",
          fileName: doc.fileName,
          previousText:
            "要約: 在宅勤務の日数と申請の方法を定めた規程です。\n主なトピック: 在宅勤務の日数 / 申請の方法",
          newText:
            "要約: 在宅勤務の日数（週2日まで）と、前日までの申請を定めた規程です。\n主なトピック: 在宅勤務の日数 / 申請の期限",
          reason: "申請の期限を要約に加えるため",
          changedBy: fixtures.adminUserId,
        }),
      ]);
    });

    test("active のテーマで理由がなければ 400 を返し、編集しない", async () => {
      givenTheme("active");
      const doc = givenDocument({
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send(editedGuide);

      expect(res.status).toBe(400);
      expect(fakeDb.documents[0].sourceGuide).toEqual(readyGuide);
    });

    test("active のテーマで変更履歴の保存に失敗したら 500 を返し、編集前のソースガイドに戻す", async () => {
      givenTheme("active");
      const doc = givenDocument({
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });
      vi.mocked(ThemeDocumentChangeLog.create).mockRejectedValueOnce(
        new Error("変更履歴の保存に失敗しました")
      );

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send({ ...editedGuide, reason: "申請の期限を要約に加えるため" });

      expect(res.status).toBe(500);
      expect(fakeDb.documents[0]).toMatchObject({
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });
    });

    test("読み込んだ後に別の操作でソースガイドが変わっていたら 409 を返し、上書きしない", async () => {
      givenTheme("draft");
      const doc = givenDocument({
        sourceGuide: { summary: "別の管理者が保存した要約", topics: ["最新"] },
        sourceGuideStatus: "ready",
        sourceGuideRevision: 5,
      });
      // 準備: この編集が読み込む時点では、まだ1つ前の版が見えていた（その後に別の管理者が保存した）状況を再現する
      vi.mocked(ThemeDocument.find).mockReturnValueOnce({
        sort: () => ({
          lean: async () => [
            { ...doc, sourceGuide: readyGuide, sourceGuideRevision: 4 },
          ],
        }),
      } as never);

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send(editedGuide);

      expect(res.status).toBe(409);
      expect(fakeDb.documents[0].sourceGuide).toEqual({
        summary: "別の管理者が保存した要約",
        topics: ["最新"],
      });
    });

    test("変更履歴の保存に失敗しても、その間に別の管理者が保存した編集は取り消さない", async () => {
      givenTheme("active");
      const doc = givenDocument({
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
        sourceGuideRevision: 2,
      });
      const laterGuide = {
        summary: "後から別の管理者が保存した要約",
        topics: ["後の編集"],
      };
      // 準備: この編集の変更履歴を保存している間に、別の管理者が次の版を保存し、その後で履歴の保存が失敗する
      vi.mocked(ThemeDocumentChangeLog.create).mockImplementationOnce(
        async () => {
          Object.assign(fakeDb.documents[0], {
            sourceGuide: laterGuide,
            sourceGuideRevision: 4,
          });
          throw new Error("変更履歴の保存に失敗しました");
        }
      );

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send({ ...editedGuide, reason: "申請の期限を要約に加えるため" });

      expect(res.status).toBe(500);
      expect(fakeDb.documents[0].sourceGuide).toEqual(laterGuide);
    });

    test("生成中の資料は編集できず 409 を返す（生成の結果と競合するため）", async () => {
      givenTheme("draft");
      const doc = givenDocument({
        sourceGuide: null,
        sourceGuideStatus: "generating",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send(editedGuide);

      expect(res.status).toBe(409);
      expect(fakeDb.documents[0].sourceGuideStatus).toBe("generating");
    });

    test.each([
      ["要約が空", { summary: " ", topics: ["在宅勤務の日数"] }],
      ["トピックが0件", { summary: "規程の要約", topics: [] }],
      ["トピックが配列でない", { summary: "規程の要約", topics: "在宅勤務" }],
      [
        "空のトピックを含む",
        { summary: "規程の要約", topics: ["在宅勤務", ""] },
      ],
    ])("%s のソースガイドには編集できず 400 を返す", async (_label, body) => {
      givenTheme("draft");
      const doc = givenDocument({
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send(body);

      expect(res.status).toBe(400);
      expect(fakeDb.documents[0].sourceGuide).toEqual(readyGuide);
    });

    test("closed のテーマでは編集できず 409 を返す", async () => {
      givenTheme("closed");
      const doc = givenDocument({
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send({ ...editedGuide, reason: "終了後に直したい" });

      expect(res.status).toBe(409);
    });
  });

  describe("ソースガイドの項目がない古い資料（ソースガイドの導入前に登録した資料）", () => {
    test("再生成できる", async () => {
      givenTheme("draft");
      // 準備: DB に sourceGuide・sourceGuideStatus の項目自体がない
      const doc = givenDocument();

      const res = await request(await listenOnLoopback(createApp()))
        .post(`${documentsPath()}/${doc._id}/source-guide/regenerate`)
        .set("Authorization", adminAuth);

      expect(res.status).toBe(202);
      expect(fakeDb.documents[0].sourceGuideStatus).toBe("generating");
      expect(scheduleSourceGuideGeneration).toHaveBeenCalledTimes(1);
    });

    test("管理者がソースガイドを書ける", async () => {
      givenTheme("draft");
      const doc = givenDocument();

      const res = await request(await listenOnLoopback(createApp()))
        .put(`${documentsPath()}/${doc._id}/source-guide`)
        .set("Authorization", adminAuth)
        .send({ summary: "在宅勤務の規程です。", topics: ["在宅勤務"] });

      expect(res.status).toBe(200);
      expect(fakeDb.documents[0].sourceGuideStatus).toBe("ready");
    });

    test("一覧では未生成（none）として返す", async () => {
      givenTheme("draft");
      givenDocument();

      const res = await request(await listenOnLoopback(createApp()))
        .get(documentsPath())
        .set("Authorization", adminAuth);

      expect(res.body.documents[0]).toMatchObject({
        sourceGuide: null,
        sourceGuideStatus: "none",
      });
    });
  });

  describe("POST ソースガイドの再生成", () => {
    test("draft のテーマでは、生成中にして生成を起動し 202 を返す", async () => {
      givenTheme("draft");
      const doc = givenDocument({
        text: "在宅勤務は週2日まで",
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .post(`${documentsPath()}/${doc._id}/source-guide/regenerate`)
        .set("Authorization", adminAuth);

      expect(res.status).toBe(202);
      expect(fakeDb.documents[0].sourceGuideStatus).toBe("generating");
      expect(scheduleSourceGuideGeneration).toHaveBeenCalledWith({
        themeId: fixtures.themeId,
        documentId: doc._id,
        fileName: doc.fileName,
        text: "在宅勤務は週2日まで",
        sourceGuideRevision: 1,
      });
    });

    test("active のテーマで、公開中のソースガイドがあれば再生成できず 409 を返す（公開中の内容は編集で直す）", async () => {
      givenTheme("active");
      const doc = givenDocument({
        sourceGuide: readyGuide,
        sourceGuideStatus: "ready",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .post(`${documentsPath()}/${doc._id}/source-guide/regenerate`)
        .set("Authorization", adminAuth);

      expect(res.status).toBe(409);
      expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
    });

    test.each(["none", "failed"])(
      "active のテーマでも、公開中のソースガイドがなければ（%s）再生成できる",
      async (sourceGuideStatus) => {
        givenTheme("active");
        const doc = givenDocument({ sourceGuide: null, sourceGuideStatus });

        const res = await request(await listenOnLoopback(createApp()))
          .post(`${documentsPath()}/${doc._id}/source-guide/regenerate`)
          .set("Authorization", adminAuth);

        expect(res.status).toBe(202);
        expect(scheduleSourceGuideGeneration).toHaveBeenCalledTimes(1);
      }
    );

    test("生成中の資料は再生成できず 409 を返す", async () => {
      givenTheme("draft");
      const doc = givenDocument({
        sourceGuide: null,
        sourceGuideStatus: "generating",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .post(`${documentsPath()}/${doc._id}/source-guide/regenerate`)
        .set("Authorization", adminAuth);

      expect(res.status).toBe(409);
      expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
    });

    test("closed のテーマでは再生成できず 409 を返す", async () => {
      givenTheme("closed");
      const doc = givenDocument({
        sourceGuide: null,
        sourceGuideStatus: "failed",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .post(`${documentsPath()}/${doc._id}/source-guide/regenerate`)
        .set("Authorization", adminAuth);

      expect(res.status).toBe(409);
      expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
    });

    test("別のテーマの資料は再生成できず 404 を返す", async () => {
      givenTheme("draft");
      const doc = givenDocument({
        themeId: fixtures.otherThemeId,
        sourceGuideStatus: "failed",
      });

      const res = await request(await listenOnLoopback(createApp()))
        .post(`${documentsPath()}/${doc._id}/source-guide/regenerate`)
        .set("Authorization", adminAuth);

      expect(res.status).toBe(404);
      expect(scheduleSourceGuideGeneration).not.toHaveBeenCalled();
    });
  });
});
