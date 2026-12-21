import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MongoDB に繋がずに試すため、AdminUser を差し替える
vi.mock("../models/AdminUser.js", () => {
  const MockAdminUser = vi.fn(function (fields) {
    Object.assign(this, fields, { _id: "new-admin-id" });
  });
  MockAdminUser.countDocuments = vi.fn();
  MockAdminUser.prototype.save = vi.fn();
  return { default: MockAdminUser };
});

import AdminUser from "../models/AdminUser.js";
import { initializeAdminUser } from "./authController.js";

const TOKEN = "test-bootstrap-token";

const makeReq = (headers = {}) => ({
  headers,
  body: {
    name: "管理者",
    email: "admin@example.org",
    password: "long-enough-password",
  },
});

const makeRes = () => {
  const res = {};
  res.status = vi.fn(() => res);
  res.json = vi.fn(() => res);
  return res;
};

const originalEnv = { ...process.env };

describe("initializeAdminUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, ADMIN_BOOTSTRAP_TOKEN: TOKEN };
    AdminUser.countDocuments.mockResolvedValue(0);
    AdminUser.prototype.save.mockResolvedValue(undefined);
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("ADMIN_BOOTSTRAP_TOKEN が設定されていなければ 403 を返す", async () => {
    process.env.ADMIN_BOOTSTRAP_TOKEN = "";
    const res = makeRes();

    await initializeAdminUser(makeReq({ "x-admin-bootstrap-token": "" }), res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json.mock.calls[0][0].message).toContain(
      "ADMIN_BOOTSTRAP_TOKEN"
    );
    expect(AdminUser).not.toHaveBeenCalled();
  });

  it("ヘッダーが無ければ 401 を返す", async () => {
    const res = makeRes();

    await initializeAdminUser(makeReq(), res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(AdminUser.countDocuments).not.toHaveBeenCalled();
    expect(AdminUser).not.toHaveBeenCalled();
  });

  it("同じ長さで中身の違うトークンは 401 を返す", async () => {
    const res = makeRes();

    await initializeAdminUser(
      makeReq({ "x-admin-bootstrap-token": "test-bootstrap-tokeX" }),
      res
    );

    expect(res.status).toHaveBeenCalledWith(401);
    expect(AdminUser).not.toHaveBeenCalled();
  });

  it("長さの違うトークンも 401 を返す", async () => {
    const res = makeRes();

    await initializeAdminUser(
      makeReq({ "x-admin-bootstrap-token": `${TOKEN}x` }),
      res
    );

    expect(res.status).toHaveBeenCalledWith(401);
    expect(AdminUser).not.toHaveBeenCalled();
  });

  it("トークンが合っていれば最初の管理者を作る", async () => {
    const res = makeRes();

    await initializeAdminUser(
      makeReq({ "x-admin-bootstrap-token": TOKEN }),
      res
    );

    expect(AdminUser).toHaveBeenCalledWith({
      name: "管理者",
      email: "admin@example.org",
      password: "long-enough-password",
      role: "admin",
    });
    expect(AdminUser.prototype.save).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("トークンが合っていても、管理者が既にいれば 403 を返す", async () => {
    AdminUser.countDocuments.mockResolvedValue(1);
    const res = makeRes();

    await initializeAdminUser(
      makeReq({ "x-admin-bootstrap-token": TOKEN }),
      res
    );

    expect(res.status).toHaveBeenCalledWith(403);
    expect(AdminUser).not.toHaveBeenCalled();
  });
});
