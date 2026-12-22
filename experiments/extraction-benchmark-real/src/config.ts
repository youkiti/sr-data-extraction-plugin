// 定数の一元管理（既存 extraction-benchmark/config.ts に対応。不眠 dataset1 単体）。
import path from 'node:path';
import { loadLocalConfig } from './localConfig';
import { fileURLToPath } from 'node:url';
import type { ModelPricing } from '../../../src/lib/llm/pricing';

/** extraction-benchmark-real/ の絶対パス（src/config.ts の 2 つ上） */
export const benchRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
/** リポジトリルート（本番 src/ の相対 import 解決に使う。既存ベンチと同一深さ） */
export const repoRoot = path.resolve(benchRoot, '../..');

/** 対象論文の順序とファイル名は非公開のローカル設定で管理する。 */
export const TARGETS: ReadonlyArray<{ pdfId: string; file: string }> = loadLocalConfig().targets;

/** 比較対象モデル（実行は API 課金・要承認)。モデル ID は固定文字列（-latest 等のエイリアスは使わない）。 */
export const MODELS = [
  { id: 'gemini-3.5-flash', keyEnv: 'GEMINI_API_KEY' },
  { id: 'gemini-3.1-flash-lite', keyEnv: 'GEMINI_API_KEY' },
  { id: 'gemini-3.8-flash', keyEnv: 'GEMINI_API_KEY' },
  { id: 'gemini-3.5-flash-lite', keyEnv: 'GEMINI_API_KEY' },
  { id: 'claude-sonnet-5-5', keyEnv: 'ANTHROPIC_API_KEY' },
  { id: 'claude-haiku-5-5', keyEnv: 'ANTHROPIC_API_KEY' },
  { id: 'qwen/qwen4-35b-a3b', keyEnv: 'OPENROUTER_API_KEY' },
] as const;

/**
 * ベンチ側の補助単価表。本番 src/lib/llm/pricing.ts の MODEL_PRICING に無いモデルだけ使う
 * （costGuard.billedCostUsd が「本番の単価表にキーがあるか」で判定し、無ければこちらを見る）。
 * gemini-3.8-flash: 2026-09-21 に ai.google.dev/gemini-api/docs/pricing で確認。2026-12-31 までは
 * 入力 $0.75 / 出力 $3.75、2027-01-01 から $1.50 / $7.50。上限の見張りを過小にしないため高いほうで数える。
 * 本番の単価表に入ったらこの行は使われなくなる。
 */
export const FALLBACK_PRICING: Readonly<Record<string, ModelPricing>> = {
  // 2026-12-22 OpenRouter 公開 API で確認した対象提供元の最高額。実費は usage.cost を使い、報告がないときだけ見積もる。
  'qwen/qwen4-35b-a3b': { inputPerMillion: 0.12, outputPerMillion: 0.72 },
  'gemini-3.8-flash': { inputPerMillion: 1.5, outputPerMillion: 7.5 },
  // 評価計画書 docs/evaluation-plan.md §3.2。2026-11-23 に Anthropic の公式の料金ページで確認
  'claude-sonnet-5-5': { inputPerMillion: 2, outputPerMillion: 10 },
  // 2026-11-25 公式の料金ページで確認。本番の単価表にもあるので通常は使われない。
  'claude-haiku-5-5': {
    inputPerMillion: 0.1, outputPerMillion: 0.5, cachedInputPerMillion: 0.01,
    longContext: { thresholdTokensIn: 100_000, inputPerMillion: 0.5, outputPerMillion: 2.5, cachedInputPerMillion: 0.05 },
  },
};

/** issue #176 の比較軸として導入。過去の run 記録（v4〜v6）と metrics.test.ts が両方の値を使うため型は残す。 */
export const INPUT_MODES = ['text_only', 'text_with_page_images'] as const;
export type BenchmarkInputMode = (typeof INPUT_MODES)[number];

function readSubset<T extends string>(
  envName: string,
  allowed: readonly T[],
): readonly T[] {
  const raw = process.env[envName]?.trim();
  if (raw === undefined || raw === '') return allowed;
  const requested = raw.split(',').map((value) => value.trim()).filter(Boolean);
  const unknown = requested.filter((value) => !allowed.includes(value as T));
  if (unknown.length > 0) {
    throw new Error(`${envName} に未対応の値があります: ${unknown.join(', ')}`);
  }
  return requested as T[];
}

/** BENCH_TARGETS にローカル設定の pdfId をカンマ区切りで指定して対象を限定する。 */
export function selectedTargets(): typeof TARGETS {
  const ids = readSubset('BENCH_TARGETS', TARGETS.map((target) => target.pdfId));
  return TARGETS.filter((target) => ids.includes(target.pdfId));
}

/** BENCH_MODELS=gemini-3.5-flash,gemini-3.1-flash-lite で比較対象モデルを限定する。 */
export function selectedModels(): typeof MODELS[number][] {
  // 本文を意図なく Anthropic へ送らず、キー未設定で Gemini の課金後に止まることも避けるため、既定は Gemini のみ。
  const defaultIds = ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'] as const;
  if (!process.env.BENCH_MODELS?.trim()) {
    return MODELS.filter((model) => defaultIds.some((id) => id === model.id));
  }
  const ids = readSubset('BENCH_MODELS', MODELS.map((model) => model.id));
  return MODELS.filter((model) => ids.includes(model.id));
}

/** 異なるプロンプト版数の結果が既定の出力先で混ざらないよう、Anthropic と OpenRouter ではラベルを明示する。 */
export function assertRunLabelAvailable(modelIds: readonly string[], rawRunLabel: string | undefined): void {
  const label = rawRunLabel?.trim();
  if (label && label !== 'v9-20260921') return;
  if (modelIds.some((id) => id.includes('/'))) {
    throw new Error('OpenRouter のモデルを含む実行では BENCH_RUN_LABEL を明示してください');
  }
  if (modelIds.some((id) => id.startsWith('claude-'))) {
    throw new Error('Anthropic のモデルを含む実行では、前回の run と分けるため BENCH_RUN_LABEL を明示してください（例: v17-20261125）');
  }
}

/**
 * 反復回数。2026-09-21 ユーザー判断で各モデル 1 反復。反復間ばらつきを見るなら 3 に上げる。
 * 費用は Gemini の usageMetadata の candidates + thoughts、Anthropic の usage.output_tokens（思考込み）で数える。
 * 上限は BENCH_COST_LIMIT_USD。
 * 本番 tokensOut は途中から思考込みになったため計算に使わず、古い記録は採点時に数え直す。
 */
export const REPEATS = 1;

/** 実行ラベル。run/score の出力先ディレクトリ名に使う（過去の run と混ざらないよう版数を刻む）。
 * 評価 B の本走の例: v17-20261125（プロンプト版数 17・実行日）。
 */
export const RUN_LABEL = process.env.BENCH_RUN_LABEL?.trim() || 'v9-20260921';
if (!/^[A-Za-z0-9_-]+$/.test(RUN_LABEL)) throw new Error('BENCH_RUN_LABEL は英数字・_・- で指定してください');

/** run JSON の出力先（{runId}.json とコストレジャ _cost-ledger.jsonl を置く）。 */
export function runsDir(): string {
  return path.join(benchRoot, 'outputs', `runs-${RUN_LABEL}`);
}

/** 採点結果の出力先。BENCH_SCORES_DIR（絶対パス）があればそちらを優先する。 */
export function scoresDir(): string {
  const override = process.env.BENCH_SCORES_DIR?.trim();
  if (override !== undefined && override !== '') return override;
  return path.join(benchRoot, 'outputs', `scores-${RUN_LABEL}`);
}

// Qwen4 は思考ありのため温度を提供元に任せる。
export function runSettings(modelId: string) {
  return modelId === 'qwen/qwen4-35b-a3b'
    ? { maxOutputTokens: 65536 } : { temperature: 0, maxOutputTokens: 32768 };
}
