/**
 * 候補モデルの比較を実行する CLI
 *
 * 目的: パイプラインの既定モデルを見直すため（issue #268）、1つのステージを候補モデルごとに実行し、
 *       出力・自動採点・トークン数・費用を JSON に記録する。
 * 使い方（idea-discussion/backend で実行）:
 *   MODEL_EVAL_MONGODB_URI=mongodb://localhost:27017/idobata_model_eval \
 *   OPENROUTER_EVAL_API_KEY=... \
 *   npx tsx scripts/modelEval/run.ts --stage linking [--models a,b] [--repeat 2]
 * 出力: scripts/modelEval/results/<日時>-<ステージ>.json（結果）と .log（ワーカーのログ）。
 *       results/ は git の管理外である。
 * 注意: - 接続先の DB は、名前に "model_eval" を含むものに限る。実行のたびに DB を空にするため、
 *         開発用の DB を誤って指定しても消さないよう、名前で確かめてから接続する。
 *       - OpenRouter のキーは環境変数で受け取り、実行のたびに作る暗号化キーで暗号化して、
 *         検証用 DB の SystemConfig に入れる。開発環境の暗号化キーや DB のキーは使わない。
 *       - 実際に OpenRouter を呼ぶため費用がかかる。キーには利用額の上限を付けておくこと。
 */
// 最初に LLM 呼び出しの記録を組み込み、そのあとで openai に fetch を使わせる（順序を変えないこと）
import { recorder } from "./installRecorder.js";
import "openai/shims/web";

import { randomBytes } from "node:crypto";
import { createWriteStream, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { format, parseArgs } from "node:util";
import mongoose from "mongoose";
import { Server } from "socket.io";
import SystemConfig from "../../models/SystemConfig.js";
import { encrypt } from "../../services/encryptionService.js";
import { initSocketService } from "../../services/socketService.js";
import { transitDataset } from "./dataset/transitDataset.js";
import { validateDataset } from "./dataset/validateDataset.js";
import {
  type EvalStageId,
  getCandidateModels,
  isEvalStageId,
} from "./evalConfig.js";
import { summarizeCalls } from "./metrics.js";
import { runStage } from "./stageRunners.js";

/** 検証用 DB の名前に含まれていなければならない文字列 */
const EVAL_DB_NAME_MARKER = "model_eval";
/** 暗号化キーの長さ（encryptionService が求める 32 バイト） */
const ENCRYPTION_KEY_BYTES = 32;
/**
 * 1回の検証のあとに待つ時間（ミリ秒）
 *
 * ワーカーは setTimeout で副作用（例: 論点生成のあとのリンキング）を起こす。
 * 次の検証のラベルに切り替える前に、その呼び出し（止める対象）を今の検証の記録に入れるため待つ。
 */
const SIDE_EFFECT_SETTLE_MS = 3000;

const RESULTS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "results"
);

/** 環境変数を読み、なければ止める */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`環境変数 ${name} を設定してください`);
  }
  return value;
}

/** コマンドライン引数を読む */
function parseCliArgs(): {
  stageId: EvalStageId;
  models: string[];
  repeat: number;
} {
  const { values } = parseArgs({
    options: {
      stage: { type: "string" },
      models: { type: "string" },
      repeat: { type: "string", default: "1" },
    },
  });
  if (!values.stage || !isEvalStageId(values.stage)) {
    throw new Error(
      `--stage に検証するステージを指定してください（指定値: ${values.stage ?? "なし"}）`
    );
  }
  const repeat = Number(values.repeat);
  if (!Number.isInteger(repeat) || repeat < 1) {
    throw new Error(
      `--repeat には 1 以上の整数を指定してください（指定値: ${values.repeat}）`
    );
  }
  const models = values.models
    ? values.models.split(",").map((model) => model.trim())
    : getCandidateModels(values.stage);
  // 記録はラベル（ステージ/モデル/回数）で分けるため、同じモデルを2回指定すると記録が混ざる
  if (new Set(models).size !== models.length) {
    throw new Error(
      `--models に同じモデルが重複しています（指定値: ${models.join(", ")}）。同じモデルを複数回試すには --repeat を使ってください`
    );
  }
  return { stageId: values.stage, models, repeat };
}

/** ワーカーのログを、画面ではなくログファイルに書く */
function redirectConsoleToFile(logPath: string): void {
  const stream = createWriteStream(logPath, { flags: "a" });
  const write = (...args: unknown[]) => {
    stream.write(`${format(...args)}\n`);
  };
  console.log = write;
  console.info = write;
  console.warn = write;
  console.error = write;
}

/** 進み具合を画面に出す（console はログファイルに向けているため、標準出力に直接書く） */
function progress(message: string): void {
  process.stdout.write(`${message}\n`);
}

/** 検証用 DB に接続して空にし、OpenRouter のキーを入れる */
async function prepareDatabase(
  mongoUri: string,
  apiKey: string
): Promise<void> {
  // 接続した DB の名前を、DB を空にする前に確かめる（開発用の DB を空にしないため）。
  // 名前は MongoDB のドライバーが接続文字列から解釈したものを使う（複数ホストの形式にも対応するため）
  await mongoose.connect(mongoUri);
  const dbName = mongoose.connection.name;
  if (!dbName.includes(EVAL_DB_NAME_MARKER)) {
    await mongoose.disconnect();
    throw new Error(
      `MODEL_EVAL_MONGODB_URI の DB 名に "${EVAL_DB_NAME_MARKER}" を含めてください（接続先: ${dbName || "なし"}）`
    );
  }
  await mongoose.connection.dropDatabase();

  // 実行のたびに作る暗号化キーで、検証用のキーを暗号化して入れる
  process.env.SYSTEM_CONFIG_ENCRYPTION_KEY =
    randomBytes(ENCRYPTION_KEY_BYTES).toString("base64");
  const { encrypted, iv, tag } = encrypt(apiKey);
  await SystemConfig.create({
    openrouterApiKey: encrypted,
    openrouterApiKeyIv: iv,
    openrouterApiKeyTag: tag,
  });
}

async function main(): Promise<void> {
  const { stageId, models, repeat } = parseCliArgs();
  const mongoUri = requireEnv("MODEL_EVAL_MONGODB_URI");
  const apiKey = requireEnv("OPENROUTER_EVAL_API_KEY");

  const datasetErrors = validateDataset(transitDataset);
  if (datasetErrors.length > 0) {
    throw new Error(
      `データセットに誤りがあります:\n${datasetErrors.join("\n")}`
    );
  }

  mkdirSync(RESULTS_DIR, { recursive: true });
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${stageId}`;
  const resultPath = path.join(RESULTS_DIR, `${runId}.json`);
  const logPath = path.join(RESULTS_DIR, `${runId}.log`);

  await prepareDatabase(mongoUri, apiKey);
  // 抽出ワーカーは保存のたびに画面へ通知する。ポートにつながない Socket.IO サーバーを渡し、
  // 通知は宛先なしで終わらせる（初期化しないと、最初の1件を保存した直後に例外で止まる）
  initSocketService(new Server());
  redirectConsoleToFile(logPath);
  progress(
    `ステージ: ${stageId} / 候補: ${models.join(", ")} / 繰り返し: ${repeat}`
  );

  const runs = [];
  for (const model of models) {
    for (let attempt = 1; attempt <= repeat; attempt++) {
      const label = `${stageId}/${model}/${attempt}`;
      recorder.setLabel(label);
      const startedAt = Date.now();
      const { outputs, metrics } = await runStage(
        transitDataset,
        stageId,
        model
      );
      const durationMs = Date.now() - startedAt;
      await new Promise((resolve) =>
        setTimeout(resolve, SIDE_EFFECT_SETTLE_MS)
      );

      const calls = recorder.records.filter((record) => record.label === label);
      const callSummary = summarizeCalls(model, calls);
      runs.push({
        model,
        attempt,
        durationMs,
        callSummary,
        metrics,
        outputs,
        calls,
      });
      progress(
        `${label}: ${callSummary.calls}件 / エラー ${callSummary.errors}件 / $${callSummary.costUsd.toFixed(4)} / ${Math.round(durationMs / 1000)}秒`
      );
      // 書き出しは毎回行い、途中で止まってもそこまでの結果を残す
      writeFileSync(
        resultPath,
        JSON.stringify({ stageId, datasetId: transitDataset.id, runs }, null, 2)
      );
    }
  }

  progress(`結果: ${resultPath}`);
  progress(`ログ: ${logPath}`);
}

main()
  .catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`
    );
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
