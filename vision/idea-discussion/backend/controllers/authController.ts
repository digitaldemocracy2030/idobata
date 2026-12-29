/**
 * 認証コントローラー
 *
 * 目的: 管理者ユーザーの初期化・ログイン・取得・作成・一覧・更新・削除
 *       およびセットアップ状態確認APIを提供する。
 * 注意: 最初の管理者の作成には、環境変数 ADMIN_BOOTSTRAP_TOKEN と同じ値を
 *       x-admin-bootstrap-token ヘッダーで送る必要がある（本家 GHSA-m9mj-r35h-64cm）。
 */

import crypto from "node:crypto";
import type { Request, Response } from "express";
import mongoose from "mongoose";
import {
  type AdminUserRole,
  parseAdminUserRole,
} from "../constants/adminUserRoles.js";
import AdminUser from "../models/AdminUser.js";
import authService from "../services/auth/authService.js";
import type { IAdminUser } from "../types/index.js";

/** 最初の管理者の作成で、セットアップ用トークンを送るヘッダー名 */
const ADMIN_BOOTSTRAP_TOKEN_HEADER = "x-admin-bootstrap-token";

/**
 * 送られてきたセットアップ用トークンが、環境変数 ADMIN_BOOTSTRAP_TOKEN と一致するかを確かめる
 *
 * @param provided - x-admin-bootstrap-token ヘッダーの値（無ければ undefined。重複して送られると配列）
 * @param expected - 環境変数 ADMIN_BOOTSTRAP_TOKEN の値（空でないこと）
 * @returns 一致すれば true
 * 注意: 比べるのにかかる時間からトークンの中身を推測されないよう、timingSafeEqual で比べる
 */
const isValidBootstrapToken = (
  provided: string | string[] | undefined,
  expected: string
): boolean => {
  if (typeof provided !== "string") {
    return false;
  }
  const providedBytes = Buffer.from(provided);
  const expectedBytes = Buffer.from(expected);
  if (providedBytes.length !== expectedBytes.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBytes, expectedBytes);
};

/** すべてが、空でない文字列かどうか（本文の値は、配列やオブジェクトでも届く） */
const isNonEmptyString = (...values: unknown[]): boolean =>
  values.every((value) => typeof value === "string" && value !== "");

/**
 * 最初の管理者を作る
 *
 * 注意: 公開したサーバーで、運営者より先に誰かが管理者を作れないように、
 *       ADMIN_BOOTSTRAP_TOKEN と同じ値を x-admin-bootstrap-token ヘッダーで送ったときだけ作る。
 *       ADMIN_BOOTSTRAP_TOKEN が空なら 403、ヘッダーの値が違えば 401 を返す。
 *       管理者が既にいれば、トークンが合っていても 403 を返す。
 */
const initializeAdminUser = async (req: Request, res: Response) => {
  try {
    const bootstrapToken = process.env.ADMIN_BOOTSTRAP_TOKEN;
    if (!bootstrapToken) {
      return res.status(403).json({
        message:
          "最初の管理者を作るには、サーバーの環境変数 ADMIN_BOOTSTRAP_TOKEN を設定してください",
      });
    }

    if (
      !isValidBootstrapToken(
        req.headers[ADMIN_BOOTSTRAP_TOKEN_HEADER],
        bootstrapToken
      )
    ) {
      return res.status(401).json({
        message: "セットアップ用トークンが正しくありません",
      });
    }

    const adminCount = await AdminUser.countDocuments();

    if (adminCount > 0) {
      return res.status(403).json({
        message: "管理者ユーザーは既に初期化されています",
      });
    }

    const { name, email, password } = req.body;

    if (!isNonEmptyString(name, email, password)) {
      return res.status(400).json({
        message: "名前、メールアドレス、パスワードは必須です",
      });
    }

    const newUser = new AdminUser({
      name,
      email,
      password,
      role: "admin", // 初期ユーザーは常に管理者権限
    });

    await newUser.save();

    res.status(201).json({
      message: "初期管理者ユーザーが正常に作成されました",
      user: {
        id: newUser._id,
        email: newUser.email,
        name: newUser.name,
        role: newUser.role,
      },
    });
  } catch (error) {
    console.error("[AuthController] Initialize admin user error:", error);
    res.status(500).json({ message: "サーバーエラーが発生しました" });
  }
};

const login = async (req: Request, res: Response) => {
  const { email, password } = req.body;

  try {
    // 文字列だけを受け付ける。配列を通すと、検索の条件が「候補のどれか」になり、
    // 1 回の要求で何千件ものメールアドレスを試せてしまう
    if (!isNonEmptyString(email, password)) {
      return res.status(400).json({
        message: "メールアドレスとパスワードを入力してください",
      });
    }

    try {
      const { user, token } = await authService.authenticate("local", {
        email,
        password,
      });

      res.json({
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
      });
    } catch (error) {
      console.error("[AuthController] Authentication error:", error);
      return res.status(401).json({ message: "認証に失敗しました" });
    }
  } catch (error) {
    console.error("[AuthController] Login error:", error);
    res.status(500).json({ message: "サーバーエラーが発生しました" });
  }
};

const getCurrentUser = async (req: Request, res: Response) => {
  try {
    const user = await AdminUser.findById(req.user?.id);

    if (!user) {
      return res.status(404).json({ message: "ユーザーが見つかりません" });
    }

    res.json({
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (error) {
    console.error("[AuthController] Get current user error:", error);
    res.status(500).json({ message: "サーバーエラーが発生しました" });
  }
};

/** 役割の指定が不正なときに返すメッセージ */
const INVALID_ROLE_MESSAGE =
  "役割は admin・editor・viewer のいずれかを指定してください";

/** 読んでから書くまでの間に、別の操作で役割が変わっていた（または消されていた）ときに返すメッセージ */
const ROLE_CHANGED_MESSAGE =
  "ほかの操作で、このユーザーの状態が変わりました。一覧を読み直してから、もう一度お試しください";

const createAdminUser = async (req: Request, res: Response) => {
  try {
    const { name, email, password, role } = req.body;

    if (!isNonEmptyString(name, email, password)) {
      return res.status(400).json({
        message: "名前、メールアドレス、パスワードは必須です",
      });
    }
    // 役割の省略は editor として扱う。指定された場合は一覧にある役割だけを受け付ける
    const newUserRole =
      role === undefined ? "editor" : parseAdminUserRole(role);
    if (!newUserRole) {
      return res.status(400).json({ message: INVALID_ROLE_MESSAGE });
    }

    const existingUser = await AdminUser.findOne({ email });
    if (existingUser) {
      return res.status(400).json({
        message: "このメールアドレスは既に使用されています",
      });
    }

    const newUser = new AdminUser({
      name,
      email,
      password,
      role: newUserRole,
    });

    await newUser.save();

    res.status(201).json({
      message: "管理者ユーザーが正常に作成されました",
      user: {
        id: newUser._id,
        email: newUser.email,
        name: newUser.name,
        role: newUser.role,
      },
    });
  } catch (error) {
    console.error("[AuthController] Create admin user error:", error);
    res.status(500).json({ message: "サーバーエラーが発生しました" });
  }
};

/**
 * admin を demotedRole（editor か viewer）に降格する。降格によって admin が1人もいなくなる場合は元に戻し、false を返す。
 *
 * 降格先は、最終的に保存する役割と同じにする。後続の save() が失敗したときに、
 * 求められたより強い権限（viewer に変えるつもりが editor など）が残らないようにするため。
 *
 * 降格（PUT）と削除（DELETE、admin は降格してから削除する）の両方で使う。
 * 「先に数えてから書き込む」と、admin 2人が同時に互いを削除・降格したときに
 * 両方の判定が通って admin がいなくなる。そのため「先に降格してから数え、0人なら戻す」順にする。
 * 同時に実行された各リクエストは、自分の降格が反映された後に数えるため、
 * 最後に数えたリクエストは必ず0人を検出して戻す（両方が戻すこともある）。
 *
 * 注意: トランザクションは使わない（ローカルの MongoDB は単体構成で、トランザクションを使えないため）。
 *       降格から戻すまでの短い間は、admin が0人に見えることがある。
 */
const demoteAdminKeepingAtLeastOne = async (
  userId: IAdminUser["_id"],
  demotedRole: Exclude<AdminUserRole, "admin">
): Promise<boolean> => {
  await AdminUser.updateOne({ _id: userId }, { role: demotedRole });
  const remainingAdmins = await AdminUser.countDocuments({ role: "admin" });
  if (remainingAdmins === 0) {
    await AdminUser.updateOne({ _id: userId }, { role: "admin" });
    return false;
  }
  return true;
};

/**
 * 管理者ユーザーの一覧を返す（GET /auth/users）。
 *
 * 作成日時の古い順に並べる。パスワード（select: false）・googleId は返さない。
 */
const listAdminUsers = async (_req: Request, res: Response) => {
  try {
    const users = await AdminUser.find().sort({ createdAt: 1 });

    res.json({
      users: users.map((user) => ({
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        lastLogin: user.lastLogin,
        createdAt: user.createdAt,
      })),
    });
  } catch (error) {
    console.error("[AuthController] List admin users error:", error);
    res.status(500).json({ message: "サーバーエラーが発生しました" });
  }
};

/**
 * 管理者ユーザーの名前・メールアドレス・役割・パスワードを更新する（PUT /auth/users/:id）。
 *
 * - password は空でない文字列が送られたときだけ変更する
 * - パスワードのハッシュ化は AdminUser の pre("save") フックで行うため、
 *   更新クエリ（findByIdAndUpdate 等）ではなく save() で保存する
 * - 自分自身の降格と、最後の admin の降格は 400 で拒否する
 */
const updateAdminUser = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { name, email, role, password } = req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof email !== "string" ||
      !email.trim()
    ) {
      return res.status(400).json({
        message: "名前とメールアドレスは必須です",
      });
    }
    const newRole = parseAdminUserRole(role);
    if (!newRole) {
      return res.status(400).json({ message: INVALID_ROLE_MESSAGE });
    }
    if (password !== undefined && typeof password !== "string") {
      return res.status(400).json({
        message: "パスワードは文字列で指定してください",
      });
    }

    // 不正な形式の ID は findById が CastError を投げるため、存在しないユーザーと同じく 404 にする
    const user = mongoose.isValidObjectId(id)
      ? await AdminUser.findById(id)
      : null;
    if (!user) {
      return res.status(404).json({ message: "ユーザーが見つかりません" });
    }

    // メールアドレスはスキーマで小文字化・前後の空白除去されるため、重複判定も同じ形にそろえる
    const normalizedEmail = email.trim().toLowerCase();
    const duplicateUser = await AdminUser.findOne({
      email: normalizedEmail,
      _id: { $ne: user._id },
    });
    if (duplicateUser) {
      return res.status(400).json({
        message: "このメールアドレスは既に使用されています",
      });
    }

    // editor・viewer のどちらへの変更も、admin 権限を失う降格として扱う
    const isDemotingAdmin = user.role === "admin" && newRole !== "admin";
    if (isDemotingAdmin) {
      if (String(user._id) === String(req.user?.id)) {
        return res.status(400).json({
          message: "自分自身の役割は変更できません",
        });
      }
      if (!(await demoteAdminKeepingAtLeastOne(user._id, newRole))) {
        return res.status(400).json({
          message: "最後の管理者（admin）の役割は変更できません",
        });
      }
    } else if (newRole !== user.role) {
      // 読んだときの役割のままのときだけ書く。読んだ後に別の操作で admin になっていた人を、
      // 人数を確かめずに降格しないため
      const changed = await AdminUser.updateOne(
        { _id: user._id, role: user.role },
        { role: newRole }
      );
      if (changed.matchedCount === 0) {
        return res.status(409).json({ message: ROLE_CHANGED_MESSAGE });
      }
    }

    // 役割は、上の更新で書き終えている。save() では書かない。
    // save() は読んだときの文書をもとに書くので、ここで役割も書くと、降格して人数を確かめた後に
    // 別の操作で admin に戻された人を、確かめ直さずにもう一度降格してしまう
    user.name = name.trim();
    user.email = normalizedEmail;
    if (password) {
      user.password = password;
    }
    await user.save();

    res.json({
      message: "管理者ユーザーを更新しました",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: newRole,
      },
    });
  } catch (error) {
    console.error("[AuthController] Update admin user error:", error);
    res.status(500).json({ message: "サーバーエラーが発生しました" });
  }
};

/**
 * 管理者ユーザーを削除する（DELETE /auth/users/:id）。
 *
 * - 自分自身と、最後の admin は 400 で拒否する
 * - protect はリクエストのたびに DB からユーザーを読み直すため、
 *   削除したユーザーの発行済みトークンはすぐに使えなくなる
 * - PipelineConfigChangeLog.changedBy の参照は履歴として残す（表示する画面がないため）
 */
const deleteAdminUser = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const user = mongoose.isValidObjectId(id)
      ? await AdminUser.findById(id)
      : null;
    if (!user) {
      return res.status(404).json({ message: "ユーザーが見つかりません" });
    }

    // URL の ID は大文字の16進数でも同じユーザーを指すため、取得したユーザーの ID で比べる
    if (String(user._id) === String(req.user?.id)) {
      return res.status(400).json({ message: "自分自身は削除できません" });
    }

    if (
      user.role === "admin" &&
      !(await demoteAdminKeepingAtLeastOne(user._id, "editor"))
    ) {
      return res.status(400).json({
        message: "最後の管理者（admin）は削除できません",
      });
    }

    // admin でないときだけ消す。降格してから消すまでの間に別の操作で admin に戻されていたら、
    // 人数を確かめずに消さない（読んだときに admin でなかった人が、その後に admin になっていた場合も同じ）
    const deleted = await AdminUser.deleteOne({
      _id: user._id,
      role: { $ne: "admin" },
    });
    if (deleted.deletedCount === 0) {
      return res.status(409).json({ message: ROLE_CHANGED_MESSAGE });
    }

    res.json({ message: "管理者ユーザーを削除しました" });
  } catch (error) {
    console.error("[AuthController] Delete admin user error:", error);
    res.status(500).json({ message: "サーバーエラーが発生しました" });
  }
};

const getSetupStatus = async (req: Request, res: Response) => {
  try {
    const adminExists = await AdminUser.exists({});
    res.json({ needsSetup: !adminExists });
  } catch (error) {
    console.error("[AuthController] Get setup status error:", error);
    res.status(500).json({ message: "サーバーエラーが発生しました" });
  }
};

export {
  login,
  getCurrentUser,
  createAdminUser,
  listAdminUsers,
  updateAdminUser,
  deleteAdminUser,
  initializeAdminUser,
  getSetupStatus,
};
