/**
 * サイト設定の編集フォーム
 *
 * 目的: サイト名・サイト説明と、利用者画面の閲覧にログインを必須にするかどうか、
 *       AI のプロンプトとモデルを参加者に見せるかどうかを編集する。
 * 注意: ログイン必須を ON にすると、利用者画面の閲覧用（viewer）などのアカウントでログインするまで
 *       参加者は利用者画面を使えなくなる。ON にする前にアカウントを作成しておく必要がある。
 */
import React, { useState, useEffect } from "react";
import type { ChangeEvent, FC, FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { apiClient } from "../../services/api/apiClient";
import { ApiErrorType } from "../../services/api/apiError";
import type {
  SiteConfig,
  UpdateSiteConfigPayload,
} from "../../services/api/types";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

interface SiteConfigFormProps {
  siteConfig?: SiteConfig;
}

const SiteConfigForm: FC<SiteConfigFormProps> = ({ siteConfig }) => {
  const navigate = useNavigate();
  const [formData, setFormData] = useState<UpdateSiteConfigPayload>({
    title: "",
    aboutMessage: "",
    requireLogin: false,
    showTransparency: true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (siteConfig) {
      setFormData({
        title: siteConfig.title,
        aboutMessage: siteConfig.aboutMessage || "",
        requireLogin: siteConfig.requireLogin,
        showTransparency: siteConfig.showTransparency,
      });
    }
  }, [siteConfig]);

  const handleChange = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;

    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));

    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: "" }));
    }
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!formData.title) {
      newErrors.title = "サイト名は必須です";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!validate()) {
      return;
    }

    setIsSubmitting(true);

    const result = await apiClient.updateSiteConfig(formData);

    result.match(
      () => {
        navigate("/");
      },
      (error) => {
        console.error("Form submission error:", error);

        if (error.type === ApiErrorType.VALIDATION_ERROR) {
          setErrors({ form: error.message });
        } else {
          alert(`エラーが発生しました: ${error.message}`);
        }
      }
    );

    setIsSubmitting(false);
  };

  return (
    <form onSubmit={handleSubmit} className="max-w-2xl">
      {errors.form && (
        <div className="bg-destructive/20 text-destructive-foreground p-4 rounded mb-4">
          {errors.form}
        </div>
      )}

      <div className="mb-4">
        <label
          htmlFor="title"
          className="block text-foreground font-medium mb-2"
        >
          サイト名
          <span className="text-destructive ml-1">*</span>
        </label>
        <Input
          id="title"
          name="title"
          value={formData.title}
          onChange={handleChange}
          className={errors.title ? "border-destructive" : ""}
        />
        {errors.title && (
          <p className="text-destructive text-sm mt-1">{errors.title}</p>
        )}
      </div>

      <div className="mb-4">
        <label
          htmlFor="aboutMessage"
          className="block text-foreground font-medium mb-2"
        >
          サイト説明（マークダウン形式）
        </label>
        <textarea
          id="aboutMessage"
          name="aboutMessage"
          value={formData.aboutMessage}
          onChange={handleChange}
          className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring"
          rows={10}
        />
        <p className="text-sm text-muted-foreground mt-1">
          マークダウン形式で入力できます。
        </p>
      </div>

      <div className="mb-6">
        <div className="flex items-center gap-2">
          <input
            id="requireLogin"
            name="requireLogin"
            type="checkbox"
            checked={formData.requireLogin}
            onChange={(e) =>
              setFormData((prev) => ({
                ...prev,
                requireLogin: e.target.checked,
              }))
            }
            className="h-4 w-4"
          />
          <label htmlFor="requireLogin" className="text-foreground font-medium">
            利用者画面の閲覧にログインを必須にする
          </label>
        </div>
        <p className="text-sm text-muted-foreground mt-1">
          ON
          にすると、参加者はメールアドレスとパスワードでログインするまで利用者画面を利用できません。
          ON
          にする前に、ユーザー管理で「利用者画面の閲覧用（viewer）」のアカウントを作成してください。
        </p>
      </div>

      <div className="mb-6">
        <div className="flex items-center gap-2">
          <input
            id="showTransparency"
            name="showTransparency"
            type="checkbox"
            checked={formData.showTransparency}
            onChange={(e) =>
              setFormData((prev) => ({
                ...prev,
                showTransparency: e.target.checked,
              }))
            }
            className="h-4 w-4"
          />
          <label
            htmlFor="showTransparency"
            className="text-foreground font-medium"
          >
            AI のプロンプトとモデルを参加者に見せる
          </label>
        </div>
        <p className="text-sm text-muted-foreground mt-1">
          ON
          にすると、テーマのページの「付録」に、使っているプロンプトとモデル、プロンプト・モデル・参考資料の変更履歴（理由を含む）を表示します。OFF
          にしても、変更の記録は残ります。取り下げた重要論点とその理由は、この設定にかかわらず表示します。
        </p>
      </div>

      <div className="flex space-x-4">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "送信中..." : "更新"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => navigate("/")}>
          キャンセル
        </Button>
      </div>
    </form>
  );
};

export default SiteConfigForm;
