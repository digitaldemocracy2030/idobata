/**
 * AIパイプライン透明性表示コンポーネント
 *
 * 目的: AIパイプラインの処理段階をタイムライン形式で表示し、
 *       透明性を確保する。折りたたみ（Collapsible）形式で表示を制御する。
 * 注意: showTransparency が false の場合はセクション自体を非表示にする。
 */

import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useState } from "react";
import {
  type ChangeLog,
  type DocumentChangeLog,
  type PipelineStage,
  type ReferenceDocumentChangeAction,
  type TransparencyResponse,
  apiClient,
} from "../../services/api/apiClient";
import SectionHeading from "../common/SectionHeading";
import { PipelineStageCard } from "./PipelineStageCard";

interface PipelineTransparencyProps {
  /** 表示対象のテーマID */
  themeId: string;
}

/** システム設定からの変更を、1 回の変更（同じ日時）ごとにまとめる。緊急修正は 1 件ずつのまま */
function groupChangeLogs(changeLogs: ChangeLog[]): ChangeLog[][] {
  const groups: ChangeLog[][] = [];
  for (const log of changeLogs) {
    const group = groups.find(
      ([first]) =>
        log.origin === "system" &&
        first.origin === "system" &&
        first.changedAt === log.changedAt
    );
    if (group) {
      group.push(log);
    } else {
      groups.push([log]);
    }
  }
  return groups;
}

/** 前後のモデルが同じ変更を 1 行にまとめる（処理の数だけ同じ行が並ばないようにする） */
function summarizeModelChanges(
  logs: ChangeLog[]
): { modelChange: string; stageIds: string[] }[] {
  const stageIdsByChange = new Map<string, string[]>();
  for (const log of logs) {
    const modelChange = `${log.previousModel ?? "モデル未設定"} → ${log.newModel ?? "モデル未設定"}`;
    const stageIds = stageIdsByChange.get(modelChange) ?? [];
    stageIdsByChange.set(modelChange, [...stageIds, log.stageId]);
  }
  return [...stageIdsByChange].map(([modelChange, stageIds]) => ({
    modelChange,
    stageIds,
  }));
}

/**
 * パイプライン設定の変更ログを表示するコンポーネント
 */
function ChangeLogSection({
  changeLogs,
  stages,
}: {
  changeLogs: ChangeLog[];
  stages: PipelineStage[];
}) {
  const stageName = (id: string) =>
    stages.find((stage) => stage.id === id)?.name ?? id;
  return (
    <div className="mt-6 border-t border-zinc-200 pt-4">
      <h3 className="text-sm font-semibold text-zinc-700 mb-3">
        プロンプトとモデルの変更履歴
      </h3>
      <ul className="space-y-3">
        {groupChangeLogs(changeLogs).map((logs, index) => {
          const [log] = logs;
          const isSystem = log.origin === "system";
          return (
            <li
              key={log._id ?? `${log.stageId}-${log.changedAt}-${index}`}
              className="text-sm text-zinc-600 bg-zinc-50 rounded p-3"
            >
              <p className="font-medium text-zinc-800 mb-1">
                [{new Date(log.changedAt).toLocaleString("ja-JP")}]{" "}
                {isSystem ? "使用モデルの変更" : stageName(log.stageId)}
              </p>
              <p className="text-zinc-600">理由: {log.reason}</p>
              {isSystem && (
                <ul className="mt-1 list-disc pl-5 break-words">
                  {summarizeModelChanges(logs).map(
                    ({ modelChange, stageIds }) => (
                      <li key={modelChange}>
                        {modelChange}（{stageIds.map(stageName).join("、")}）
                      </li>
                    )
                  )}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** 参考資料の変更の種類の表示ラベル（キーが増えたら型エラーで気づけるよう Record にする） */
const DOCUMENT_ACTION_LABELS: Record<ReferenceDocumentChangeAction, string> = {
  add: "追加",
  update: "更新",
  delete: "削除",
  update_source_guide: "ソースガイドの更新",
};

/**
 * 参考資料の変更履歴（日時・資料名・変更の種類・理由）を表示するコンポーネント
 */
function DocumentChangeLogSection({ logs }: { logs: DocumentChangeLog[] }) {
  return (
    <div className="mt-6 border-t border-zinc-200 pt-4">
      <h3 className="text-sm font-semibold text-zinc-700 mb-3">
        参考資料の変更履歴
      </h3>
      <ul className="space-y-3">
        {logs.map((log, index) => (
          <li
            key={log._id ?? `${log.fileName}-${log.changedAt}-${index}`}
            className="text-sm text-zinc-600 bg-zinc-50 rounded p-3"
          >
            <p className="font-medium text-zinc-800 mb-1">
              [{new Date(log.changedAt).toLocaleString("ja-JP")}] {log.fileName}
              （{DOCUMENT_ACTION_LABELS[log.action]}）
            </p>
            <p className="text-zinc-600">理由: {log.reason}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * テーマのAI処理パイプライン透明性情報を取得・表示するコンポーネント
 */
export function PipelineTransparency({ themeId }: PipelineTransparencyProps) {
  const [data, setData] = useState<TransparencyResponse | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function fetchTransparency() {
      setIsLoading(true);
      const result = await apiClient.getThemeTransparency(themeId);
      if (result.isOk()) {
        setData(result.value);
      }
      setIsLoading(false);
    }
    fetchTransparency();
  }, [themeId]);

  // ロード中または非表示設定の場合はnullを返す
  if (isLoading || !data || !data.showTransparency) {
    return null;
  }

  return (
    <section className="mb-12">
      <SectionHeading title="付録" />
      <p className="text-sm text-zinc-600 mb-4">
        あなたの意見は{data.stages.length}
        段階のAI処理パイプラインで処理されます。各段階のプロンプトとモデルを確認できます。
      </p>

      {/* 展開ボタン：ボーダーと背景で「クリックできる」ことを明示 */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex items-center justify-between w-full px-4 py-3 rounded-lg border-2 border-blue-200 bg-blue-50 hover:bg-blue-100 transition-colors text-left"
        aria-expanded={isOpen}
      >
        <span className="text-sm font-semibold text-blue-700">
          {isOpen
            ? "パイプラインの詳細を閉じる"
            : "パイプラインの詳細を見る（クリックして展開）"}
        </span>
        {isOpen ? (
          <ChevronUp className="w-5 h-5 text-blue-600 flex-shrink-0" />
        ) : (
          <ChevronDown className="w-5 h-5 text-blue-600 flex-shrink-0" />
        )}
      </button>

      {isOpen && (
        <div className="mt-4">
          {data.stages.map((stage) => (
            <PipelineStageCard key={stage.id} stage={stage} />
          ))}
        </div>
      )}

      {/* 変更ログ表示 */}
      {data.changeLogs && data.changeLogs.length > 0 && (
        <ChangeLogSection changeLogs={data.changeLogs} stages={data.stages} />
      )}

      {/* 参考資料の変更履歴表示 */}
      {data.documentChangeLogs && data.documentChangeLogs.length > 0 && (
        <DocumentChangeLogSection logs={data.documentChangeLogs} />
      )}
    </section>
  );
}
