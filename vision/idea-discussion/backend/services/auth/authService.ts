/**
 * 認証サービス
 *
 * 目的: 複数の認証プロバイダー（ローカル等）を管理し、JWT トークンの生成・検証を行う。
 * 注意: シングルトンとして export するため、直接 new AuthService() は行わないこと。
 */

import jwt from "jsonwebtoken";
import type { IAdminUser } from "../../types/index.js";
import { parseJwtSecret } from "../../utils/jwtSecret.js";
import AuthProviderInterface, {
  type AuthCredentials,
} from "./authProviderInterface.js";
import LocalAuthProvider from "./localAuthProvider.js";

/** MongoDB の ObjectId を 16 進数で書いた文字列 */
const OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;

/** JWT ペイロードの型 */
interface JwtPayload {
  id: string;
  role: string;
}

class AuthService {
  private providers: Record<string, AuthProviderInterface>;

  constructor() {
    this.providers = {
      local: new LocalAuthProvider(),
    };
  }

  getProvider(providerName: string): AuthProviderInterface {
    const provider = this.providers[providerName];
    if (!provider) {
      throw new Error(`認証プロバイダー '${providerName}' が見つかりません`);
    }
    return provider;
  }

  async authenticate(
    providerName: string,
    credentials: AuthCredentials
  ): Promise<{ user: IAdminUser; token: string }> {
    const provider = this.getProvider(providerName);
    const user = await provider.authenticate(credentials);

    user.lastLogin = new Date();
    await user.save();

    const token = this.generateToken(user);

    return {
      user,
      token,
    };
  }

  generateToken(user: IAdminUser): string {
    const secret = parseJwtSecret(process.env.JWT_SECRET);
    const expiresIn = (process.env.JWT_EXPIRES_IN ??
      "7d") as jwt.SignOptions["expiresIn"];
    return jwt.sign(
      {
        id: user._id,
        role: user.role,
      },
      secret,
      { expiresIn }
    );
  }

  verifyToken(token: string): JwtPayload {
    const secret = parseJwtSecret(process.env.JWT_SECRET);
    try {
      // 署名の方式は、generateToken が使う HS256 だけを受け付ける
      const payload = jwt.verify(token, secret, { algorithms: ["HS256"] });
      // id は、ユーザーを DB から引く条件にそのまま使われる。文字列の ObjectId だけを受け付ける
      // （オブジェクトを通すと、{ $ne: null } のような条件で、ID を知らないユーザーに当たる）
      if (
        typeof payload !== "object" ||
        typeof payload.id !== "string" ||
        !OBJECT_ID_PATTERN.test(payload.id)
      ) {
        throw new Error("id が ObjectId の文字列ではありません");
      }
      return payload as JwtPayload;
    } catch {
      throw new Error("無効なトークンです");
    }
  }
}

export default new AuthService();
