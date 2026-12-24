import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelPricing } from '../../../src/lib/llm/pricing';

// extraction-benchmark-real/src/config.ts のルート導出と readSubset を移植。
export const benchRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const repoRoot = path.resolve(benchRoot, '../..');
export const TIERS = ['cc-by', 'cc-by-nc'] as const;
export type Tier = typeof TIERS[number];
export const EVAL_DATA_TYPES = ['dichotomous', 'continuous'] as const;
export const MODELS = [
  { id: 'gemini-3.8-flash', keyEnv: 'GEMINI_API_KEY' },
  { id: 'claude-sonnet-5-5', keyEnv: 'ANTHROPIC_API_KEY' },
  { id: 'claude-haiku-5-5', keyEnv: 'ANTHROPIC_API_KEY' },
  { id: 'gpt-6.2-sol', route: 'codex' },
  // 計画外の小分けの感度解析（評価計画 §15）で足した。BENCH_MODELS で明示したときだけ選ぶ。
  { id: 'gemini-4-hydrogen', keyEnv: 'GEMINI_API_KEY', optIn: true },
  // DGX Spark の本番のローカル LLM。窓口はループバック固定で、出力が約 30 tok/s なので 1 要求の時間切れを 60 分にする。
  // 評価計画 §15 の小分けの探索で足した。BENCH_MODELS で明示したときだけ選ぶ。
  { id: 'qwen4-35b-a3b', keyEnv: 'QWEN4_API_KEY', optIn: true, provider: 'openai_compatible', endpoint: 'http://127.0.0.1:8602/v1/chat/completions', requestTimeoutMs: 3_600_000, omitTemperature: true },
  // 評価計画 §15.7 で足した。窓口は qwen4-35b-a3b と同じで、載っているモデルは片方だけ。
  { id: 'mistral5-nano', keyEnv: 'MISTRAL5_API_KEY', optIn: true, provider: 'openai_compatible', endpoint: 'http://127.0.0.1:8602/v1/chat/completions', requestTimeoutMs: 3_600_000, omitTemperature: true },
] as const;
export const GUARD_PRICING: Readonly<Record<string, ModelPricing>> = {
  'gpt-6.2-sol': { inputPerMillion: 0, outputPerMillion: 0 },
  'gemini-3.8-flash': { inputPerMillion: 1.5, outputPerMillion: 7.5 },
  'claude-sonnet-5-5': { inputPerMillion: 2, outputPerMillion: 10 },
  // 推定入力が実際より少なく境界を下回る可能性があるため、監視は常に高い段で数える。
  // Haiku の差額は小さいので、上限を過少に数えないことを優先する。
  'claude-haiku-5-5': { inputPerMillion: 0.5, outputPerMillion: 2.5 },
  // 2026-12-09 に公式の料金ページ（https://ai.google.dev/gemini-api/docs/pricing）で確認。段は無い。
  'gemini-4-hydrogen': { inputPerMillion: 1.5, outputPerMillion: 7.5 },
  // ローカルで動くので費用は 0。
  'qwen4-35b-a3b': { inputPerMillion: 0, outputPerMillion: 0 },
  'openrouter/qwen4-35b-a3b': { inputPerMillion: 0.04, outputPerMillion: 0.30 },
  'mistral5-nano': { inputPerMillion: 0, outputPerMillion: 0 },
};
// 定価はキャッシュ割引を適用せず、各リクエストの入力トークン数で段を選ぶ。
export const LIST_PRICING: Readonly<Record<string, ModelPricing>> = {
  ...GUARD_PRICING,
  'claude-haiku-5-5': {
    inputPerMillion: 0.1, outputPerMillion: 0.5,
    longContext: { thresholdTokensIn: 100_000, inputPerMillion: 0.5, outputPerMillion: 2.5 },
  },
};
export const REPORT_FALLBACK_PRICING: Readonly<Record<string, ModelPricing>> = {
  'claude-sonnet-5-5': { inputPerMillion: 2, outputPerMillion: 10 },
  // 2026-11-25 公式の料金ページで確認。本番の単価表に無い場合だけ使う。
  'claude-haiku-5-5': {
    inputPerMillion: 0.1, outputPerMillion: 0.5, cachedInputPerMillion: 0.01,
    longContext: { thresholdTokensIn: 100_000, inputPerMillion: 0.5, outputPerMillion: 2.5, cachedInputPerMillion: 0.05 },
  },
  // 2026-12-09 に公式の料金ページで確認。本番の単価表に無いので常にこちらを使う。
  'gemini-4-hydrogen': { inputPerMillion: 1.5, outputPerMillion: 7.5, cachedInputPerMillion: 0.075 },
  // ローカルで動くので費用は 0。
  'qwen4-35b-a3b': { inputPerMillion: 0, outputPerMillion: 0, cachedInputPerMillion: 0 },
  'openrouter/qwen4-35b-a3b': { inputPerMillion: 0.04, outputPerMillion: 0.30 },
  'mistral5-nano': { inputPerMillion: 0, outputPerMillion: 0, cachedInputPerMillion: 0 },
};
export const EXPECTED_SHA256_PREFIX: Record<Tier, Record<string, string>> = {
  'cc-by': { 'task3_numeric.jsonl': 'e28acce8f901', 'final.jsonl': '8fa31935d224' },
  'cc-by-nc': { 'task3_numeric.jsonl': 'eb03d74d5d4b' },
};
export const BOOTSTRAP = { replicates: 2000, seed: 20261122 };
export const RUN_LABEL = process.env.BENCH_RUN_LABEL?.trim() || 'a-v1';
if (!/^[A-Za-z0-9_-]+$/.test(RUN_LABEL)) throw new Error('BENCH_RUN_LABEL は英数字・_・- で指定してください');
export const runsDir = () => path.join(benchRoot, 'outputs', `runs-${RUN_LABEL}`);
export const scoresDir = () => path.join(benchRoot, 'outputs', `scores-${RUN_LABEL}`);
export const textLayerDir = () => path.join(benchRoot, 'outputs', 'textlayer');
export const goldLockPath = () => path.join(benchRoot, 'outputs', 'gold-lock.json');

export function cochraneRoot(): string {
  const root = process.env.COCHRANE_BENCH_ROOT?.trim();
  if (!root || !path.isAbsolute(root)) throw new Error('COCHRANE_BENCH_ROOT に既存ディレクトリの絶対パスを指定してください');
  return root;
}
export function readSubset<T extends string>(envName: string, allowed: readonly T[]): readonly T[] {
  const raw = process.env[envName]?.trim();
  if (!raw) return allowed;
  const requested = raw.split(',').map((value) => value.trim()).filter(Boolean);
  const unknown = requested.filter((value) => !allowed.includes(value as T));
  if (unknown.length) throw new Error(`${envName} に未対応の値があります: ${unknown.join(', ')}`);
  return requested as T[];
}
export const selectedModels = () => MODELS.filter((model) => process.env.BENCH_MODELS?.trim()
  ? readSubset('BENCH_MODELS', MODELS.map((m) => m.id)).includes(model.id) : 'keyEnv' in model && !('optIn' in model));
export type CodexEffort = 'low' | 'medium' | 'high';
export function codexEffort(env: NodeJS.ProcessEnv = process.env): CodexEffort {
  const value = env.BENCH_CODEX_EFFORT;
  if (value !== 'low' && value !== 'medium' && value !== 'high') throw new Error('BENCH_CODEX_EFFORT は low / medium / high の指定が必須です');
  return value;
}
export function codexConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const value = env.BENCH_CODEX_CONCURRENCY === undefined ? 1 : Number(env.BENCH_CODEX_CONCURRENCY);
  if (!Number.isInteger(value) || value < 1 || value > 4) throw new Error('BENCH_CODEX_CONCURRENCY は 1〜4 の整数で指定してください');
  return value;
}
export function apiConcurrency(env: NodeJS.ProcessEnv = process.env, max = 4): number {
  const value = env.BENCH_API_CONCURRENCY === undefined ? 1 : Number(env.BENCH_API_CONCURRENCY);
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`BENCH_API_CONCURRENCY は 1〜${max} の整数で指定してください`);
  return value;
}
export function codexTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const value = env.BENCH_CODEX_TIMEOUT_MS === undefined ? 1_800_000 : Number(env.BENCH_CODEX_TIMEOUT_MS);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('BENCH_CODEX_TIMEOUT_MS は正の整数で指定してください');
  return value;
}
export const selectedTiers = () => readSubset('BENCH_TIERS', TIERS);

export function outcomesPerRequest(env: NodeJS.ProcessEnv = process.env): number | null {
  return requestLimit(env, 'BENCH_OUTCOMES_PER_REQUEST');
}
export function fieldsPerRequest(env: NodeJS.ProcessEnv = process.env): number | null {
  return requestLimit(env, 'BENCH_FIELDS_PER_REQUEST');
}
function requestLimit(env: NodeJS.ProcessEnv, name: string): number | null {
  if (env.BENCH_OUTCOMES_PER_REQUEST?.trim() && env.BENCH_FIELDS_PER_REQUEST?.trim()) {
    throw new Error('BENCH_OUTCOMES_PER_REQUEST と BENCH_FIELDS_PER_REQUEST は併用できません');
  }
  const raw = env[name]?.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} は正の整数で指定してください`);
  return value;
}

export function requestSettings(env: NodeJS.ProcessEnv = process.env) {
  const k = outcomesPerRequest(env), n = fieldsPerRequest(env);
  const split = k !== null || n !== null;
  if (env.BENCH_REASK !== undefined && (env.BENCH_REASK !== '1' || !split)) {
    throw new Error('BENCH_REASK は分割時だけ 1 を指定できます');
  }
  if (env.BENCH_CANDIDATES !== undefined && (env.BENCH_CANDIDATES !== '1' || !split)) {
    throw new Error('BENCH_CANDIDATES は分割時だけ 1 を指定できます');
  }
  return { k, n, split, reask: env.BENCH_REASK === '1', candidates: env.BENCH_CANDIDATES === '1' };
}

export function policyLabel(name: 'BENCH_POLICY_LABEL' | 'BENCH_SCORE_POLICY'): string {
  const label = process.env[name]?.trim();
  if (!label || !/^[A-Za-z0-9_-]+$/.test(label)) throw new Error(`${name} は英数字・_・- で指定してください`);
  return label;
}

export function policyDir(label: string): string {
  return path.join(benchRoot, 'outputs', `policy-${label}`);
}
