/**
 * モデルの選択欄（Issue #568）
 *
 * 目的: システム設定の「用途ごとのモデル」とテーマの「AIパイプライン」で、接続先の種類に合わせてモデルを選ぶ。
 *       - OpenRouter: 推奨を先に出し、残りは名前・ID で検索する
 *       - OpenAI 互換: 接続先が返した一覧から選ぶ・検索する
 *       - Azure OpenAI: デプロイ名を手で入力する。一覧はデプロイ名とは限らないので、参考として見せるだけにする
 * 注意: 欄の値がそのままモデル名になる。どの接続先でも、一覧に無い名前を手で入力できる。
 *       空の欄の意味（システム設定に従う など）は emptyLabel で受け取る。
 */
import React, { useState } from "react";
import type { FC, KeyboardEvent } from "react";
import type { LlmProviderKind } from "../../services/api/types";
import {
  type ModelListResult,
  findModelDetail,
  formatPricing,
  suggestModels,
} from "../../utils/modelList";
import ModelNotices from "./ModelNotices";

/** IME の変換中を示す keyCode（一部ブラウザでは isComposing が false になるため） */
const IME_KEY_CODE = 229;

interface ModelPickerProps {
  /** 入力欄の id（ラベルと結び付ける） */
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** 接続先の種類。分かるまでは null（手入力だけできる） */
  providerKind: LlmProviderKind | null;
  list: ModelListResult;
  target?: "llm" | "embedding";
  /** 空の欄の意味。渡すと、欄に薄く出し、空に戻すボタンも出す */
  emptyLabel?: string;
  disabled?: boolean;
}

const ModelPicker: FC<ModelPickerProps> = ({
  id,
  value,
  onChange,
  providerKind,
  list,
  target = "llm",
  emptyLabel,
  disabled,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  // 開いてから入力したか。入力するまでは、選択中のモデル名で絞り込まない
  const [hasTyped, setHasTyped] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const isAzure = providerKind === "azure-openai";
  const { recommended, others, hiddenCount } = suggestModels(
    list,
    target,
    hasTyped ? value : ""
  );
  const optionIds = [...recommended.map((model) => model.id), ...others];
  const isListShown = isOpen && !isAzure && optionIds.length > 0;
  const listId = `${id}-options`;
  const optionId = (index: number) => `${id}-option-${index}`;

  const open = () => {
    setIsOpen(true);
    setHasTyped(false);
    setActiveIndex(-1);
  };
  const close = () => {
    setIsOpen(false);
    setActiveIndex(-1);
  };
  const select = (model: string) => {
    onChange(model);
    close();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === IME_KEY_CODE) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (isAzure) return;
      e.preventDefault();
      if (!isOpen) {
        open();
        return;
      }
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = Math.min(
        Math.max(activeIndex + step, 0),
        optionIds.length - 1
      );
      setActiveIndex(next);
      document
        .getElementById(optionId(next))
        ?.scrollIntoView?.({ block: "nearest" });
    } else if (e.key === "Enter") {
      // 一覧を取り直して候補が減ると、選んでいた位置の候補が無くなることがある
      const activeModel = isListShown ? optionIds[activeIndex] : undefined;
      if (activeModel) {
        e.preventDefault();
        select(activeModel);
      } else {
        // フォームが送信される。保存中に候補を選べないよう閉じる
        close();
      }
    } else if (e.key === "Escape") {
      close();
    }
  };

  const renderOption = (model: string, index: number, usage?: string) => {
    const detail = findModelDetail(list, model);
    const notes = [
      usage,
      formatPricing(detail),
      detail?.expirationDate && `${detail.expirationDate} に提供終了予定`,
    ].filter(Boolean);
    return (
      // キーボードの操作は入力欄が受け取る（aria-activedescendant）
      // biome-ignore lint/a11y/useKeyWithClickEvents: 上のとおり
      <div
        key={model}
        id={optionId(index)}
        data-model={model}
        // biome-ignore lint/a11y/useSemanticElements: 名前・用途・単価を複数行で見せるため、option 要素は使えない
        role="option"
        tabIndex={-1}
        aria-selected={index === activeIndex}
        // 入力欄からフォーカスを外さない（外すと、選ぶ前に一覧が閉じる）
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => select(model)}
        className={`cursor-pointer rounded px-3 py-2 text-sm hover:bg-muted ${
          index === activeIndex ? "bg-muted" : ""
        }`}
      >
        <span className="font-medium">{detail?.name ?? model}</span>
        {detail && (
          <span className="ml-2 font-mono text-xs text-muted-foreground break-all">
            {model}
          </span>
        )}
        {notes.length > 0 && (
          <span className="block text-xs text-muted-foreground">
            {notes.join(" ／ ")}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="flex-1 min-w-0">
      <div className="flex gap-2">
        <div className="relative flex-1 min-w-0">
          <input
            id={id}
            type="text"
            role="combobox"
            aria-expanded={isListShown}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={
              isListShown && activeIndex >= 0
                ? optionId(activeIndex)
                : undefined
            }
            autoComplete="off"
            value={value}
            placeholder={emptyLabel}
            disabled={disabled}
            onFocus={open}
            onClick={() => !isOpen && open()}
            onBlur={close}
            onChange={(e) => {
              onChange(e.target.value);
              setIsOpen(true);
              setHasTyped(true);
              setActiveIndex(-1);
            }}
            onKeyDown={handleKeyDown}
            className="w-full h-10 px-3 py-2 border border-input rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50 disabled:cursor-not-allowed"
          />
          {isListShown && (
            <div className="absolute z-20 mt-1 w-full max-h-80 overflow-y-auto rounded-md border border-border bg-background p-1 shadow-lg">
              {hiddenCount > 0 && (
                <p className="px-3 py-2 text-xs border-b border-border mb-1 text-muted-foreground">
                  {`ほかの ${hiddenCount} 件は、名前か ID を入力して探せます。`}
                </p>
              )}
              {/* biome-ignore lint/a11y/useFocusableInteractive: フォーカスは入力欄に置いたままにする */}
              {/* biome-ignore lint/a11y/useSemanticElements: 検索できる候補の一覧は select 要素では作れない */}
              <div id={listId} role="listbox" aria-label="モデルの候補">
                {recommended.length > 0 && (
                  // biome-ignore lint/a11y/useSemanticElements: listbox の中のまとまりは role="group" で表す
                  <div role="group" aria-label="推奨">
                    <p className="px-3 py-1 text-xs font-semibold text-muted-foreground">
                      推奨
                    </p>
                    {recommended.map((model, index) =>
                      renderOption(model.id, index, model.usage)
                    )}
                  </div>
                )}
                {others.length > 0 && (
                  // biome-ignore lint/a11y/useSemanticElements: 上と同じ
                  <div role="group" aria-label="モデル">
                    {recommended.length > 0 && (
                      <p className="px-3 py-1 text-xs font-semibold text-muted-foreground">
                        ほかのモデル
                      </p>
                    )}
                    {others.map((model, index) =>
                      renderOption(model, recommended.length + index)
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        {emptyLabel && value && !disabled && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="shrink-0 text-sm underline"
          >
            {emptyLabel}
          </button>
        )}
      </div>
      {isAzure && !disabled && (
        <p className="text-sm text-muted-foreground mt-1">
          Azure OpenAI では、モデル名ではなくデプロイ名を入力してください。
        </p>
      )}
      {isAzure &&
        !disabled &&
        list.kind === "loaded" &&
        list.models.length > 0 && (
          <details className="text-sm text-muted-foreground mt-1">
            <summary className="cursor-pointer">
              {`参考: 接続先が返したモデル ${list.models.length} 件（デプロイ名とは限りません）`}
            </summary>
            <ul className="mt-1 max-h-40 overflow-y-auto pl-5 list-disc font-mono text-xs">
              {list.models.map((model) => (
                <li key={model}>{model}</li>
              ))}
            </ul>
          </details>
        )}
      {!isAzure && !disabled && list.kind === "failed" && (
        <p className="text-sm text-muted-foreground mt-1">
          モデルの一覧を取得できませんでした。モデル名を手で入力してください。
        </p>
      )}
      <ModelNotices model={value} providerKind={providerKind} list={list} />
    </div>
  );
};

export default ModelPicker;
