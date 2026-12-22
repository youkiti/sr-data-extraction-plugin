const endpoint = 'https://openrouter.ai/api/v1/chat/completions';
const provider = {
  only: ['coreweave', 'modal', 'morph', 'primeintellect'],
  quantizations: ['fp8', 'bf16'],
  zdr: true, data_collection: 'deny', require_parameters: true, sort: 'throughput',
};

export function withRouting(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
    if (url !== endpoint) return fetchImpl(input, init);
    if (typeof init?.body !== 'string') throw new Error('OpenRouter の本文が文字列ではありません');
    let body;
    try {
      body = JSON.parse(init.body);
    } catch {
      throw new Error('OpenRouter の本文を解析できません');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('OpenRouter の本文が不正です');
    return fetchImpl(input, { ...init, body: JSON.stringify({ ...body, provider }) });
  };
}

export function servedProvider(raw: unknown): string | null {
  return raw && typeof raw === 'object' && 'provider' in raw && typeof raw.provider === 'string'
    ? raw.provider : null;
}
