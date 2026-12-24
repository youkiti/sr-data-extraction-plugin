import { createProvider } from '../../../src/lib/llm/providerFactory';

export const modelId = 'openrouter/qwen4-35b-a3b';
export const apiModel = 'qwen/qwen4-35b-a3b';
const base = 'https://openrouter.ai/api/v1';
export const providers = {
  venice: { name: 'Venice', tag: 'venice/fp8', quantization: 'fp8', input: 0.04, output: 0.30 },
  'pearl-research': { name: 'Pearl Research', tag: 'pearl-research/fp8', quantization: 'fp8', input: 0.04, output: 0.30 },
} as const;
export type Slug = keyof typeof providers;

export function selectRoute(env: NodeJS.ProcessEnv): Slug {
  if (env.BENCH_MODELS !== modelId) throw new Error(`BENCH_MODELS は ${modelId} のみ指定してください`);
  const slug = env.BENCH_PROVIDER_SLUG ?? 'venice';
  if (slug !== 'venice' && slug !== 'pearl-research') throw new Error('未対応の提供元です');
  return slug;
}

interface Endpoint {
  tag: string; quantization: string;
  pricing: { prompt: string; completion: string; discount?: number };
}
export async function checkEndpoint(slug: Slug, fetchImpl: typeof fetch = fetch) {
  const res = await fetchImpl(`${base}/models/${apiModel}/endpoints`, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw Object.assign(new Error('提供元の確認に失敗しました'), { status: res.status });
  const json = await res.json() as { data?: { endpoints?: Endpoint[] } };
  const pin = providers[slug];
  const entry = json.data?.endpoints?.find(e => e.tag === pin.tag);
  if (!entry || entry.quantization !== pin.quantization) throw new Error('提供元または量子化が一致しません');
  const price = entry.pricing;
  const discount = price?.discount ?? 0;
  const valid = (value: string, max: number) => value != null && String(value).trim() !== '' &&
    Number(value) >= 0 && Number(value) / (1 - discount) * 1e6 <= max + 1e-9;
  if (!price || !(discount >= 0 && discount < 1) || !valid(price.prompt, pin.input) || !valid(price.completion, pin.output))
    throw new Error('割引前の単価を確認できないか、上限を超えています');
}

export interface RouteInfo {
  provider?: string; model?: string; id?: string; costUsd?: number | null; retryAfterMs?: number | null;
  tokensReasoning?: number; usage?: { tokensIn: number; tokensOut: number };
}
export function assertRoute(slug: Slug, info: RouteInfo) {
  const clean = (s: string) => s.toLowerCase().replace(/\s/g, '');
  if (![slug, providers[slug].name].map(clean).includes(clean(info.provider ?? '')) || !info.model?.startsWith(apiModel))
    throw new Error('応答の提供元またはモデルが指定と異なります');
}

export function routeFetch(slug: Slug, report: (info: RouteInfo) => void, fetchImpl: typeof fetch = fetch): typeof fetch {
  return async (url, init) => {
    const timeout = AbortSignal.timeout(600_000);
    const signal = init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout;
    const body = JSON.stringify({ ...JSON.parse(String(init?.body)), provider: {
      only: [providers[slug].tag], allow_fallbacks: false, data_collection: 'deny', quantizations: [providers[slug].quantization], require_parameters: true,
    }, usage: { include: true } });
    const res = await fetchImpl(url, { ...init, body, signal });
    const raw = await res.text();
    const after = res.headers.get('retry-after');
    const delay = after === null ? NaN : /^\d+(\.\d+)?$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
    let data;
    try { data = JSON.parse(raw); } catch { data = null; }
    const usage = data?.usage;
    const reasoning = usage?.['completion_tokens_' + 'details']?.reasoning_tokens;
    const str = (value: unknown) => typeof value === 'string' ? value : undefined;
    report({ provider: str(data?.provider), model: str(data?.model), id: str(data?.id),
      costUsd: Number.isFinite(usage?.cost) ? usage.cost : null, retryAfterMs: Number.isFinite(delay) ? Math.max(0, delay) : null,
      tokensReasoning: Number.isFinite(reasoning) ? reasoning : undefined,
      usage: Number.isFinite(usage?.prompt_tokens) && Number.isFinite(usage?.completion_tokens)
        ? { tokensIn: usage.prompt_tokens, tokensOut: usage.completion_tokens } : undefined });
    const choice = data?.choices?.[0];
    const error = data?.error ?? choice?.error;
    let status = res.status;
    if (res.ok && (error || choice?.finish_reason === 'error')) {
      const code = Number(error?.code);
      status = Number.isInteger(code) && code >= 400 && code <= 599 ? code : 502;
    }
    return new Response(raw || null, { status, headers: res.headers });
  };
}

export function routeProvider(slug: Slug, apiKey: string, report: (info: RouteInfo) => void, impl: typeof fetch = fetch) {
  const send = routeFetch(slug, report, impl);
  // 互換プロバイダによる構造化出力の内部再送は、予約のない別の通信になるため止める。
  let status: number | undefined;
  return createProvider({ provider: 'openai_compatible', endpoint: base + '/chat/completions', apiKey, model: apiModel,
    fetch: async (url, init) => {
      if (status !== undefined) throw Object.assign(new Error('構造化出力が拒否されました'), { status });
      const response = await send(url, init);
      status = response.status;
      return response;
    } });
}
