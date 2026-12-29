/**
 * 会を開く人と参加者の、いつもの手順を最初から最後まで通す（docs/hosting-a-session.md の流れ）。
 *
 * 本番用の compose をそのまま動かし、LLM だけを e2e/fake-llm.mjs に替えている。
 * 前のテストが作ったデータを次のテストが使うので、1 つ落ちたら残りは走らせない（serial）。
 */
import {
  type Browser,
  type BrowserContextOptions,
  type Page,
  devices,
  expect,
  test,
} from "@playwright/test";
import { ADMIN_URL, FRONTEND_URL } from "../playwright.config";

test.describe.configure({ mode: "serial" });

const ADMIN = { email: "admin@example.org", password: "E2e-password-1" };
const THEME = "市民バスのこれから";
const RESULT_USAGE = "交通課が読み、来年度のダイヤを決める材料にします。";
const HOST_REPLY = "土曜の最終便を 1 時間遅くすると決めました。";
const OPINIONS = {
  hanako: ["朝のバスが混んで乗れない", "夜の最終便が早すぎる"],
  taro: ["停留所に屋根がない", "駐輪場が狭い（論点の外）"],
};

let admin: Page;
let hanako: Page;
let taro: Page;
let themeUrl: string;
let questionUrl: string;

/** 画面の見た目とは別に、裏で起きた異常（画面の例外と API の 5xx）。1 つでもあればテストを失敗にする */
const problems: string[] = [];

/** 別の人として（Cookie や localStorage を分けて）ブラウザを開く */
const newPerson = async (browser: Browser, options?: BrowserContextOptions) => {
  const context = await browser.newContext(options);
  context.on("weberror", (e) => problems.push(`画面の例外: ${e.error()}`));
  context.on("response", (r) => {
    // OpenRouter のキーの残高。LLM の接続先を登録する前は、外に問い合わせて 502 になる
    if (r.url().endsWith("/system-config/credit-status")) return;
    if (r.status() >= 500) problems.push(`${r.status()} ${r.url()}`);
  });
  return context.newPage();
};

/** 参加者がチャットで送り、AI の返事が画面に出るまで待つ */
const talk = async (page: Page, message: string) => {
  await page.getByLabel("AIへのメッセージ").fill(message);
  await page.getByRole("button", { name: "送信", exact: true }).click();
  await expect(
    page.getByText(`「${message}」について、もう少し詳しく教えてください。`)
  ).toBeVisible();
};

/** 管理画面でテーマの編集を開く */
const openThemeEdit = async (tab?: string) => {
  await admin.goto(`${ADMIN_URL}/themes`);
  await admin.getByRole("row", { name: THEME }).getByText("編集").click();
  await expect(admin.getByRole("heading", { name: THEME })).toBeVisible();
  if (tab) await admin.getByRole("tab", { name: tab }).click();
};

const changeStatus = async (label: string) => {
  await openThemeEdit();
  await admin.getByLabel("ステータス").selectOption({ label });
  await admin.getByRole("button", { name: "更新", exact: true }).click();
  await expect(admin).toHaveURL(`${ADMIN_URL}/themes`);
};

test.beforeAll(async ({ browser }) => {
  admin = await newPerson(browser);
  hanako = await newPerson(browser);
  taro = await newPerson(browser, devices["Pixel 7"]);
});

test.afterEach(() => {
  expect(problems.splice(0)).toEqual([]);
});

test("最初の管理者を作り、ログインする", async () => {
  await admin.goto(`${ADMIN_URL}/setup`);
  await admin.getByLabel("名前").fill("管理者");
  await admin.getByLabel("メールアドレス").fill(ADMIN.email);
  await admin.getByLabel("パスワード").fill(ADMIN.password);
  await admin.getByLabel("セットアップ用トークン").fill("e2e-bootstrap-token");
  await admin.getByRole("button", { name: "セットアップ実行" }).click();
  await expect(admin).toHaveURL(`${ADMIN_URL}/login`);

  await admin.getByLabel("メールアドレス").fill(ADMIN.email);
  await admin.getByLabel("パスワード").fill("chigau-password");
  await admin.getByRole("button", { name: "ログイン" }).click();
  await expect(admin.getByRole("alert")).toBeVisible();
  await admin.getByLabel("パスワード").fill(ADMIN.password);
  await admin.getByRole("button", { name: "ログイン" }).click();
  await expect(admin).toHaveURL(`${ADMIN_URL}/`);
});

test("LLM の接続先とモデルを登録する", async () => {
  await admin.goto(`${ADMIN_URL}/systemConfig/edit`);
  await admin
    .getByLabel("LLM プロバイダー")
    .selectOption({ value: "openai-compatible" });
  await admin.getByLabel("接続先の URL").fill("http://fake-llm:8000/v1");
  await admin
    .getByRole("textbox", { name: "LLM の API キー" })
    .fill("fake-key");
  await admin.getByRole("button", { name: "モデルの一覧を取得" }).click();
  await expect(admin.getByText("接続できました。")).toBeVisible();
  for (const tier of ["standard", "pro", "visual"]) {
    await admin.locator(`#model-${tier}`).click();
    await admin.getByRole("option", { name: "fake-chat" }).click();
  }
  await admin.locator("#embedding-model").click();
  await admin.getByRole("option", { name: "fake-embedding" }).click();
  await admin.getByRole("button", { name: "設定を保存" }).click();
  await expect(admin.getByText("保存しました。")).toBeVisible();
});

test("テーマを作り、参考資料を付けて公開する", async () => {
  await admin.goto(`${ADMIN_URL}/themes`);
  await admin.getByRole("button", { name: "新規テーマ作成" }).click();
  await admin.getByRole("dialog").getByLabel("タイトル").fill(THEME);
  await admin
    .getByRole("dialog")
    .getByRole("button", { name: "作成", exact: true })
    .click();
  await expect(admin).toHaveURL(/\/themes\/[0-9a-f]{24}/);
  const themeId = admin.url().match(/themes\/([0-9a-f]{24})/)?.[1];
  themeUrl = `${FRONTEND_URL}/themes/${themeId}`;

  await admin
    .getByLabel("説明", { exact: true })
    .fill("バスの困りごとを話し合います。");
  await admin.getByLabel("結果の使い道").fill(RESULT_USAGE);
  await admin.getByLabel("追加する資料").setInputFiles({
    name: "運行計画.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("土曜の最終便は20時35分です。"),
  });
  await admin.getByRole("button", { name: "資料を追加" }).click();
  await admin
    .getByRole("button", { name: "ソースガイドを作成（1件）" })
    .click();
  await expect(admin.getByText("E2E の資料の概要")).toBeVisible();

  // 下書きのうちは、参加者に見えない
  await hanako.goto(`${FRONTEND_URL}/themes`);
  await expect(hanako.getByText("テーマがありません。")).toBeVisible();

  await admin.getByLabel("ステータス").selectOption({ label: "公開中" });
  await admin.getByRole("button", { name: "更新", exact: true }).click();
  await expect(admin).toHaveURL(`${ADMIN_URL}/themes`);
  await expect(admin.getByRole("row", { name: THEME })).toContainText("公開中");
});

test("参加者がテーマを開いて AI と話すと、意見が抜き出される", async () => {
  // 花子はパソコンで、テーマの一覧から開く
  await hanako.goto(`${FRONTEND_URL}/themes`);
  await hanako.getByText(THEME).first().click();
  await expect(hanako).toHaveURL(themeUrl);
  await expect(hanako.getByText("運行計画.txt")).toBeVisible();
  await expect(hanako.getByText(RESULT_USAGE)).toBeVisible();
  for (const opinion of OPINIONS.hanako) await talk(hanako, opinion);
  // 抜き出されたことは、Socket.IO でその場に知らされる
  await expect(hanako.getByText(/を登録しました/).first()).toBeVisible();

  // 太郎はスマートフォンで、配られた URL から開く
  await taro.goto(themeUrl);
  await taro.getByRole("button", { name: "AIと対話を開始する" }).click();
  for (const opinion of OPINIONS.taro) await talk(taro, opinion);

  // 抽出は裏で進む。開き直すと、全員の意見が見える
  const opinions = [...OPINIONS.hanako, ...OPINIONS.taro];
  await expect(async () => {
    await hanako.reload();
    await expect(
      hanako.getByRole("button", { name: `課題点 (${opinions.length})` })
    ).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  for (const opinion of opinions) {
    await expect(hanako.getByText(`課題「${opinion}」`)).toBeVisible();
  }
  await hanako
    .getByRole("button", { name: `解決策 (${opinions.length})` })
    .click();
  await expect(hanako.getByText(`解決策「${OPINIONS.taro[0]}」`)).toBeVisible();
});

test("会話は、開き直しても続きが読め、ほかの参加者には見えない", async () => {
  const reply = (opinion: string) =>
    `「${opinion}」について、もう少し詳しく教えてください。`;
  await hanako.goto(themeUrl);
  await expect(hanako.getByText(reply(OPINIONS.hanako[0]))).toBeVisible();
  await expect(hanako.getByText(reply(OPINIONS.taro[0]))).toHaveCount(0);
});

test("管理者が会話を読める", async () => {
  await openThemeEdit();
  await admin.getByRole("link", { name: "チャットスレッド一覧" }).click();
  await expect(
    admin.getByRole("row", { name: /のスレッドを開く/ })
  ).toHaveCount(2);
  await admin
    .getByRole("row", { name: /のスレッドを開く/ })
    .first()
    .click();
  await expect(
    admin.getByRole("dialog").getByText(OPINIONS.taro[0]).first()
  ).toBeVisible();
});

test("重要論点を作って公開する", async () => {
  await openThemeEdit("重要論点");
  await admin.getByRole("button", { name: "生成する", exact: true }).click();
  await expect(admin.getByText("新しい論点 2 件")).toBeVisible();

  // 下書きのうちは、参加者に見えない
  await hanako.goto(themeUrl);
  await expect(hanako.getByText("重要論点（0件）")).toBeVisible();

  await admin.getByRole("button", { name: "下書きをまとめて公開" }).click();
  await admin
    .getByRole("dialog")
    .getByRole("button", { name: "公開する" })
    .click();
  await expect(admin.getByText("重要論点 2 件を公開しました。")).toBeVisible();

  await hanako.reload();
  await expect(hanako.getByText("重要論点（2件）")).toBeVisible();
  await hanako.getByText("どうすれば朝の移動をしやすく").click();
  await expect(hanako).toHaveURL(/\/questions\/[0-9a-f]{24}$/);
  questionUrl = hanako.url();

  // 論点と意見の結び付けは裏で進む。関係のない 1 件（課題と解決策）を除く 6 件が結び付く
  await expect(async () => {
    await hanako.goto(`${questionUrl}/comments`);
    await expect(
      hanako.getByRole("button", { name: "課題点 (3)" })
    ).toBeVisible({ timeout: 3_000 });
    await expect(
      hanako.getByRole("button", { name: "解決策 (3)" })
    ).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
});

test("論点まとめ・意見まとめ・イラスト要約・その他の意見を作ると、参加者が読める", async () => {
  await openThemeEdit("重要論点");
  for (const kind of ["論点まとめ", "市民意見レポート", "イラストまとめ"]) {
    await admin
      .getByRole("button", { name: `「朝の移動の論点」の${kind}を更新する` })
      .click();
  }
  await admin.getByRole("tab", { name: "その他の意見" }).click();
  await admin.getByRole("button", { name: "その他の意見を生成" }).click();
  await expect(
    admin.getByText("生成を開始しました。しばらくしてから")
  ).toBeVisible();

  await expect(async () => {
    await taro.goto(questionUrl);
    for (const text of ["E2E の合意点", "E2E の意見まとめの導入"]) {
      await expect(taro.getByText(text)).toBeVisible({ timeout: 3_000 });
    }
    await expect(
      taro
        .frameLocator('iframe[title="イラスト要約"]')
        .getByRole("heading", { name: "E2E のイラスト要約" })
    ).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  await expect(taro.getByText("E2E の対立軸")).toBeVisible();

  await expect(async () => {
    await taro.goto(themeUrl);
    await expect(
      taro.getByText(`その他: 課題「${OPINIONS.taro[1]}」`)
    ).toBeVisible({ timeout: 3_000 });
    await expect(
      taro.getByText(`その他: 解決策「${OPINIONS.taro[1]}」`)
    ).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
});

test("論点のページで「気になる」を押し、ほかの人の意見から話し始める", async () => {
  await hanako.goto(questionUrl);
  await hanako.getByRole("button", { name: "気になる 0" }).click();
  await expect(
    hanako.getByRole("button", { name: "気になる 1" })
  ).toBeVisible();
  await hanako.reload();
  await expect(
    hanako.getByRole("button", { name: "気になる 1" })
  ).toBeVisible();

  await hanako.getByRole("button", { name: "私もそう思う" }).first().click();
  await talk(hanako, "雨の日に濡れるのがつらい");
});

test("意見の検索とクラスタリング、クラスタリング方式での論点作りができる", async () => {
  test.setTimeout(150_000);
  await openThemeEdit();
  const edit = admin.url();
  await admin.getByRole("link", { name: "埋め込み生成" }).click();
  await admin.getByRole("button", { name: "埋め込み生成" }).click();
  await expect(admin.getByText(/処理済みアイテム数: [1-9]/)).toBeVisible();

  await admin.goto(edit);
  await admin.getByRole("link", { name: "ベクトル検索" }).click();
  await admin.getByLabel("検索テキスト").fill("屋根");
  await admin.getByRole("button", { name: "検索", exact: true }).click();
  await expect(admin.getByRole("heading", { name: /検索結果/ })).toBeVisible();

  await admin.goto(edit);
  await admin.getByRole("link", { name: "クラスタリング" }).click();
  await admin.getByRole("button", { name: "クラスタリング実行" }).click();
  await expect(
    admin.getByRole("heading", { name: /クラスタリング結果/ })
  ).toBeVisible();

  await openThemeEdit("重要論点");
  await admin
    .getByLabel("生成方法", { exact: true })
    .selectOption({ value: "clustering" });
  await expect(admin.getByText("生成方法を保存しました。")).toBeVisible();
  await admin.getByRole("button", { name: "さらに生成する" }).click();
  // python-service は、最初の 1 回だけ UMAP の準備に時間がかかる
  await expect(admin.getByText(/新しい論点 [1-9]\d* 件/)).toBeVisible({
    timeout: 90_000,
  });
});

test("終了すると、新しい会話はできず、内容は読める", async () => {
  await changeStatus("終了");
  await hanako.goto(themeUrl);
  await expect(
    hanako.getByText("このテーマの意見募集は終了しています。")
  ).toBeVisible();
  await expect(hanako.getByLabel("AIへのメッセージ")).toHaveCount(0);
  await expect(hanako.getByText("重要論点（2件）")).toBeVisible();
});

test("終了した後に、主催者が返事を載せられる", async () => {
  await openThemeEdit();
  await admin.getByLabel("主催者からの返事").fill(HOST_REPLY);
  await admin.getByRole("button", { name: "更新", exact: true }).click();
  await expect(admin).toHaveURL(`${ADMIN_URL}/themes`);
  await hanako.goto(themeUrl);
  await expect(hanako.getByText(HOST_REPLY)).toBeVisible();
  await expect(hanako.getByText(RESULT_USAGE)).toBeVisible();
});

test("どのページも、画面の例外と API の 5xx なしに開く", async () => {
  for (const path of ["/top", "/about", "/howto", "/themes", "/mypage"]) {
    await hanako.goto(FRONTEND_URL + path, { waitUntil: "networkidle" });
    await expect(hanako.getByRole("main").first()).not.toBeEmpty();
  }
  for (const path of ["/", "/siteConfig/edit", "/users", "/users/new"]) {
    await admin.goto(ADMIN_URL + path, { waitUntil: "networkidle" });
    await expect(admin.getByRole("heading").first()).toBeVisible();
  }
});

test("ログイン必須にすると、ログインするまで中身が見えない", async ({
  browser,
}) => {
  await admin.goto(`${ADMIN_URL}/siteConfig/edit`);
  await admin.getByLabel("利用者画面の閲覧にログインを必須にする").check();
  await admin.getByRole("button", { name: "更新", exact: true }).click();

  const visitor = await newPerson(browser);
  await expect(async () => {
    await visitor.goto(themeUrl);
    await expect(visitor.getByLabel("パスワード")).toBeVisible({
      timeout: 3_000,
    });
  }).toPass();
  await expect(visitor.getByText(OPINIONS.hanako[0])).toHaveCount(0);
  await visitor.getByLabel("メールアドレス").fill(ADMIN.email);
  await visitor.getByLabel("パスワード").fill(ADMIN.password);
  await visitor.getByRole("button", { name: "ログイン" }).click();
  await expect(visitor.getByRole("heading", { name: THEME })).toBeVisible();
});
