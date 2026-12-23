/**
 * 管理画面のログイン状態
 *
 * 目的: 管理画面のトークン（localStorage の auth_token）とログイン中のユーザーを管理する。
 * 注意: 利用者画面の閲覧用の共有アカウント（viewer）は管理画面に入れない。
 *       ログイン時に viewer なら拒否し、保存済みのトークンが viewer のものなら起動時に消す。
 */
import React, { createContext, useContext, useState, useEffect } from "react";
import { apiClient } from "../services/api/apiClient";
import type { User } from "../services/api/types";

/**
 * ログインの結果
 * - success: ログインできた
 * - invalid_credentials: メールアドレスかパスワードが違う
 * - viewer_account: 利用者画面の閲覧用（viewer）のアカウントのため、管理画面には入れない
 */
export type LoginOutcome = "success" | "invalid_credentials" | "viewer_account";

/** 利用者画面の閲覧用（管理画面に入れない）のアカウントかどうか */
const isViewerAccount = (user: User): boolean => user.role === "viewer";

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<LoginOutcome>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

interface AuthProviderProps {
  children: React.ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const initAuth = async () => {
      const storedToken = localStorage.getItem("auth_token");

      if (storedToken) {
        setToken(storedToken);
        // 確認の応答を待つ間にログインし直していたら、古いトークンの結果は反映しない
        const isStale = () =>
          localStorage.getItem("auth_token") !== storedToken;
        try {
          const result = await apiClient.getCurrentUser();
          if (!isStale()) {
            if (result.isOk() && !isViewerAccount(result.value.user)) {
              setUser(result.value.user);
            } else {
              localStorage.removeItem("auth_token");
              setToken(null);
            }
          }
        } catch (error) {
          console.error("Failed to get current user:", error);
          if (!isStale()) {
            localStorage.removeItem("auth_token");
            setToken(null);
          }
        }
      }

      setIsLoading(false);
    };

    initAuth();
  }, []);

  const login = async (
    email: string,
    password: string
  ): Promise<LoginOutcome> => {
    const result = await apiClient.login(email, password);
    if (!result.isOk()) {
      return "invalid_credentials";
    }
    const { token, user } = result.value;
    if (isViewerAccount(user)) {
      return "viewer_account";
    }
    localStorage.setItem("auth_token", token);
    setToken(token);
    setUser(user);
    return "success";
  };

  const logout = () => {
    localStorage.removeItem("auth_token");
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: !!user,
        isLoading,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
