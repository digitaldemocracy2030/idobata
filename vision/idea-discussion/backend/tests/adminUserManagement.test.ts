/**
 * 管理者ユーザーの一覧・更新・削除 API テスト（issue #194）
 *
 * 目的: GET /api/auth/users・PUT /api/auth/users/:id・DELETE /api/auth/users/:id が、
 *       admin だけに使え、管理者がいなくならないための制限を守ることを検証する。
 * 前提: 実際の authRoutes を server.ts と同じ /api/auth にマウントする。
 *       JWT の検証（authService.verifyToken）はトークン文字列からユーザーIDを引く形にモックする。
 *       AdminUser モデルは、メモリ上の配列でユーザーを保持する偽物に置き換える。
 *       protect は実物のため、削除したユーザーのトークンが使えなくなることも確かめられる。
 */
import express from "express";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { listenOnLoopback, request } from "./helpers/loopbackServer.js";

/** 偽の AdminUser が保持する1人分のデータ */
type StoredUser = {
  _id: string;
  name: string;
  email: string;
  password: string;
  role: "admin" | "editor" | "viewer";
  lastLogin: Date | null;
  createdAt: Date;
};

const fixtures = vi.hoisted(() => ({
  // トークンは Authorization ヘッダに載せるため ASCII にする
  tokenToUserId: {
    "token-of-office-admin": "6500000000000000000000aa",
    "token-of-second-admin": "650000000000000000000011",
    "token-of-editor": "650000000000000000000012",
    "token-of-viewer": "650000000000000000000013",
  } as Record<string, string>,
  // 大文字・小文字の違う ID でも同じユーザーと判定されることを確かめるため、英字を含める
  officeAdminId: "6500000000000000000000aa",
  secondAdminId: "650000000000000000000011",
  editorId: "650000000000000000000012",
  viewerId: "650000000000000000000013",
  // POST で作成したユーザーに振る ID
  createdUserId: "650000000000000000000020",
  missingUserId: "650000000000000000000099",
}));

/**
 * メモリ上の AdminUser。テストごとに users を入れ替える。
 * コントローラーとミドルウェアが使うクエリだけを実装する。
 */
const store = vi.hoisted(() => {
  const state: { users: StoredUser[] } = { users: [] };

  /** 保存済みデータから、save()・deleteOne() を持つドキュメントを作る */
  const toDocument = (stored: StoredUser) => {
    const loadedRole = stored.role;
    const doc = {
      ...stored,
      save: vi.fn(async () => {
        const index = state.users.findIndex((u) => u._id === doc._id);
        state.users[index] = {
          _id: doc._id,
          name: doc.name,
          email: doc.email,
          password: doc.password,
          // 実物の save() は、読んだ後に変えた項目だけを書く。役割を変えていなければ、保存済みの値を残す
          role: doc.role !== loadedRole ? doc.role : state.users[index].role,
          lastLogin: doc.lastLogin,
          createdAt: doc.createdAt,
        };
        return doc;
      }),
      deleteOne: vi.fn(async () => {
        state.users = state.users.filter((u) => u._id !== doc._id);
      }),
    };
    return doc;
  };

  /**
   * new AdminUser({...}).save() で作成するユーザー。
   * 実物と同じく、save() したときに保存される（スキーマの enum 検証は再現しない）。
   */
  class FakeAdminUser {
    _id = fixtures.createdUserId;
    name: string;
    email: string;
    password: string;
    role: StoredUser["role"];
    constructor(
      data: Pick<StoredUser, "name" | "email" | "password" | "role">
    ) {
      this.name = data.name;
      this.email = data.email;
      this.password = data.password;
      this.role = data.role;
    }
    async save() {
      state.users.push({
        _id: this._id,
        name: this.name,
        email: this.email,
        password: this.password,
        role: this.role,
        lastLogin: null,
        createdAt: new Date("2026-12-01T00:00:00Z"),
      });
      return this;
    }
  }

  const model = Object.assign(FakeAdminUser, {
    // 実物の findById は ID を ObjectId に変換するため、大文字の16進数も同じユーザーを指す
    findById: vi.fn(async (id: unknown) => {
      const found = state.users.find((u) => u._id === String(id).toLowerCase());
      return found ? toDocument(found) : null;
    }),
    find: vi.fn(() => ({
      sort: vi.fn(async () =>
        [...state.users]
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map(toDocument)
      ),
    })),
    findOne: vi.fn(
      async (filter: { email: string; _id?: { $ne: unknown } }) => {
        const found = state.users.find(
          (u) =>
            u.email === filter.email &&
            (filter._id === undefined || u._id !== String(filter._id.$ne))
        );
        return found ? toDocument(found) : null;
      }
    ),
    updateOne: vi.fn(
      async (
        filter: { _id: unknown; role?: StoredUser["role"] },
        update: { role: StoredUser["role"] }
      ) => {
        const found = state.users.find(
          (u) =>
            u._id === String(filter._id) &&
            (filter.role === undefined || u.role === filter.role)
        );
        if (found) found.role = update.role;
        return { matchedCount: found ? 1 : 0 };
      }
    ),
    deleteOne: vi.fn(
      async (filter: { _id: unknown; role?: { $ne: StoredUser["role"] } }) => {
        const before = state.users.length;
        state.users = state.users.filter(
          (u) =>
            !(
              u._id === String(filter._id) &&
              (filter.role === undefined || u.role !== filter.role.$ne)
            )
        );
        return { deletedCount: before - state.users.length };
      }
    ),
    countDocuments: vi.fn(
      async (filter: { role?: string } = {}) =>
        state.users.filter(
          (u) => filter.role === undefined || u.role === filter.role
        ).length
    ),
  });

  return { state, model };
});

vi.mock("../models/AdminUser.js", () => ({ default: store.model }));
vi.mock("../services/auth/authService.js", () => ({
  default: {
    authenticate: vi.fn(),
    verifyToken: vi.fn((token: string) => {
      const id = fixtures.tokenToUserId[token];
      if (!id) throw new Error("invalid token");
      return { id };
    }),
  },
}));

import authRoutes from "../routes/authRoutes.js";

const app = express();
app.use("/api/auth", authRoutes);

/** 研修事務局の管理者・もう1人の管理者・編集者の3人がいる状態を作る */
const seedUsers = () => {
  store.state.users = [
    {
      _id: fixtures.officeAdminId,
      name: "研修事務局 田中",
      email: "tanaka@example.com",
      password: "ハッシュ済みのパスワード（田中）",
      role: "admin",
      lastLogin: new Date("2026-11-30T09:00:00Z"),
      createdAt: new Date("2026-01-01T00:00:00Z"),
    },
    {
      _id: fixtures.secondAdminId,
      name: "人事部 佐藤",
      email: "sato@example.com",
      password: "ハッシュ済みのパスワード（佐藤）",
      role: "admin",
      lastLogin: null,
      createdAt: new Date("2026-02-01T00:00:00Z"),
    },
    {
      _id: fixtures.editorId,
      name: "広報 鈴木",
      email: "suzuki@example.com",
      password: "ハッシュ済みのパスワード（鈴木）",
      role: "editor",
      lastLogin: null,
      createdAt: new Date("2026-03-01T00:00:00Z"),
    },
  ];
};

const asOfficeAdmin = { Authorization: "Bearer token-of-office-admin" };
const asSecondAdmin = { Authorization: "Bearer token-of-second-admin" };
const asEditor = { Authorization: "Bearer token-of-editor" };
const asViewer = { Authorization: "Bearer token-of-viewer" };

/** 利用者画面の閲覧用の共有アカウント（viewer）を追加する */
const addSiteViewer = () => {
  store.state.users.push({
    _id: fixtures.viewerId,
    name: "閲覧用 共有アカウント",
    email: "viewer@example.com",
    password: "ハッシュ済みのパスワード（共有）",
    role: "viewer",
    lastLogin: null,
    createdAt: new Date("2026-04-01T00:00:00Z"),
  });
};

const findStored = (id: string) => store.state.users.find((u) => u._id === id);

/**
 * 2つ目のリクエストが admin を数える地点に来るのを待たずに先へ進む時間（ミリ秒）。
 * 先に書き込まれた降格のせいで、もう一方が認証で 403 になり数える地点に来ない場合に使う。
 */
const SECOND_REQUEST_WAIT_MS = 100;

/**
 * 2つのリクエストが両方とも admin を数える地点に来るまで待ってから、数えた結果を返すようにする。
 * 「両方が数え終わってから両方が書き込む」という、判定と更新の間の競合を確実に再現するために使う。
 * 2つ目が来ない場合（もう一方が認証で拒否された場合）は、一定時間で待ち合わせをやめる。
 */
const waitForBothRequestsBeforeCounting = () => {
  let arrived = 0;
  let releaseBoth: () => void = () => {};
  const bothArrived = new Promise<void>((resolve) => {
    releaseBoth = resolve;
  });
  const countAfterBothArrive = async (filter: { role?: string } = {}) => {
    arrived += 1;
    if (arrived === 1) setTimeout(releaseBoth, SECOND_REQUEST_WAIT_MS);
    if (arrived === 2) releaseBoth();
    await bothArrived;
    return store.state.users.filter(
      (u) => filter.role === undefined || u.role === filter.role
    ).length;
  };
  // 2リクエスト分だけ差し替える（後続のテストに待ち合わせを残さないため Once を使う）
  store.model.countDocuments
    .mockImplementationOnce(countAfterBothArrive)
    .mockImplementationOnce(countAfterBothArrive);
};

/**
 * 人事部の佐藤さんを降格した直後、admin を数える前に、操作した田中さんも admin でなくなった状態にする。
 * 「降格してから数え、0人なら戻す」処理が、実際に0人を検出したときの動きを確かめるために使う。
 */
const loseOperatorAdminBeforeCounting = () => {
  store.model.countDocuments.mockImplementationOnce(async () => {
    const operator = findStored(fixtures.officeAdminId);
    if (operator) operator.role = "editor";
    return countStoredAdmins();
  });
};

/** 現在の admin の人数 */
const countStoredAdmins = () =>
  store.state.users.filter((u) => u.role === "admin").length;

describe("管理者ユーザーの管理 API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks は mockImplementationOnce の未使用分を消さないため、
    // 待ち合わせ（waitForBothRequestsBeforeCounting）が次のテストに漏れないよう元の実装に戻す
    store.model.countDocuments.mockReset();
    seedUsers();
  });

  describe("GET /api/auth/users（一覧）", () => {
    test("admin には、作成日時の古い順にユーザーの一覧が返り、パスワードは含まれないこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .get("/api/auth/users")
        .set(asOfficeAdmin);

      expect(response.status).toBe(200);
      expect(response.body.users).toEqual([
        {
          id: fixtures.officeAdminId,
          name: "研修事務局 田中",
          email: "tanaka@example.com",
          role: "admin",
          lastLogin: "2026-11-30T09:00:00.000Z",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: fixtures.secondAdminId,
          name: "人事部 佐藤",
          email: "sato@example.com",
          role: "admin",
          lastLogin: null,
          createdAt: "2026-02-01T00:00:00.000Z",
        },
        {
          id: fixtures.editorId,
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "editor",
          lastLogin: null,
          createdAt: "2026-03-01T00:00:00.000Z",
        },
      ]);
    });

    test("editor には 403 を返すこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .get("/api/auth/users")
        .set(asEditor);

      expect(response.status).toBe(403);
    });

    test("トークンがなければ 401 を返すこと", async () => {
      const response = await request(await listenOnLoopback(app)).get(
        "/api/auth/users"
      );

      expect(response.status).toBe(401);
    });

    test("利用者画面の閲覧用（viewer）には 403 を返すこと", async () => {
      addSiteViewer();

      const response = await request(await listenOnLoopback(app))
        .get("/api/auth/users")
        .set(asViewer);

      expect(response.status).toBe(403);
    });
  });

  describe("POST /api/auth/users（作成）", () => {
    test("利用者画面の閲覧用（viewer）のユーザーを作成できること", async () => {
      const response = await request(await listenOnLoopback(app))
        .post("/api/auth/users")
        .set(asOfficeAdmin)
        .send({
          name: "閲覧用 共有アカウント",
          email: "viewer@example.com",
          password: "共有パスワード2026",
          role: "viewer",
        });

      expect(response.status).toBe(201);
      expect(response.body.user.role).toBe("viewer");
      expect(findStored(fixtures.createdUserId)?.role).toBe("viewer");
    });

    test("役割を省略すると editor として作成されること", async () => {
      const response = await request(await listenOnLoopback(app))
        .post("/api/auth/users")
        .set(asOfficeAdmin)
        .send({
          name: "広報 高橋",
          email: "takahashi@example.com",
          password: "高橋のパスワード",
        });

      expect(response.status).toBe(201);
      expect(findStored(fixtures.createdUserId)?.role).toBe("editor");
    });

    test("役割が admin / editor / viewer 以外なら 400 を返し、作成しないこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .post("/api/auth/users")
        .set(asOfficeAdmin)
        .send({
          name: "広報 高橋",
          email: "takahashi@example.com",
          password: "高橋のパスワード",
          role: "owner",
        });

      expect(response.status).toBe(400);
      expect(findStored(fixtures.createdUserId)).toBeUndefined();
    });
  });

  describe("PUT /api/auth/users/:id（更新）", () => {
    test("名前・メールアドレス・役割を更新でき、更新後のユーザーが返ること", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({
          name: "広報部 鈴木一郎",
          email: "Ichiro.Suzuki@Example.com",
          role: "admin",
        });

      expect(response.status).toBe(200);
      expect(response.body.user).toEqual({
        id: fixtures.editorId,
        name: "広報部 鈴木一郎",
        email: "ichiro.suzuki@example.com",
        role: "admin",
      });
      // パスワードを送らなければ、パスワードは変わらない
      expect(findStored(fixtures.editorId)).toMatchObject({
        name: "広報部 鈴木一郎",
        email: "ichiro.suzuki@example.com",
        role: "admin",
        password: "ハッシュ済みのパスワード（鈴木）",
      });
    });

    test("パスワードを送ると、save() を通して新しいパスワードが保存されること", async () => {
      // 前提: ハッシュ化は AdminUser の pre("save") フックで行うため、
      //       更新クエリ（findByIdAndUpdate 等）ではなく save() で保存する必要がある
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "editor",
          password: "新しいパスワード2026",
        });

      expect(response.status).toBe(200);
      expect(findStored(fixtures.editorId)?.password).toBe(
        "新しいパスワード2026"
      );
    });

    test("パスワードが空文字なら、パスワードは変わらないこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "editor",
          password: "",
        });

      expect(response.status).toBe(200);
      expect(findStored(fixtures.editorId)?.password).toBe(
        "ハッシュ済みのパスワード（鈴木）"
      );
    });

    test("ほかのユーザーと同じメールアドレスにすると 400 を返し、更新しないこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({ name: "広報 鈴木", email: "SATO@example.com", role: "editor" });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(
        "このメールアドレスは既に使用されています"
      );
      expect(findStored(fixtures.editorId)?.email).toBe("suzuki@example.com");
    });

    test("自分のメールアドレスのまま更新しても、重複とみなさないこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.officeAdminId}`)
        .set(asOfficeAdmin)
        .send({
          name: "研修事務局 田中太郎",
          email: "tanaka@example.com",
          role: "admin",
        });

      expect(response.status).toBe(200);
      expect(findStored(fixtures.officeAdminId)?.name).toBe(
        "研修事務局 田中太郎"
      );
    });

    test("名前またはメールアドレスが空なら 400 を返すこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({ name: "", email: "suzuki@example.com", role: "editor" });

      expect(response.status).toBe(400);
      expect(findStored(fixtures.editorId)?.name).toBe("広報 鈴木");
    });

    test("役割が admin / editor 以外なら 400 を返すこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "owner",
        });

      expect(response.status).toBe(400);
      expect(findStored(fixtures.editorId)?.role).toBe("editor");
    });

    test("自分自身を editor に変更しようとすると 400 を返し、役割は変わらないこと", async () => {
      // 前提: 管理者が2人いるため最後の admin ではないが、うっかり権限を失うのを防ぐ
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.officeAdminId}`)
        .set(asOfficeAdmin)
        .send({
          name: "研修事務局 田中",
          email: "tanaka@example.com",
          role: "editor",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("自分自身の役割は変更できません");
      expect(findStored(fixtures.officeAdminId)?.role).toBe("admin");
    });

    test("editor を利用者画面の閲覧用（viewer）に変更できること", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin)
        .send({
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "viewer",
        });

      expect(response.status).toBe(200);
      expect(findStored(fixtures.editorId)?.role).toBe("viewer");
    });

    test("自分自身を viewer に変更しようとすると 400 を返し、役割は変わらないこと", async () => {
      // 前提: viewer への変更も admin 権限を失う降格にあたる
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.officeAdminId}`)
        .set(asOfficeAdmin)
        .send({
          name: "研修事務局 田中",
          email: "tanaka@example.com",
          role: "viewer",
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("自分自身の役割は変更できません");
      expect(findStored(fixtures.officeAdminId)?.role).toBe("admin");
    });

    test("admin 2人が同時に互いを viewer に変更しても、admin が1人以上残ること", async () => {
      // 前提: editor への変更と同じく、最後の admin を viewer にすることはできない
      waitForBothRequestsBeforeCounting();

      await Promise.all([
        request(await listenOnLoopback(app))
          .put(`/api/auth/users/${fixtures.secondAdminId}`)
          .set(asOfficeAdmin)
          .send({
            name: "人事部 佐藤",
            email: "sato@example.com",
            role: "viewer",
          }),
        request(await listenOnLoopback(app))
          .put(`/api/auth/users/${fixtures.officeAdminId}`)
          .set(asSecondAdmin)
          .send({
            name: "研修事務局 田中",
            email: "tanaka@example.com",
            role: "viewer",
          }),
      ]);

      expect(countStoredAdmins()).toBeGreaterThanOrEqual(1);
    });

    test.each(["editor", "viewer"])(
      "最後の admin を %s に変更しようとすると 400 を返し、admin に戻すこと",
      async (role) => {
        loseOperatorAdminBeforeCounting();

        const response = await request(await listenOnLoopback(app))
          .put(`/api/auth/users/${fixtures.secondAdminId}`)
          .set(asOfficeAdmin)
          .send({ name: "変更後の名前", email: "sato@example.com", role });

        expect(response.status).toBe(400);
        expect(response.body.message).toBe(
          "最後の管理者（admin）の役割は変更できません"
        );
        expect(findStored(fixtures.secondAdminId)).toMatchObject({
          name: "人事部 佐藤",
          role: "admin",
        });
      }
    );

    test("admin 2人が同時に互いを editor に変更しても、admin が1人以上残ること", async () => {
      // 前提: 田中さんと佐藤さんが、別々の画面で同時に相手を editor に変更する。
      //       どちらも「admin は2人いる」と判定してから書き込むと、admin がいなくなってしまう
      waitForBothRequestsBeforeCounting();

      const [byTanaka, bySato] = await Promise.all([
        request(await listenOnLoopback(app))
          .put(`/api/auth/users/${fixtures.secondAdminId}`)
          .set(asOfficeAdmin)
          .send({
            name: "人事部 佐藤",
            email: "sato@example.com",
            role: "editor",
          }),
        request(await listenOnLoopback(app))
          .put(`/api/auth/users/${fixtures.officeAdminId}`)
          .set(asSecondAdmin)
          .send({
            name: "研修事務局 田中",
            email: "tanaka@example.com",
            role: "editor",
          }),
      ]);

      expect(countStoredAdmins()).toBeGreaterThanOrEqual(1);
      // 最後の admin を守るために拒否されたリクエストは、その理由を返す。
      // （相手に先に降格・削除された側は、認証の時点で 403・401 になることもある）
      for (const response of [byTanaka, bySato].filter(
        (r) => r.status === 400
      )) {
        expect(response.status).toBe(400);
        expect(response.body.message).toBe(
          "最後の管理者（admin）の役割は変更できません"
        );
      }
    });

    test("admin が2人以上いれば、ほかの admin を editor に変更できること", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asOfficeAdmin)
        .send({
          name: "人事部 佐藤",
          email: "sato@example.com",
          role: "editor",
        });

      expect(response.status).toBe(200);
      expect(findStored(fixtures.secondAdminId)?.role).toBe("editor");
    });

    test("admin を viewer に変更する途中で保存に失敗しても、管理画面に入れる editor のまま残らないこと", async () => {
      // 前提: 降格は「役割だけ先に書き込む → 名前などをまとめて save()」の2段階で行う。
      //       2段階目の save() が失敗したとき、1段階目で書き込んだ役割が残る
      const findById = store.model.findById.getMockImplementation();
      if (!findById) throw new Error("findById の実装がありません");
      store.model.findById.mockImplementation(async (id: unknown) => {
        const doc = await findById(id);
        if (doc && doc._id === fixtures.secondAdminId) {
          doc.save.mockRejectedValue(
            new Error("DB への書き込みに失敗しました")
          );
        }
        return doc;
      });

      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asOfficeAdmin)
        .send({
          name: "人事部 佐藤",
          email: "sato@example.com",
          role: "viewer",
        });
      // 後続のテストに、保存に失敗する実装を残さない
      store.model.findById.mockImplementation(findById);

      expect(response.status).toBe(500);
      expect(findStored(fixtures.secondAdminId)?.role).not.toBe("editor");
    });

    test("存在しないユーザーなら 404 を返すこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.missingUserId}`)
        .set(asOfficeAdmin)
        .send({ name: "誰か", email: "someone@example.com", role: "editor" });

      expect(response.status).toBe(404);
    });

    test("ID の形式が不正なら 404 を返すこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .put("/api/auth/users/not-an-object-id")
        .set(asOfficeAdmin)
        .send({ name: "誰か", email: "someone@example.com", role: "editor" });

      expect(response.status).toBe(404);
    });

    test("editor には 403 を返し、更新しないこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .put(`/api/auth/users/${fixtures.editorId}`)
        .set(asEditor)
        .send({
          name: "広報 鈴木",
          email: "suzuki@example.com",
          role: "admin",
        });

      expect(response.status).toBe(403);
      expect(findStored(fixtures.editorId)?.role).toBe("editor");
    });
  });

  describe("DELETE /api/auth/users/:id（削除）", () => {
    test("ほかのユーザーを削除でき、削除されたユーザーのトークンは使えなくなること", async () => {
      const response = await request(await listenOnLoopback(app))
        .delete(`/api/auth/users/${fixtures.editorId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(200);
      expect(findStored(fixtures.editorId)).toBeUndefined();

      // 削除された鈴木さんのトークン（有効期限内）でも、API を使えない
      const meResponse = await request(await listenOnLoopback(app))
        .get("/api/auth/me")
        .set(asEditor);
      expect(meResponse.status).toBe(401);
    });

    test("自分自身は削除できず 400 を返すこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .delete(`/api/auth/users/${fixtures.officeAdminId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("自分自身は削除できません");
      expect(findStored(fixtures.officeAdminId)).toBeDefined();
    });

    test("最後の admin を削除しようとすると 400 を返し、admin のまま残すこと", async () => {
      loseOperatorAdminBeforeCounting();

      const response = await request(await listenOnLoopback(app))
        .delete(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(
        "最後の管理者（admin）は削除できません"
      );
      expect(findStored(fixtures.secondAdminId)?.role).toBe("admin");
    });

    test("admin 2人が同時に互いを削除しても、admin が1人以上残ること", async () => {
      // 前提: 田中さんと佐藤さんが、別々の画面で同時に相手を削除する。
      //       どちらも「admin は2人いる」と判定してから削除すると、admin がいなくなってしまう
      waitForBothRequestsBeforeCounting();

      const [byTanaka, bySato] = await Promise.all([
        request(await listenOnLoopback(app))
          .delete(`/api/auth/users/${fixtures.secondAdminId}`)
          .set(asOfficeAdmin),
        request(await listenOnLoopback(app))
          .delete(`/api/auth/users/${fixtures.officeAdminId}`)
          .set(asSecondAdmin),
      ]);

      expect(countStoredAdmins()).toBeGreaterThanOrEqual(1);
      // 最後の admin を守るために拒否されたリクエストは、その理由を返す。
      // （相手に先に降格・削除された側は、認証の時点で 403・401 になることもある）
      for (const response of [byTanaka, bySato].filter(
        (r) => r.status === 400
      )) {
        expect(response.status).toBe(400);
        expect(response.body.message).toBe(
          "最後の管理者（admin）は削除できません"
        );
      }
    });

    test("自分の ID を大文字で指定しても、自分自身は削除できないこと", async () => {
      // 前提: ObjectId は大文字・小文字を区別せずに同じユーザーを指す
      const response = await request(await listenOnLoopback(app))
        .delete(`/api/auth/users/${fixtures.officeAdminId.toUpperCase()}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("自分自身は削除できません");
      expect(findStored(fixtures.officeAdminId)).toBeDefined();
    });

    test("admin が2人以上いれば、ほかの admin を削除できること", async () => {
      const response = await request(await listenOnLoopback(app))
        .delete(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(200);
      expect(findStored(fixtures.secondAdminId)).toBeUndefined();
    });

    test("存在しないユーザーなら 404 を返すこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .delete(`/api/auth/users/${fixtures.missingUserId}`)
        .set(asOfficeAdmin);

      expect(response.status).toBe(404);
    });

    test("editor には 403 を返し、削除しないこと", async () => {
      const response = await request(await listenOnLoopback(app))
        .delete(`/api/auth/users/${fixtures.secondAdminId}`)
        .set(asEditor);

      expect(response.status).toBe(403);
      expect(findStored(fixtures.secondAdminId)).toBeDefined();
    });
  });
});
