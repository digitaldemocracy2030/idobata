// v1.0.1 の API を画面と同じ順に呼んで、更新テストのデータを作る（make-data.sh から使う）。
// v1.0 はもう変わらないので、作り直すことはほとんど無い。画面には頼らず API だけを使う
const API = `${process.argv[2]}/api`;
const ADMIN = { email: "admin@example.org", password: "E2e-password-1" };
const HANAKO = "11111111-1111-4111-8111-111111111111";
const TARO = "22222222-2222-4222-8222-222222222222";

const call = async (method, path, body, headers = {}) => {
  const form = body instanceof FormData;
  const res = await fetch(API + path, {
    method,
    headers: form
      ? headers
      : { "content-type": "application/json", ...headers },
    body: form ? body : body && JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
};
const until = async (what, check) => {
  for (let i = 0; i < 60; i++) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${what}が終わりません`);
};

await call(
  "POST",
  "/auth/initialize",
  { ...ADMIN, name: "管理者" },
  { "x-admin-bootstrap-token": "e2e-bootstrap-token" }
);
const { token } = await call("POST", "/auth/login", ADMIN);
const auth = { authorization: `Bearer ${token}` };
const theme = (body) => call("POST", "/themes", body, auth);

const { _id: id } = await theme({
  title: "市民バスのこれから",
  slug: "bus",
  description: "バスの困りごとを話し合います。",
  customPrompt: "E2E の v1.0 の AI プロンプト",
});
await theme({
  title: "募集を止めたテーマ",
  slug: "stopped",
  disableNewComment: true,
});
await theme({ title: "無効にしたテーマ", slug: "inactive", isActive: false });

for (const [userId, messages] of [
  [HANAKO, ["朝のバスが混んで乗れない", "夜の最終便が早すぎる"]],
  [TARO, ["停留所に屋根がない", "駐輪場が狭い（論点の外）"]],
]) {
  let threadId;
  for (const message of messages) {
    const res = await call("POST", `/themes/${id}/chat/messages`, {
      userId,
      message,
      threadId,
    });
    threadId = res.threadId;
  }
}
await until("意見の抽出", async () => {
  const problems = await call("GET", `/themes/${id}/problems`, undefined, auth);
  const solutions = await call(
    "GET",
    `/themes/${id}/solutions`,
    undefined,
    auth
  );
  return problems.length === 4 && solutions.length === 4;
});

await call("POST", `/themes/${id}/generate-questions`, {}, auth);
const questions = await until("重要論点の生成", async () => {
  const list = await call("GET", `/themes/${id}/questions`);
  return list.length === 2 && list;
});
const question = questions.find((q) => q.questionText.includes("朝の移動"));
const path = `/themes/${id}/questions/${question._id}`;
await until("論点と意見の結び付け", async () => {
  const d = await call("GET", `${path}/details`);
  return d.relatedProblems.length === 3 && d.relatedSolutions.length === 3;
});
for (const kind of ["visual-report", "report", "debate-analysis"]) {
  await call("POST", `${path}/generate-${kind}`, {}, auth);
}
await until("まとめの生成", async () => {
  const d = await call("GET", `${path}/details`);
  return d.debateData && d.reportExample && d.visualReport;
});
await call("POST", `/likes/question/${question._id}`, { userId: HANAKO });

await call("PUT", `/users/${HANAKO}`, { displayName: "花子" });
const form = new FormData();
form.append(
  "profileImage",
  new Blob(
    [
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64"
      ),
    ],
    { type: "image/png" }
  ),
  "hanako.png"
);
await call("POST", `/users/${HANAKO}/profile-image`, form);
