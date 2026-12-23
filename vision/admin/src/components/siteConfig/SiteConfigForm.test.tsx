/**
 * SiteConfigForm コンポーネントのユニットテスト
 *
 * 目的: サイト設定フォームの更新成功時およびキャンセル時に
 *       正しいルート（"/"）へナビゲーションすることを検証する。
 *       あわせて、利用者画面のログイン必須の切り替えが保存されることを検証する。
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { apiClient } from "../../services/api/apiClient";
import type { SiteConfig } from "../../services/api/types";
import SiteConfigForm from "./SiteConfigForm";

// apiClient のモック
vi.mock("../../services/api/apiClient", () => ({
  apiClient: {
    updateSiteConfig: vi.fn(),
  },
}));

// react-router-dom の useNavigate のモック
const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

/**
 * テスト用のレンダリングヘルパー
 */
const renderSiteConfigForm = (siteConfig?: SiteConfig) => {
  return render(
    <MemoryRouter>
      <SiteConfigForm siteConfig={siteConfig} />
    </MemoryRouter>
  );
};

describe("SiteConfigForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("更新成功時", () => {
    test('ダッシュボード（"/"）にナビゲーションすること', async () => {
      // 更新APIが成功を返す
      vi.mocked(apiClient.updateSiteConfig).mockResolvedValue({
        match: (onOk: () => void, _onErr: unknown) => {
          onOk();
        },
      } as Awaited<ReturnType<typeof apiClient.updateSiteConfig>>);

      renderSiteConfigForm({
        _id: "site-config-id-001",
        title: "いどばたサイト",
        aboutMessage: "",
        requireLogin: false,
      });

      // タイトルフィールドを入力し、更新ボタンをクリックしてフォームを送信
      const titleInput = screen.getByLabelText(/サイト名/);
      fireEvent.change(titleInput, { target: { value: "いどばたサイト" } });
      fireEvent.click(screen.getByRole("button", { name: "更新" }));

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith("/");
      });
    });
  });

  describe("利用者画面のログイン必須の切り替え", () => {
    /** 更新 API が成功を返すようにする */
    const updateSucceeds = () => {
      vi.mocked(apiClient.updateSiteConfig).mockResolvedValue({
        match: (onOk: () => void, _onErr: unknown) => {
          onOk();
        },
      } as Awaited<ReturnType<typeof apiClient.updateSiteConfig>>);
    };

    test("保存済みの設定が ON なら、チェックが入った状態で表示されること", () => {
      renderSiteConfigForm({
        _id: "site-config-id-001",
        title: "みんなの意見交換の場",
        aboutMessage: "",
        requireLogin: true,
      });

      expect(
        screen.getByLabelText(/利用者画面の閲覧にログインを必須にする/)
      ).toBeChecked();
    });

    test("チェックを入れて更新すると、requireLogin: true で保存されること", async () => {
      updateSucceeds();
      renderSiteConfigForm({
        _id: "site-config-id-001",
        title: "みんなの意見交換の場",
        aboutMessage: "",
        requireLogin: false,
      });

      fireEvent.click(
        screen.getByLabelText(/利用者画面の閲覧にログインを必須にする/)
      );
      fireEvent.click(screen.getByRole("button", { name: "更新" }));

      await waitFor(() => {
        expect(apiClient.updateSiteConfig).toHaveBeenCalledWith({
          title: "みんなの意見交換の場",
          aboutMessage: "",
          requireLogin: true,
        });
      });
    });

    test("チェックを外して更新すると、requireLogin: false で保存されること", async () => {
      updateSucceeds();
      renderSiteConfigForm({
        _id: "site-config-id-001",
        title: "みんなの意見交換の場",
        aboutMessage: "",
        requireLogin: true,
      });

      fireEvent.click(
        screen.getByLabelText(/利用者画面の閲覧にログインを必須にする/)
      );
      fireEvent.click(screen.getByRole("button", { name: "更新" }));

      await waitFor(() => {
        expect(apiClient.updateSiteConfig).toHaveBeenCalledWith(
          expect.objectContaining({ requireLogin: false })
        );
      });
    });
  });

  describe("キャンセルボタンクリック時", () => {
    test('ダッシュボード（"/"）にナビゲーションすること', () => {
      renderSiteConfigForm({
        _id: "site-config-id-001",
        title: "いどばたサイト",
        aboutMessage: "",
        requireLogin: false,
      });

      const cancelButton = screen.getByRole("button", { name: "キャンセル" });
      fireEvent.click(cancelButton);

      expect(mockNavigate).toHaveBeenCalledWith("/");
    });
  });
});
