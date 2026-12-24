/**
 * 管理者ユーザーモデル
 *
 * 目的: 管理画面にアクセスする管理者・編集者ユーザーと、利用者画面の閲覧用の共有アカウント（viewer）の
 *       認証情報を管理する。役割の意味は constants/adminUserRoles.ts を参照する。
 * 注意: password フィールドは select: false のためデフォルトクエリには含まれない。
 *       comparePassword メソッドを使用してパスワード照合を行うこと。
 */

import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { ADMIN_USER_ROLES } from "../constants/adminUserRoles.js";
import type {
  IAdminUser,
  IAdminUserMethods,
  IAdminUserModel,
} from "../types/index.js";

const adminUserSchema = new mongoose.Schema<
  IAdminUser,
  IAdminUserModel,
  IAdminUserMethods
>(
  {
    name: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ADMIN_USER_ROLES,
      default: "editor",
    },
    googleId: {
      type: String,
      default: null,
    },
    lastLogin: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// パスワードが変わったときだけハッシュ化する。
// 注意: Mongoose 9 では pre フックに next が渡らない。async 関数で投げた例外は、保存の失敗として返る
adminUserSchema.pre("save", async function () {
  if (!this.isModified("password")) return;

  const pepperPassword = this.password + process.env.PASSWORD_PEPPER;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(pepperPassword, salt);
});

adminUserSchema.methods.comparePassword = async function (
  candidatePassword: string
) {
  const pepperPassword = candidatePassword + process.env.PASSWORD_PEPPER;
  return bcrypt.compare(pepperPassword, this.password);
};

const AdminUser = mongoose.model<IAdminUser, IAdminUserModel>(
  "AdminUser",
  adminUserSchema
);

export default AdminUser;
