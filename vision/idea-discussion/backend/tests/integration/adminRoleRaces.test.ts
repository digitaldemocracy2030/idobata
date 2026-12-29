/**
 * 管理者の役割の変更・削除が同時に重なったときの結合テスト（issue #663 の 3）
 *
 * 目的: 「admin を 1 人は残す」が、要求が重なっても守られることを確かめる。
 * 背景: 降格は「先に降格し、数えて、0 人なら戻す」。以前は、数えた後に、読んだときの文書を save() や
 *       deleteOne() でもう一度書いていた。その間に、降格された人が admin に戻されてほかの admin を降格すると、
 *       数え直さずに最後の admin を降格・削除して、admin が 0 人になった。
 * やり方: 要求 1 の途中（DB の操作の 1 つ）だけを待たせ、その間に要求 2・3 を終わらせる。偶然の順序には頼らない。
 */
import type { Express } from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import AdminUser from "../../models/AdminUser.js";
import {
  DB_STARTUP_TIMEOUT_MS,
  connectTestDb,
  disconnectTestDb,
} from "../db/realMongo.js";
import {
  FIRST_ADMIN,
  api,
  clearDb,
  login,
  loginAsFirstAdmin,
  setTestEnv,
} from "./helpers.js";

setTestEnv();
const { default: app } = (await import("../../app.js")) as { default: Express };

beforeAll(connectTestDb, DB_STARTUP_TIMEOUT_MS);
afterAll(disconnectTestDb);
beforeEach(clearDb);
afterEach(() => vi.restoreAllMocks());
// ログイン（bcrypt）を何度も行うので、既定の 5 秒では足りないことがある
vi.setConfig({ testTimeout: 60_000 });

const deferred = () => {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const SECOND = {
  name: "運営 次郎",
  email: "jiro@example.com",
  password: "another correct horse battery",
};

/** 1 人目（admin）と、指定した役割の 2 人目を用意する */
const setUpTwoUsers = async (secondRole: "admin" | "editor") => {
  const authFirst = await loginAsFirstAdmin(app);
  const created = await (await api(app))
    .post("/api/auth/users")
    .set("Authorization", authFirst)
    .send({ ...SECOND, role: secondRole })
    .expect(201);
  const secondId = String(created.body.user.id);
  const first = await AdminUser.findOne({ email: FIRST_ADMIN.email });
  if (!first) throw new Error("1 人目の管理者がありません");
  return { authFirst, firstId: String(first._id), secondId };
};

const putUser = async (auth: string, id: string, body: object) =>
  (await api(app))
    .put(`/api/auth/users/${id}`)
    .set("Authorization", auth)
    .send(body);

const secondAs = (role: string) => ({
  name: SECOND.name,
  email: SECOND.email,
  role,
});
const firstAs = (role: string) => ({
  name: FIRST_ADMIN.name,
  email: FIRST_ADMIN.email,
  role,
});

const countAdmins = () => AdminUser.countDocuments({ role: "admin" });

/** 2 人目を admin にしてから、2 人目として 1 人目を editor に降格する（要求 2・3） */
const promoteSecondThenDemoteFirst = async (
  authFirst: string,
  firstId: string,
  secondId: string
) => {
  expect((await putUser(authFirst, secondId, secondAs("admin"))).status).toBe(
    200
  );
  const authSecond = await login(app, SECOND.email, SECOND.password);
  expect((await putUser(authSecond, firstId, firstAs("editor"))).status).toBe(
    200
  );
  return authSecond;
};

it("降格の保存の前に、その人が admin に戻されてほかの admin を降格しても、admin が残る", async () => {
  const { authFirst, firstId, secondId } = await setUpTwoUsers("admin");

  // 2 人目の文書の、最初の save() だけを待たせる
  const reached = deferred();
  const gate = deferred();
  const originalSave = AdminUser.prototype.save;
  let heldOnce = false;
  vi.spyOn(AdminUser.prototype, "save").mockImplementation(async function (
    this: InstanceType<typeof AdminUser>,
    ...args: unknown[]
  ) {
    if (!heldOnce && String(this._id) === secondId) {
      heldOnce = true;
      reached.resolve();
      await gate.promise;
    }
    return originalSave.apply(this, args as never);
  } as never);

  // 要求 1: 2 人目を editor に降格する。降格して数え（admin は 1 人）、save() の手前で待つ
  const demoteSecond = putUser(authFirst, secondId, secondAs("editor"));
  await reached.promise;
  expect(await countAdmins()).toBe(1);

  const authSecond = await promoteSecondThenDemoteFirst(
    authFirst,
    firstId,
    secondId
  );

  gate.resolve();
  expect((await demoteSecond).status).toBe(200);

  // 要求 1 の save() は役割を書かないので、admin に戻された 2 人目が残る
  expect(await countAdmins()).toBe(1);
  await (await api(app))
    .get("/api/auth/users")
    .set("Authorization", authSecond)
    .expect(200);
});

it("editor を viewer に変える途中で、その人が admin になってほかの admin を降格したら、409 で断り、admin が残る", async () => {
  const { authFirst, firstId, secondId } = await setUpTwoUsers("editor");

  // 要求 1 が 2 人目を読んだ後の、メールアドレスの重複の確認だけを待たせる
  const reached = deferred();
  const gate = deferred();
  const originalFindOne = AdminUser.findOne.bind(AdminUser);
  let heldOnce = false;
  vi.spyOn(AdminUser, "findOne").mockImplementation(((
    ...args: Parameters<typeof AdminUser.findOne>
  ) => {
    // findById も中で findOne を呼ぶので、メールアドレスの付いた条件だけを待たせる
    const filter = args[0] as { _id?: unknown; email?: unknown } | undefined;
    if (!heldOnce && filter?.email !== undefined && filter._id !== undefined) {
      heldOnce = true;
      reached.resolve();
      return gate.promise.then(() => originalFindOne(...args));
    }
    return originalFindOne(...args);
  }) as never);

  // 要求 1: 2 人目（読んだときは editor）を viewer に変える
  const toViewer = putUser(authFirst, secondId, secondAs("viewer"));
  await reached.promise;

  await promoteSecondThenDemoteFirst(authFirst, firstId, secondId);

  gate.resolve();
  const response = await toViewer;
  expect(response.status).toBe(409);
  expect(response.body.message).toContain("読み直して");

  expect(await countAdmins()).toBe(1);
  expect((await AdminUser.findById(secondId))?.role).toBe("admin");
});

it("admin の削除の途中で、その人が admin に戻されてほかの admin を降格したら、409 で断り、admin が残る", async () => {
  const { authFirst, firstId, secondId } = await setUpTwoUsers("admin");

  // 要求 1 の「降格した後に admin を数える」の直後だけを待たせる
  const reached = deferred();
  const gate = deferred();
  const originalCount = AdminUser.countDocuments.bind(AdminUser);
  let heldOnce = false;
  vi.spyOn(AdminUser, "countDocuments").mockImplementation((async (
    ...args: Parameters<typeof AdminUser.countDocuments>
  ) => {
    const result = await originalCount(...args);
    const filter = args[0] as { role?: string } | undefined;
    if (!heldOnce && filter?.role === "admin") {
      heldOnce = true;
      reached.resolve();
      await gate.promise;
    }
    return result;
  }) as never);

  // 要求 1: 2 人目を削除する。降格して数え（admin は 1 人）、削除の手前で待つ
  const deleteSecond = (async () =>
    (await api(app))
      .delete(`/api/auth/users/${secondId}`)
      .set("Authorization", authFirst))();
  await reached.promise;

  await promoteSecondThenDemoteFirst(authFirst, firstId, secondId);

  gate.resolve();
  const response = await deleteSecond;
  expect(response.status).toBe(409);

  expect(await countAdmins()).toBe(1);
  expect((await AdminUser.findById(secondId))?.role).toBe("admin");
});

it("役割を変えずに名前だけを直しても、役割はそのまま残る", async () => {
  const { authFirst, secondId } = await setUpTwoUsers("editor");

  const response = await putUser(authFirst, secondId, {
    ...secondAs("editor"),
    name: "運営 次郎（改）",
  });
  expect(response.status).toBe(200);
  expect(response.body.user).toMatchObject({
    name: "運営 次郎（改）",
    role: "editor",
  });
  const saved = await AdminUser.findById(secondId);
  expect(saved?.name).toBe("運営 次郎（改）");
  expect(saved?.role).toBe("editor");
});

it("editor を admin に、admin を viewer に変えると、その役割が保存される", async () => {
  const { authFirst, secondId } = await setUpTwoUsers("editor");

  const promoted = await putUser(authFirst, secondId, secondAs("admin"));
  expect(promoted.status).toBe(200);
  expect(promoted.body.user.role).toBe("admin");
  expect((await AdminUser.findById(secondId))?.role).toBe("admin");

  const demoted = await putUser(authFirst, secondId, secondAs("viewer"));
  expect(demoted.status).toBe(200);
  expect(demoted.body.user.role).toBe("viewer");
  expect((await AdminUser.findById(secondId))?.role).toBe("viewer");
});
