/**
 * 前の版で作ったデータを今の版で開き、会を続けられることを確かめる（docs/production-setup.md の「更新」と「v1.0 から移すとき」）。
 *
 * データは、前の版を実際に動かして作った（make-data.sh）。どの版でも、会の中身は同じ。
 * 前のテストが変えたデータを次のテストが使うので、1 つ落ちたら残りは走らせない（serial）。
 */
import { readFileSync } from "node:fs";
import { type Browser, type Page, expect, test } from "@playwright/test";
import { ADMIN_URL, FRONTEND_URL } from "../playwright.config";

test.describe.configure({ mode: "serial" });

const VERSION = process.env.UPGRADE_FROM ?? "";
const isV1 = VERSION.startsWith("v1.");
const PEOPLE: { hanako: string; taro: string } = JSON.parse(
  readFileSync(`${__dirname}/data/${VERSION}/people.json`, "utf8")
);
const ADMIN = { email: "admin@example.org", password: "E2e-password-1" };
const THEME = "市民バスのこれから";
const QUESTION = "どうすれば朝の移動をしやすく";
/** 前の版で参加者が話したこと。それぞれから、課題と解決策が 1 件ずつできている */
const SAID = {
  hanako: ["朝のバスが混んで乗れない", "夜の最終便が早すぎる"],
  taro: ["停留所に屋根がない", "駐輪場が狭い（論点の外）"],
};

let admin: Page;
let hanako: Page;
let themeUrl: string;
let questionUrl: string;

/** 画面の見た目とは別に、裏で起きた異常（画面の例外と API の 5xx）。1 つでもあればテストを失敗にする */
const problems: string[] = [];

const newPerson = async (browser: Browser, userId?: string) => {
  const context = await browser.newContext({
    // 前の版を使ったブラウザに残っている、参加者の ID
    storageState: {
      cookies: [],
      origins: userId
        ? [
            {
              origin: FRONTEND_URL,
              localStorage: [{ name: "idobataUserId", value: userId }],
            },
          ]
        : [],
    },
  });
  context.on("weberror", (e) => problems.push(`画面の例外: ${e.error()}`));
  context.on("response", (r) => {
    if (r.status() >= 500) problems.push(`${r.status()} ${r.url()}`);
  });
  return context.newPage();
};

const openThemeEdit = async (tab?: string) => {
  await admin.goto(`${ADMIN_URL}/themes`);
  await admin.getByRole("row", { name: THEME }).getByText("編集").click();
  await expect(admin.getByRole("heading", { name: THEME })).toBeVisible();
  if (tab) await admin.getByRole("tab", { name: tab, exact: true }).click();
};

const reply = (message: string) =>
  `「${message}」について、もう少し詳しく教えてください。`;

test.beforeAll(async ({ browser }) => {
  admin = await newPerson(browser);
  hanako = await newPerson(browser, PEOPLE.hanako);
});

test.afterEach(() => {
  expect(problems.splice(0)).toEqual([]);
});

test("前の版の管理者で、ログインできる", async () => {
  await admin.goto(`${ADMIN_URL}/login`);
  await admin.getByLabel("メールアドレス").fill(ADMIN.email);
  await admin.getByLabel("パスワード").fill(ADMIN.password);
  await admin.getByRole("button", { name: "ログイン" }).click();
  await expect(admin).toHaveURL(`${ADMIN_URL}/`);
});

test("LLM の接続先・キー・モデルが引き継がれ、接続できる", async () => {
  await admin.goto(`${ADMIN_URL}/systemConfig/edit`);
  await expect(admin.locator("#llm-base-url")).toHaveValue(
    "http://fake-llm:8000/v1"
  );
  for (const tier of ["standard", "pro", "visual"]) {
    await expect(admin.locator(`#model-${tier}`)).toHaveValue("fake-chat");
  }
  // キーは打ち直さない。保存してあるキーで接続できる。
  // v1.0 からは、埋め込みの接続先も別に取り込むので、同じ名前のボタンが 2 つある
  await admin
    .getByRole("button", { name: "モデルの一覧を取得" })
    .first()
    .click();
  await expect(admin.getByText("接続できました。").first()).toBeVisible();
});

test("テーマの状態が引き継がれる", async () => {
  await admin.goto(`${ADMIN_URL}/themes`);
  await expect(admin.getByRole("row", { name: THEME })).toContainText("公開中");
  if (isV1) {
    await expect(
      admin.getByRole("row", { name: "募集を止めたテーマ" })
    ).toContainText("終了");
    await expect(
      admin.getByRole("row", { name: "無効にしたテーマ" })
    ).toContainText("下書き");
    // テーマの「AI プロンプト」は、AIパイプラインのチャットの設定に移る
    await openThemeEdit("AIパイプライン");
    await admin.getByRole("button", { name: /チャット対話/ }).click();
    await expect(
      admin.getByText("E2E の v1.0 の AI プロンプト").first()
    ).toBeVisible();
  }
});

test("参加者は、前の版の意見・論点・まとめを読める", async () => {
  await hanako.goto(`${FRONTEND_URL}/themes`);
  await expect(hanako.getByText("無効にしたテーマ")).toHaveCount(0);
  await hanako.getByText(THEME).first().click();
  await expect(hanako).toHaveURL(/\/themes\/[0-9a-f]{24}$/);
  themeUrl = hanako.url();
  for (const said of [...SAID.hanako, ...SAID.taro]) {
    await expect(hanako.getByText(`課題「${said}」`).first()).toBeVisible();
  }
  if (!isV1) {
    await expect(hanako.getByText("運行計画.txt")).toBeVisible();
    await expect(
      hanako.getByText(`その他: 課題「${SAID.taro[1]}」`)
    ).toBeVisible();
  }

  await hanako.getByText(QUESTION).first().click();
  await expect(hanako).toHaveURL(/\/questions\/[0-9a-f]{24}$/);
  questionUrl = hanako.url();
  for (const text of [
    "E2E の対立軸",
    "E2E の合意点",
    "E2E の対立点",
    "E2E の意見まとめの導入",
  ]) {
    await expect(hanako.getByText(text).first()).toBeVisible();
  }
  await expect(
    hanako
      .frameLocator('iframe[title="イラスト要約"]')
      .getByRole("heading", { name: "E2E のイラスト要約" })
  ).toBeVisible();
  await expect(
    hanako.getByRole("button", { name: "気になる 1" })
  ).toBeVisible();
});

test("参加者は、前の版の会話の続きを話せる", async () => {
  await hanako.goto(themeUrl);
  for (const said of SAID.hanako) {
    await expect(hanako.getByText(reply(said))).toBeVisible();
  }
  await expect(hanako.getByText(reply(SAID.taro[0]))).toHaveCount(0);

  const message = "更新の後に話した意見";
  await hanako.getByLabel("AIへのメッセージ").fill(message);
  await hanako.getByRole("button", { name: "送信", exact: true }).click();
  await expect(hanako.getByText(reply(message))).toBeVisible();
  await expect(async () => {
    await hanako.reload();
    await expect(hanako.getByText(`課題「${message}」`)).toBeVisible({
      timeout: 3_000,
    });
  }).toPass({ timeout: 30_000 });
});

test("プロフィール画像が残っている", async () => {
  test.skip(!isV1, "この版のデータには、プロフィール画像が無い");
  await hanako.goto(`${FRONTEND_URL}/mypage`);
  const image = hanako.getByRole("img", { name: "プロフィール" }).first();
  await expect(async () => {
    expect(
      await image.evaluate((img) => (img as HTMLImageElement).naturalWidth)
    ).toBeGreaterThan(0);
  }).toPass({ timeout: 10_000 });
});

test("管理者は、前の版の論点のまとめを作り直せる", async () => {
  await openThemeEdit("重要論点");
  for (const kind of ["論点まとめ", "市民意見レポート", "イラストまとめ"]) {
    await admin
      .getByRole("button", { name: `「朝の移動の論点」の${kind}を更新する` })
      .click();
  }
  // 今の版の偽の LLM は、まとめの説明に、材料にした意見の件数を入れる
  await expect(async () => {
    await hanako.goto(questionUrl);
    await expect(
      hanako.getByText(/もとの意見は [1-9]\d* 件です。/)
    ).toBeVisible({ timeout: 3_000 });
    await expect(hanako.getByText("E2E の合意点")).toBeVisible({
      timeout: 3_000,
    });
  }).toPass({ timeout: 40_000 });
});

test("管理者は、前の版の意見を非公開にできる", async () => {
  const opinion = `課題「${SAID.taro[0]}」`;
  await openThemeEdit("意見");
  await admin
    .getByRole("button", { name: `「${opinion}」を非公開にする` })
    .click();
  await admin.getByRole("dialog").getByLabel("その他").check();
  await admin
    .getByRole("dialog")
    .getByRole("button", { name: "非公開にする" })
    .click();
  await expect(admin.getByText("意見を非公開にしました。")).toBeVisible();
  await hanako.goto(themeUrl);
  await expect(
    hanako.getByText(`課題「${SAID.hanako[0]}」`).first()
  ).toBeVisible();
  await expect(hanako.getByText(opinion)).toHaveCount(0);
});

test("埋め込みと検索ができる", async () => {
  test.setTimeout(90_000);
  await openThemeEdit();
  const edit = admin.url();
  const search = async (text: string) => {
    await admin.goto(edit);
    await admin.getByRole("link", { name: "ベクトル検索" }).click();
    await admin.getByLabel("検索テキスト").fill(text);
    await admin.getByRole("button", { name: "検索", exact: true }).click();
    await expect(
      admin.getByRole("heading", { name: /検索結果/ })
    ).toBeVisible();
    await expect(admin.getByText(`課題「${SAID.hanako[0]}」`)).toBeVisible();
  };
  // v1.0 の埋め込みは引き継がない（作り直す決まり）。v2.0 からは、前の版の埋め込みのまま検索できる
  if (!isV1) await search("朝のバス");
  await admin.goto(edit);
  await admin.getByRole("link", { name: "埋め込み生成" }).click();
  await admin.getByRole("button", { name: "埋め込み生成" }).click();
  await expect(admin.getByText(/処理済みアイテム数: [1-9]/)).toBeVisible();
  await search("朝のバス");
});

test("新しいテーマを 2 件作れる", async () => {
  // v1.0 の slug の一意インデックスが残っていると、2 件目で失敗する
  for (const title of ["更新の後のテーマ 1", "更新の後のテーマ 2"]) {
    await admin.goto(`${ADMIN_URL}/themes`);
    await admin.getByRole("button", { name: "新規テーマ作成" }).click();
    await admin.getByRole("dialog").getByLabel("タイトル").fill(title);
    await admin
      .getByRole("dialog")
      .getByRole("button", { name: "作成", exact: true })
      .click();
    await expect(admin).toHaveURL(/\/themes\/[0-9a-f]{24}/);
  }
});
