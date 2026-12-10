import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type RequestListener } from 'node:http';
import test from 'node:test';
import { createProvider } from '../../../src/lib/llm/providerFactory';
import type { ChatOptions } from '../../../src/lib/llm/LLMProvider';
import { MODELS, selectedModels } from './config';
import { guardCostUsd, listCostUsd, reportCostUsd, safeError } from './cost';
import { loopbackFetch } from './loopbackFetch';
import { classifyFailure, errorInfo, failureClass } from './retry';
import { providerConfigFor, sentChatOptions, sharedTaker, timeoutFetch, timeoutFetchFor, workerKeys } from './runner';

const qwen4 = MODELS.find((model) => model.id === 'qwen4-35b-a3b')!;
const gemini = MODELS.find((model) => model.id === 'gemini-3.8-flash')!;
const chatOptions: ChatOptions = { temperature: 0, responseSchema: { type: 'array', items: { type: 'object' } } };

async function withServer(handler: RequestListener, run: (endpoint: string) => Promise<void>): Promise<void> {
  const server = createServer(handler);
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    await run(`http://127.0.0.1:${address.port}/`);
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test('Qwen は明示選択のみで既定の 3 モデルを変えない', () => {
  const previous = process.env.BENCH_MODELS;
  try {
    delete process.env.BENCH_MODELS;
    assert.deepEqual(selectedModels().map((model) => model.id), ['gemini-3.8-flash', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    process.env.BENCH_MODELS = 'qwen4-35b-a3b';
    assert.deepEqual(selectedModels(), [qwen4]);
    process.env.BENCH_MODELS = 'gemini-3.8-flash,qwen4-35b-a3b';
    assert.deepEqual(selectedModels(), [gemini, qwen4]);
  } finally {
    if (previous === undefined) delete process.env.BENCH_MODELS; else process.env.BENCH_MODELS = previous;
  }
});

test('Qwen の接続先はループバック固定で reasoning effort を設定しない', () => {
  const config = providerConfigFor(qwen4, { QWEN4_API_KEY: 'test-key' });
  assert.equal(config.provider, 'openai_compatible');
  assert.equal(config.endpoint, 'http://127.0.0.1:8602/v1/chat/completions');
  assert.equal(new URL(config.endpoint!).hostname, '127.0.0.1');
  assert.equal(config.model, 'qwen4-35b-a3b'); assert.equal(config.apiKey, 'test-key');
  assert.equal('reasoningEffort' in config, false);
  const existing = providerConfigFor(gemini, { GEMINI_API_KEY: 'test-key' });
  assert.deepEqual(Object.keys(existing), ['apiKey', 'model', 'fetch']);
  assert.deepEqual(existing, { apiKey: 'test-key', model: 'gemini-3.8-flash', fetch: timeoutFetch });
  assert.equal(existing.fetch, timeoutFetch);
});

test('Qwen の要求は Bearer 認証とスキーマを送り temperature・reasoning_effort・max_tokens を送らない', async () => {
  const requests: { input: Parameters<typeof fetch>[0]; init: RequestInit | undefined }[] = [];
  const config = providerConfigFor(qwen4, { QWEN4_API_KEY: 'test-key' });
  config.fetch = async (input, init) => {
    requests.push({ input, init });
    return new Response(JSON.stringify({ model: qwen4.id, choices: [{ message: { content: '[]' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 2 } }), { status: 200 });
  };
  const response = await createProvider(config).chat([{ role: 'user', content: 'Synthetic article.' }], sentChatOptions(qwen4, chatOptions));
  assert.equal(requests.length, 1);
  const request = requests[0]!;
  assert.equal(request.input, 'http://127.0.0.1:8602/v1/chat/completions');
  assert.equal(new Headers(request.init?.headers).get('Authorization'), 'Bearer test-key');
  const body = JSON.parse(request.init?.body as string) as Record<string, unknown>;
  assert.equal(body.model, 'qwen4-35b-a3b');
  for (const key of ['temperature', 'reasoning_effort', 'max_tokens']) assert.equal(key in body, false);
  assert.deepEqual(body.response_format, { type: 'json_schema', json_schema: { name: 'response', strict: true, schema: chatOptions.responseSchema } });
  assert.equal(response.text, '[]'); assert.equal(response.tokensIn, 10); assert.equal(response.tokensOut, 2);
  assert.equal(response.cachedTokensIn, 0);
});

test('Qwen の fetch は 60 分の時間切れでローカルサーバーの応答を読む', async () => {
  const previousTimeout = AbortSignal.timeout;
  const times: number[] = [];
  try {
    AbortSignal.timeout = (ms) => { times.push(ms); return previousTimeout(ms); };
    assert.equal(qwen4.requestTimeoutMs, 3_600_000);
    await withServer((_req, res) => res.end('{}'), async (endpoint) => {
      const response = await providerConfigFor(qwen4, { QWEN4_API_KEY: 'test-key' }).fetch!(endpoint);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {});
    });
    assert.deepEqual(times, [3_600_000]);
  } finally {
    AbortSignal.timeout = previousTimeout;
  }
});

test('既存モデルは 10 分で、指定時間に signal が中断する', async () => {
  const previousFetch = globalThis.fetch;
  const previousTimeout = AbortSignal.timeout;
  const times: number[] = [];
  let guard: ReturnType<typeof setTimeout> | undefined;
  try {
    AbortSignal.timeout = (ms) => { times.push(ms); return previousTimeout(ms); };
    globalThis.fetch = async () => new Response('{}');
    await providerConfigFor(gemini, { GEMINI_API_KEY: 'test-key' }).fetch!('http://127.0.0.1/');
    let signal: AbortSignal | null | undefined;
    globalThis.fetch = (_input, init) => new Promise<Response>((_resolve, reject) => {
      signal = init?.signal;
      assert.ok(signal);
      signal.addEventListener('abort', () => reject(signal!.reason), { once: true });
      // AbortSignal.timeout のタイマーはイベントループを維持しないため、失敗時の上限も兼ねて待機を保つ。
      guard = setTimeout(() => reject(new Error('signal が中断しませんでした')), 1000);
    });
    await assert.rejects(timeoutFetchFor(20)('http://127.0.0.1/'), { name: 'TimeoutError' });
    assert.equal(signal?.aborted, true);
    assert.deepEqual(times, [600_000, 20]);
  } finally {
    clearTimeout(guard);
    globalThis.fetch = previousFetch; AbortSignal.timeout = previousTimeout;
  }
});

test('loopbackFetch は POST の本文と認証を送り、遅いヘッダーと JSON 応答を読む', async () => {
  const body = JSON.stringify({ text: '合成の論文本文' });
  let receivedBody = '', method: string | undefined, authorization: string | undefined;
  let contentType: string | undefined, contentLength: string | undefined;
  let delay: ReturnType<typeof setTimeout> | undefined;
  try {
    await withServer((req, res) => {
      method = req.method; authorization = req.headers.authorization;
      contentType = req.headers['content-type']; contentLength = req.headers['content-length'];
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedBody = Buffer.concat(chunks).toString('utf8');
        // ヘッダー到着が遅い応答を再現するため、指定の 300 ミリ秒後に返す。
        delay = setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); }, 300);
      });
    }, async (endpoint) => {
      const response = await loopbackFetch(5000)(new URL(endpoint), { method: 'POST', body,
        headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' } });
      assert.ok(response instanceof Response);
      assert.equal(response.status, 200); assert.equal(response.statusText, 'OK');
      assert.equal(response.headers.get('content-type'), 'application/json');
      assert.deepEqual(await response.json(), { ok: true });
      assert.equal(method, 'POST'); assert.equal(receivedBody, body);
      assert.equal(authorization, 'Bearer test-key'); assert.equal(contentType, 'application/json');
      assert.equal(contentLength, String(Buffer.byteLength(body)));
    });
  } finally { clearTimeout(delay); }
});

test('loopbackFetch は環境変数のプロキシを使わず target に直接接続する', async () => {
  let proxyRequests = 0;
  await withServer((_req, res) => { proxyRequests++; res.end('プロキシの応答'); }, async (proxyURL) => {
    await withServer((_req, res) => res.end('target の応答'), async (endpoint) => {
      const moduleURL = new URL('./loopbackFetch.ts', import.meta.url).href;
      const code = `import { loopbackFetch } from ${JSON.stringify(moduleURL)}; process.stdout.write(await (await loopbackFetch(5000)(${JSON.stringify(endpoint)})).text());`;
      const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], {
        cwd: new URL('../', import.meta.url), timeout: 10_000,
        env: { ...process.env, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxyURL, http_proxy: proxyURL, NO_PROXY: '', no_proxy: '' },
      });
      let stdout = '', stderr = '';
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => { stdout += chunk; });
      child.stderr.on('data', (chunk: string) => { stderr += chunk; });
      const exitCode = await new Promise<number | null>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', resolve);
      });
      assert.equal(exitCode, 0, stderr);
      assert.equal(stdout, 'target の応答');
      assert.equal(proxyRequests, 0);
    });
  });
});

test('loopbackFetch はヘッダーが返らなければ TimeoutError で中断する', async () => {
  await withServer(() => {}, async (endpoint) => {
    await assert.rejects(loopbackFetch(50)(endpoint), { name: 'TimeoutError' });
  });
});

test('loopbackFetch は応答本文の受信中も TimeoutError で中断する', async () => {
  await withServer((_req, res) => { res.writeHead(200); res.write('途中'); }, async (endpoint) => {
    await assert.rejects(loopbackFetch(50)(endpoint), { name: 'TimeoutError' });
  });
});

test('loopbackFetch はヘッダー待ちの時間切れを timeout かつ再試行可能に分類する', async () => {
  await withServer(() => {}, async (endpoint) => {
    await assert.rejects(loopbackFetch(50)(endpoint), (error: unknown) => {
      const info = errorInfo(error);
      assert.equal(info.failureKind, 'timeout'); assert.equal(failureClass(info), 'timeout');
      assert.equal(classifyFailure(info), 'retryable');
      return true;
    });
  });
});

test('loopbackFetch は本文受信中の時間切れを timeout かつ再試行可能に分類する', async () => {
  await withServer((_req, res) => { res.writeHead(200); res.write('途中'); }, async (endpoint) => {
    await assert.rejects(loopbackFetch(50)(endpoint), (error: unknown) => {
      const info = errorInfo(error);
      assert.equal(info.failureKind, 'timeout'); assert.equal(failureClass(info), 'timeout');
      assert.equal(classifyFailure(info), 'retryable');
      return true;
    });
  });
});

test('loopbackFetch は呼び出し側の中断に failureKind を付けない', async () => {
  const controller = new AbortController();
  const reason = new Error('呼び出し側で中断');
  await withServer(() => controller.abort(reason), async (endpoint) => {
    await assert.rejects(loopbackFetch(5000)(endpoint, { signal: controller.signal }), (error: unknown) => {
      assert.equal(error, reason); assert.equal(errorInfo(error).failureKind, null);
      return true;
    });
  });
});

test('loopbackFetch は 307 を返し、別のサーバーへのリダイレクトを追わない', async () => {
  let redirectedRequests = 0;
  await withServer((_req, res) => { redirectedRequests++; res.end('転送先'); }, async (destination) => {
    await withServer((_req, res) => { res.writeHead(307, { Location: destination }); res.end(); }, async (endpoint) => {
      const response = await loopbackFetch(5000)(endpoint, { method: 'POST', body: '合成の論文本文' });
      assert.equal(response.status, 307);
      assert.equal(response.headers.get('location'), destination);
      assert.equal(redirectedRequests, 0);
    });
  });
});

test('Qwen の接続設定の fetch は組み込みの fetch ではなく、リダイレクトを追わない', async () => {
  let redirectedRequests = 0;
  await withServer((_req, res) => { redirectedRequests++; res.end('転送先'); }, async (destination) => {
    await withServer((_req, res) => { res.writeHead(307, { Location: destination }); res.end(); }, async (endpoint) => {
      const response = await providerConfigFor(qwen4, { QWEN4_API_KEY: 'test-key' }).fetch!(endpoint, { method: 'POST', body: '合成の論文本文' });
      assert.equal(response.status, 307);
      assert.equal(redirectedRequests, 0);
    });
  });
});

test('loopbackFetch は非ループバックと HTTPS を URL 全体を含めず拒む', async () => {
  for (const input of ['http://example.com/', 'https://127.0.0.1/']) {
    await assert.rejects(loopbackFetch(5000)(input), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, new URL(input).hostname);
      assert.equal(error.message.includes(input), false);
      return true;
    });
  }
});

test('loopbackFetch は Request と文字列以外の本文を通信前に拒む', async () => {
  let requests = 0;
  await withServer((_req, res) => { requests++; res.end(); }, async (endpoint) => {
    await assert.rejects(loopbackFetch(5000)(new Request(endpoint)), TypeError);
    await assert.rejects(loopbackFetch(5000)(endpoint, { body: new URLSearchParams({ text: '合成' }) }), TypeError);
    await assert.rejects(loopbackFetch(5000)(endpoint, { body: null }), TypeError);
    assert.equal(requests, 0);
  });
});

test('loopbackFetch は呼び出し側の中断理由を返す', async () => {
  const controller = new AbortController();
  const reason = new Error('呼び出し側で中断');
  await withServer(() => controller.abort(reason), async (endpoint) => {
    await assert.rejects(loopbackFetch(5000)(endpoint, { signal: controller.signal }), (error: unknown) => error === reason);
  });
});

test('loopbackFetch は中断済みの signal なら通信しない', async () => {
  let requests = 0;
  const controller = new AbortController();
  controller.abort(new Error('送信前に中断'));
  await withServer((_req, res) => { requests++; res.end(); }, async (endpoint) => {
    await assert.rejects(loopbackFetch(5000)(endpoint, { signal: controller.signal }), (error: unknown) => error === controller.signal.reason);
    assert.equal(requests, 0);
  });
});

test('loopbackFetch は 204 と 304 を本文なしの Response として返す', async () => {
  for (const status of [204, 304]) {
    await withServer((_req, res) => { res.writeHead(status); res.end(); }, async (endpoint) => {
      const response = await loopbackFetch(5000)(endpoint);
      assert.equal(response.status, status); assert.equal(response.body, null);
    });
  }
});

test('Qwen の provider.chat は loopbackFetch 経由の成功応答を読む', async () => {
  let authorization: string | undefined, requestPath: string | undefined;
  await withServer((req, res) => {
    authorization = req.headers.authorization; requestPath = req.url;
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ model: qwen4.id, choices: [{ message: { content: '[]' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 2 } }));
  }, async (endpoint) => {
    const config = providerConfigFor(qwen4, { QWEN4_API_KEY: 'test-key' });
    config.endpoint = `${endpoint}v1/chat/completions`;
    const response = await createProvider(config).chat([{ role: 'user', content: 'Synthetic article.' }], sentChatOptions(qwen4, chatOptions));
    assert.equal(response.text, '[]'); assert.equal(response.tokensIn, 10); assert.equal(response.tokensOut, 2);
    assert.equal(authorization, 'Bearer test-key'); assert.equal(requestPath, '/v1/chat/completions');
  });
});

test('Qwen は監視・定価・報告費用がすべて 0', () => {
  assert.equal(guardCostUsd(qwen4.id, 1_000_000, 1_000_000), 0);
  assert.equal(listCostUsd(qwen4.id, 1_000_000, 1_000_000), 0);
  assert.equal(reportCostUsd(qwen4.id, 1_000_000, 1_000_000, 500_000, Date.now()), 0);
});

test('Qwen の worker は codex の同時数にかかわらず鍵ごとに 1 本', () => {
  const models = MODELS.filter((model) => [qwen4.id, gemini.id, 'claude-sonnet-5-5', 'claude-haiku-5-5'].includes(model.id));
  const keys = workerKeys(models, 1);
  assert.equal(keys.filter((key) => key === 'QWEN4_API_KEY').length, 1);
  assert.deepEqual(keys, ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'QWEN4_API_KEY']);
  assert.deepEqual(workerKeys([qwen4], 4), ['QWEN4_API_KEY']);
});

test('API worker は鍵の初出順に指定数ずつ並び、codex は独立した並列数で続く', () => {
  const sonnet = MODELS.find((model) => model.id === 'claude-sonnet-5-5')!;
  const haiku = MODELS.find((model) => model.id === 'claude-haiku-5-5')!;
  const codex = MODELS.find((model) => model.id === 'gpt-6.2-sol')!;
  const models = [qwen4, sonnet, gemini, haiku];
  assert.deepEqual(workerKeys(models, 1), workerKeys(models, 1, 1));
  assert.deepEqual(workerKeys(models, 1, 2), ['QWEN4_API_KEY', 'QWEN4_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GEMINI_API_KEY']);
  assert.deepEqual(workerKeys([gemini, codex, sonnet, haiku], 3, 2),
    ['GEMINI_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_API_KEY', 'codex', 'codex', 'codex']);
});

test('共有配列の二つの consumer は await を挟んでも重複せず元の順に取り出す', async () => {
  const original = [1, 2, 3, 4, 5, 6];
  const items = [...original], taken: number[] = [];
  const take = sharedTaker(items);
  const first = take(), second = take();
  const consume = async (queue: Generator<number>) => {
    const result: number[] = [];
    for (const item of queue) { taken.push(item); result.push(item); await Promise.resolve(); }
    return result;
  };
  const [a, b] = await Promise.all([consume(first), consume(second)]);
  assert.deepEqual(a, [1, 3, 5]); assert.deepEqual(b, [2, 4, 6]);
  assert.equal(a.some((item) => b.includes(item)), false);
  assert.deepEqual(new Set([...a, ...b]), new Set(original));
  assert.deepEqual(taken, original); assert.deepEqual(items, []);
});

test('片方の consumer が途中で return しても残る consumer は共有配列を最後まで取り出す', async () => {
  const items = [1, 2, 3, 4, 5], taken: number[] = [];
  const take = sharedTaker(items);
  const first = take(), second = take();
  const stopEarly = async () => {
    for (const item of first) { taken.push(item); await Promise.resolve(); return; }
  };
  const consumeRest = async () => {
    const result: number[] = [];
    for (const item of second) { taken.push(item); result.push(item); await Promise.resolve(); }
    return result;
  };
  const [, rest] = await Promise.all([stopEarly(), consumeRest()]);
  assert.deepEqual(rest, [2, 3, 4, 5]);
  assert.deepEqual(taken, [1, 2, 3, 4, 5]); assert.deepEqual(items, []);
});

test('送信設定は Qwen の temperature だけ除き、既存モデルでは同じ参照を返す', () => {
  const sent = sentChatOptions(qwen4, chatOptions);
  assert.notEqual(sent, chatOptions); assert.equal('temperature' in sent, false);
  assert.deepEqual(sent, { responseSchema: chatOptions.responseSchema });
  assert.equal(sent.responseSchema, chatOptions.responseSchema);
  assert.equal(chatOptions.temperature, 0);
  assert.equal(sentChatOptions(gemini, chatOptions), chatOptions);
});

test('QWEN4_API_KEY は既定の秘密の選択に含まれ、例外の値を伏せる', () => {
  assert.equal(safeError(new Error('x secret-value y'), ['secret-value']).includes('secret-value'), false);
  assert.match(qwen4.keyEnv, /API_KEY|TOKEN|SECRET/);
  const previous = process.env.QWEN4_API_KEY;
  try {
    process.env.QWEN4_API_KEY = 'secret-value';
    assert.equal(safeError(new Error('x secret-value y')).includes('secret-value'), false);
  } finally {
    if (previous === undefined) delete process.env.QWEN4_API_KEY; else process.env.QWEN4_API_KEY = previous;
  }
});
