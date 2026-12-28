/**
 * パイプライン設定解決サービス
 *
 * 目的: テーマ単位のパイプラインステージ別モデル/プロンプト設定を解決する。
 *       設定の優先度は Theme.pipelineConfig > customPrompt（chatステージのみ）> デフォルト値 の順。
 *       モデルのデフォルト値は、接続先の段（標準・上位・図表）に登録したモデル。OpenRouter で未登録ならステージの既定（Issue #552）。
 *       プロンプト解決後に {{theme_title}} / {{theme_description}} 変数を実値で置換する。
 * 注意: テーマが見つからない場合やエラー時はデフォルト値にフォールバックする。
 *       テーマが見つからない場合は変数置換をスキップし、テンプレート文字列がそのまま使われる。
 */

import { getPipelineStageById } from "../constants/pipelineStages.js";
import Theme from "../models/Theme.js";
import { resolveTierModel } from "./llmConnectionService.js";

/**
 * XML特殊文字をエスケープする。
 *
 * デフォルトプロンプトは <discussion_theme> タグを含むXML構造であるため、
 * テーマのタイトル・説明文に含まれる特殊文字をエスケープして構造の破壊を防ぐ。
 *
 * @param value - エスケープ対象の文字列
 * @returns XMLエスケープ済みの文字列
 */
export function escapeXmlValue(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * テーマのタイトル・説明文からプロンプトテンプレート変数マップを生成する。
 *
 * pipelineConfigService と transparencyController の両方で共通使用する。
 * 将来的に変数が増えた場合もここを更新するだけで両箇所に反映される。
 *
 * @param theme - タイトルと説明文を持つオブジェクト
 * @returns applyTemplateVariables に渡す変数マップ
 */
export function buildTemplateVariables(theme: {
  title?: string | null;
  description?: string | null;
}): Record<string, string> {
  return {
    theme_title: escapeXmlValue(theme.title ?? ""),
    theme_description: escapeXmlValue(theme.description ?? ""),
  };
}

/**
 * プロンプトテンプレートの変数を実値で置換する。
 *
 * 対応変数:
 * - {{theme_title}}: テーマのタイトル
 * - {{theme_description}}: テーマの説明文
 *
 * 注意: String#replaceAll の第2引数が文字列の場合、$& や $1 等の置換パターンが
 *       解釈されるため、関数形式 (() => value) を使用してリテラル置換を保証する。
 *
 * @param template - 置換対象のプロンプトテンプレート文字列
 * @param variables - 変数名と置換値のマップ
 * @returns 変数置換後のプロンプト文字列
 */
export function applyTemplateVariables(
  template: string,
  variables: Record<string, string>
): string {
  return Object.entries(variables).reduce(
    (result, [key, value]) => result.replaceAll(`{{${key}}}`, () => value),
    template
  );
}

/**
 * 指定されたテーマIDとステージIDに対して、使用するモデルとプロンプトを解決して返す。
 *
 * 優先度:
 * 1. Theme.pipelineConfig.get(stageId).model / .prompt
 * 2. chatステージのみ: Theme.customPrompt（後方互換）
 * 3. モデル: 接続先の段に登録したモデル（OpenRouter で未登録なら pipelineStages.ts の defaultModel）
 *    プロンプト: pipelineStages.ts の defaultPrompt
 *
 * プロンプト解決後に applyTemplateVariables でテーマ変数を置換する。
 * テーマが見つからない/DBエラー時は変数置換をスキップしてデフォルト値を返す。
 *
 * @param themeId - テーマのMongoose ObjectID文字列
 * @param stageId - パイプラインステージID（pipelineStages.ts 参照）
 * @returns 解決済みのモデルとプロンプト（変数置換済み）。theme は、エスケープ済みのテーマの題名と説明
 *          （プロンプトの設定に関わらず、コードでテーマを渡す処理が使う。テーマを読めなければ undefined）
 * @throws 接続先が OpenRouter 以外で段のモデルが未登録なら LlmModelNotConfiguredError
 *         （テーマで上書きしていないとき。OpenRouter のモデル ID を黙って送らないため、既定にはしない）
 */
export async function resolveStageConfig(
  themeId: string,
  stageId: string
): Promise<{
  model: string;
  prompt: string;
  theme?: { title: string; description: string };
}> {
  const stageDefaults = getPipelineStageById(stageId);
  if (!stageDefaults) {
    throw new Error(`[PipelineConfigService] Unknown stageId: ${stageId}`);
  }
  const defaultPrompt = stageDefaults.defaultPrompt;

  // テーマの上書きを読む（DB エラーのときは上書きなしとして扱う）
  let themeModel: string | undefined;
  let prompt = defaultPrompt;
  let themeText: { title: string; description: string } | undefined;

  try {
    const theme = await Theme.findById(themeId);
    if (theme) {
      const stageConfig = theme.pipelineConfig?.get(stageId);

      themeModel = stageConfig?.model;

      // プロンプトの解決: pipelineConfig > customPrompt（chatステージのみ）> デフォルト
      if (stageConfig?.prompt) {
        prompt = stageConfig.prompt;
      } else if (stageId === "chat" && theme.customPrompt) {
        prompt = theme.customPrompt;
      }

      // プロンプトテンプレート変数をテーマの実値で置換する
      const variables = buildTemplateVariables(theme);
      prompt = applyTemplateVariables(prompt, variables);
      themeText = {
        title: variables.theme_title,
        description: variables.theme_description,
      };
    }
  } catch (error) {
    console.error(
      "[PipelineConfigService] resolveStageConfig failed for theme=%s stage=%s:",
      themeId,
      stageId,
      error
    );
    // DBエラー時はデフォルト値にリセットする
    themeModel = undefined;
    prompt = defaultPrompt;
  }

  // テーマで上書きしていなければ、接続先の段のモデル（未登録ならエラー）を使う
  const model =
    themeModel ??
    (await resolveTierModel(stageDefaults.tier, stageDefaults.defaultModel));

  if (!model) {
    throw new Error(
      `[PipelineConfigService] model is empty for stage=${stageId}. Check pipelineConfig or stage defaults.`
    );
  }
  if (!prompt) {
    console.warn(
      `[PipelineConfigService] prompt is empty for stage=${stageId}. LLM will be called without a system prompt.`
    );
  }

  return { model, prompt, ...(themeText && { theme: themeText }) };
}
