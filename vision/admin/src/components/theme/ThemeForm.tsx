/**
 * テーマの編集フォーム
 *
 * 「基本情報」（タイトル・説明・タグ）、「参加者への約束と返事」（Issue #638）、
 * 「公開設定」（ステータス・意見の公開のしかた）を区分に分けて表示し、
 * 画面下に固定した保存バーの「更新」ボタンでまとめて保存する。保存に成功すると、テーマ一覧へ戻る。
 * 「AIで下書きを作る」で、入力中のタイトル・説明・タグ、参考資料、「参加者に聞きたいこと」から、
 * タイトル・説明・タグの下書きを作れる（issue #201, #241）。どのステータスのテーマでも使える。
 * 下書きは今の内容と並べて確認してからフォームに反映する。反映しても保存はせず、「更新」で保存する。
 *
 * 注意: テーマの新規作成は、テーマ一覧の「新規テーマ作成」が仮のタイトルのテーマを作って、このフォームを開く（issue #241）。
 *       AIパイプラインは扱わない。テーマ編集ページの「AIパイプライン」タブで別に保存するため、
 *       更新のときにパイプライン設定を送ると、タブで保存した新しい設定を古い値で上書きしてしまう。
 */
import { X } from "lucide-react";
import React, { useState, useEffect, useId } from "react";
import type { ChangeEvent, FC, FormEvent, ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { apiClient } from "../../services/api/apiClient";
import { ApiErrorType } from "../../services/api/apiError";
import type {
  OpinionPublicationMode,
  Theme,
  ThemeStatus,
  UpdateThemePayload,
} from "../../services/api/types";
import { THEME_STATUS_LABELS } from "../../utils/themeStatus";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import ThemeDraftDialog from "./ThemeDraftDialog";

/** 今の状態では受け付けられない変更を表す HTTP ステータス */
const HTTP_CONFLICT = 409;

/** 保存済みのステータスから遷移できる次のステータス */
const ALLOWED_NEXT_STATUSES: Record<ThemeStatus, ThemeStatus[]> = {
  draft: ["active"],
  active: ["closed"],
  closed: ["active", "archived"],
  archived: ["closed"],
};

/** ステータスの選択欄の横に出す説明 */
const STATUS_DESCRIPTIONS: Record<ThemeStatus, string> = {
  draft: "下書き：すべての設定を編集できます",
  active:
    "公開中：AIパイプラインはロックされています（緊急修正で変更できます）",
  closed:
    "終了：参加者は読めますが、書き込めません。「公開中」に戻すと受け付けを再開します。AIパイプラインはロックされています",
  archived:
    "アーカイブ：完全に非公開の状態です。一般ユーザーからはアクセスできません",
};

/** 主催者が参加者に向けて書く 2 つの欄（Issue #638） */
const HOST_MESSAGE_INPUTS = [
  {
    name: "resultUsage",
    label: "結果の使い道",
    help: "始める前に書きます。誰が受け止めるか、何に使うか、いつ返すか。「誰が」は、部署や役割でも構いません。",
    placeholder:
      "例: 出た意見は総務課が読み、来年度の会議の減らし方を決める材料にします。決めたことは、3月末までにこのページでお知らせします。\n例: お互いの考えの違いを知るための会です。この結果で何かを決めることはありません。",
  },
  {
    name: "hostReply",
    label: "主催者からの返事",
    help: "終わった後に書きます。決めたこと、見送ったことと理由、まだ決めていないこと。",
    placeholder:
      "例: 定例会議を隔週にすると決めました。会議の録画は、保管の費用が合わず見送りました。朝会の扱いは、まだ決めていません。",
  },
] as const;

/** 意見の公開のしかたの選択肢（Issue #512） */
const OPINION_PUBLICATION_OPTIONS: Record<
  OpinionPublicationMode,
  { label: string; description: string }
> = {
  automatic: {
    label: "すぐに公開する",
    description:
      "AI が会話から抜き出した意見が、すぐに参加者に見えます。その場で意見を見せ合う会に向いています。",
  },
  after_review: {
    label: "管理者が確かめてから公開する",
    description:
      "抜き出した意見は確認待ちになり、「意見」タブで公開するまで参加者に見えません。重要論点やまとめにも使われないので、会の間も確かめる人が必要です。",
  },
};

interface FormSectionProps {
  /** 区分の見出し */
  title: string;
  /** 見出しの下に出す補足説明（省略可） */
  description?: string;
  children: ReactNode;
}

/**
 * フォームの区分（基本情報・公開設定・AIパイプライン）を、同じ見た目の枠で囲む
 *
 * 見出しの大きさと余白を区分の間でそろえ、どこからどこまでが一つの区分かを分かるようにする。
 */
const FormSection: FC<FormSectionProps> = ({
  title,
  description,
  children,
}) => (
  <section className="rounded-lg border border-border p-4 sm:p-6">
    <h2 className="text-lg font-semibold">{title}</h2>
    {description && (
      <p className="text-muted-foreground text-sm mt-1">{description}</p>
    )}
    <div className="mt-4">{children}</div>
  </section>
);

interface ThemeFormProps {
  /** 編集するテーマ */
  theme: Theme;
  /**
   * フォームの区分の後ろ、保存バーの前に置く区分（参考資料など）
   *
   * 注意: ここに置いた区分はフォームの外にあり、「更新」では保存されない。
   *       その場で API を呼び出す区分だけを置くこと。
   */
  afterSections?: ReactNode;
}

const ThemeForm: FC<ThemeFormProps> = ({ theme, afterSections }) => {
  const navigate = useNavigate();
  // 保存バーのボタンはフォームの外にあるため、form 属性でこのフォームに結び付ける
  const formId = useId();
  const [formData, setFormData] = useState<UpdateThemePayload>({
    title: "",
    description: "",
    resultUsage: "",
    hostReply: "",
    status: "draft",
    tags: [],
    embeddingModel: undefined,
  });
  // 保存済みステータス（未保存の formData.status と分離して管理）
  const [savedStatus, setSavedStatus] = useState<ThemeStatus>(theme.status);
  const [tagInput, setTagInput] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  // 「AIで下書きを作る」のダイアログを開いているか（issue #201）
  const [isDraftDialogOpen, setIsDraftDialogOpen] = useState(false);

  useEffect(() => {
    setFormData({
      title: theme.title,
      description: theme.description || "",
      resultUsage: theme.resultUsage || "",
      hostReply: theme.hostReply || "",
      status: theme.status || "draft",
      tags: theme.tags || [],
      embeddingModel: theme.embeddingModel,
    });
    setSavedStatus(theme.status ?? "draft");
  }, [theme]);

  // 選び直すまでは送らない（formData は undefined のまま）。画面を開いている間に、ほかの管理者が
  // 「確かめてから公開」に変えていたとき、別の項目の更新で「すぐに公開」に戻してしまわないため
  const savedPublicationMode = theme.opinionPublicationMode ?? "automatic";
  const publicationMode =
    formData.opinionPublicationMode ?? savedPublicationMode;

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

  /**
   * タグ入力欄でEnterキーまたはカンマが押されたときにタグを追加する
   */
  const handleTagKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // IME の変換中（変換確定の Enter を含む）はタグを追加しない。
    // 一部ブラウザでは isComposing が false になるため keyCode 229 も確認する
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTag();
    }
  };

  /**
   * formDataからタグ配列を型安全に取得するヘルパー
   */
  const getTags = (): string[] => formData.tags ?? [];

  /**
   * タグ入力欄の値をタグとして追加する
   * setFormDataのfunctional updaterパターンを使用してstale stateを防ぐ
   */
  const addTag = () => {
    const trimmed = tagInput.trim().replace(/,$/, "");
    if (!trimmed) return;
    if (trimmed.length > 50) {
      setErrors((prev) => ({
        ...prev,
        tagInput: "タグは50文字以内で入力してください",
      }));
      return;
    }
    setErrors((prev) => ({ ...prev, tagInput: "" }));
    setFormData((prev) => {
      const prevTags = prev.tags ?? [];
      if (prevTags.includes(trimmed)) return prev;
      return { ...prev, tags: [...prevTags, trimmed] };
    });
    setTagInput("");
  };

  /**
   * 指定インデックスのタグを削除する
   * setFormDataのfunctional updaterパターンを使用してstale stateを防ぐ
   */
  const removeTag = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      tags: (prev.tags ?? []).filter((_, i) => i !== index),
    }));
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!formData.title) {
      newErrors.title = "タイトルは必須です";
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

    // パイプライン設定は送らない（ファイル冒頭の注意を参照）
    const result = await apiClient.updateTheme(theme._id, formData);

    result.match(
      () => {
        navigate("/themes");
      },
      (error) => {
        console.error("Form submission error:", error);

        // 入力の誤りと、今の状態では受け付けられない変更（409。例: ソースガイドが無い資料が残る
        // テーマの公開。issue #273）は、管理者が読みながら直せるようフォームの上に理由を出す
        if (
          error.type === ApiErrorType.VALIDATION_ERROR ||
          error.status === HTTP_CONFLICT
        ) {
          setErrors({ form: error.message });
        } else {
          alert(`エラーが発生しました: ${error.message}`);
        }
      }
    );

    setIsSubmitting(false);
  };

  return (
    <div className="max-w-8xl space-y-6">
      <form id={formId} onSubmit={handleSubmit} className="space-y-6">
        {errors.form && (
          <div className="bg-destructive/20 text-destructive-foreground p-4 rounded mb-4">
            {errors.form}
          </div>
        )}

        <FormSection title="基本情報">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsDraftDialogOpen(true)}
            >
              AIで下書きを作る
            </Button>
            <p className="text-muted-foreground text-sm">
              入力中のタイトル・説明・タグと、下の「参考資料」をもとに、タイトル・説明・タグの下書きを提案します。
            </p>
          </div>
          <div className="mb-4">
            <label
              htmlFor="title"
              className="block text-foreground font-medium mb-2"
            >
              タイトル
              <span className="text-destructive ml-1">*</span>
            </label>
            <Input
              id="title"
              name="title"
              value={formData.title as string}
              onChange={handleChange}
              className={errors.title ? "border-destructive" : ""}
            />
            {errors.title && (
              <p className="text-destructive text-sm mt-1">{errors.title}</p>
            )}
          </div>

          <div className="mb-4">
            <label
              htmlFor="description"
              className="block text-foreground font-medium mb-2"
            >
              説明
            </label>
            <textarea
              id="description"
              name="description"
              value={formData.description}
              onChange={handleChange}
              className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring"
              rows={4}
            />
          </div>

          <div>
            <label
              htmlFor="tagInput"
              className="block text-foreground font-medium mb-2"
            >
              タグ
              <span className="text-muted-foreground ml-1 text-sm">
                (省略可)
              </span>
            </label>
            <div className="flex gap-2 mb-2">
              <Input
                id="tagInput"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={handleTagKeyDown}
                onBlur={addTag}
                placeholder="タグを入力してEnterまたはカンマで追加"
                className="flex-1"
                maxLength={50}
              />
            </div>
            {errors.tagInput && (
              <p className="text-destructive text-sm mt-1">{errors.tagInput}</p>
            )}
            {getTags().length > 0 && (
              <div className="flex flex-wrap gap-1">
                {getTags().map((tag, index) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 border bg-primary-100 text-primary-800 rounded-full px-2 py-0.5 text-sm"
                  >
                    {tag}
                    <button
                      type="button"
                      onClick={() => removeTag(index)}
                      className="text-primary-600 hover:text-primary-900"
                      aria-label={`タグ「${tag}」を削除`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </FormSection>

        <FormSection
          title="参加者への約束と返事"
          description="どちらも省略できます。書いた文は、更新日と一緒に、テーマと論点のページに出ます。AI には渡しません。「公開中」「終了」のときも直せます。"
        >
          <div className="space-y-4">
            {HOST_MESSAGE_INPUTS.map(({ name, label, help, placeholder }) => (
              <div key={name}>
                <label
                  htmlFor={name}
                  className="block text-foreground font-medium mb-2"
                >
                  {label}
                </label>
                <p
                  id={`${name}-help`}
                  className="text-muted-foreground text-sm mb-2"
                >
                  {help}
                </p>
                <textarea
                  id={name}
                  name={name}
                  aria-describedby={`${name}-help`}
                  value={formData[name]}
                  onChange={handleChange}
                  placeholder={placeholder}
                  className="w-full px-3 py-2 border border-input rounded focus:outline-none focus:ring-2 focus:ring-ring"
                  rows={4}
                />
                {/* 書き出したテーマを取り込んで使い回すと、前の会の返事も付いてくる */}
                {name === "hostReply" &&
                  savedStatus === "draft" &&
                  formData.hostReply && (
                    <p className="mt-2 text-sm text-muted-foreground">
                      下書きのテーマに、返事が入っています。別の会に使い回すときは、公開する前に消してください。
                    </p>
                  )}
              </div>
            ))}
          </div>
        </FormSection>

        <FormSection
          title="公開設定"
          description="ステータスを変えると、保存した時点で参加者からの見え方が変わります。"
        >
          <div className="mb-4">
            <label
              htmlFor="status"
              className="block text-foreground font-medium mb-2"
            >
              ステータス
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <select
                id="status"
                name="status"
                value={(formData as UpdateThemePayload).status ?? "draft"}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    status: e.target.value as ThemeStatus,
                  }))
                }
                className="h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {/* 保存済みステータス（現在）を先頭に固定表示 */}
                <option value={savedStatus}>
                  {THEME_STATUS_LABELS[savedStatus]}（現在）
                </option>
                {/* 遷移可能な次のステータス */}
                {ALLOWED_NEXT_STATUSES[savedStatus].map((s) => (
                  <option key={s} value={s}>
                    {THEME_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
              <p className="text-muted-foreground text-sm">
                {STATUS_DESCRIPTIONS[savedStatus]}
              </p>
            </div>
          </div>

          <div>
            <label
              htmlFor="opinionPublicationMode"
              className="block text-foreground font-medium mb-2"
            >
              意見の公開
            </label>
            <select
              id="opinionPublicationMode"
              value={publicationMode}
              onChange={(e) =>
                setFormData((prev) => ({
                  ...prev,
                  opinionPublicationMode: e.target
                    .value as OpinionPublicationMode,
                }))
              }
              aria-describedby="opinionPublicationModeDescription"
              className="h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {Object.entries(OPINION_PUBLICATION_OPTIONS).map(
                ([value, { label }]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                )
              )}
            </select>
            <div
              id="opinionPublicationModeDescription"
              className="text-muted-foreground text-sm mt-2 space-y-1"
            >
              <p>{OPINION_PUBLICATION_OPTIONS[publicationMode].description}</p>
              {publicationMode !== savedPublicationMode && (
                <p>
                  {publicationMode === "after_review"
                    ? "すでに公開した意見は、公開のままです。会話の続きで文が書き換わると、確認待ちに戻ります。"
                    : "いま確認待ちの意見は、自動では公開されません。「意見」タブで公開してください。"}
                </p>
              )}
            </div>
          </div>
        </FormSection>
      </form>

      {afterSections}

      {isDraftDialogOpen && (
        <ThemeDraftDialog
          themeId={theme._id}
          savedStatus={savedStatus}
          current={{
            title: formData.title ?? "",
            description: formData.description ?? "",
            tags: getTags(),
          }}
          onApply={(draft) => {
            setFormData((prev) => ({
              ...prev,
              title: draft.title,
              description: draft.description,
              tags: draft.tags,
            }));
            setErrors((prev) => ({ ...prev, title: "" }));
            setIsDraftDialogOpen(false);
          }}
          onClose={() => setIsDraftDialogOpen(false)}
        />
      )}

      {/* 保存バー。区分が縦に長くても押せるよう、画面下に固定する */}
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 border-t bg-background py-3">
        <p className="mr-auto text-sm text-muted-foreground">
          「更新」で保存されるのは、基本情報、参加者への約束と返事、公開設定です。
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => navigate("/themes")}
        >
          キャンセル
        </Button>
        <Button type="submit" form={formId} disabled={isSubmitting}>
          {isSubmitting ? "送信中..." : "更新"}
        </Button>
      </div>
    </div>
  );
};

export default ThemeForm;
