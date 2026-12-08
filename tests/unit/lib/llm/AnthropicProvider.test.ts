// AnthropicProvider（固定認証ヘッダー / system 分離 / 構造化出力方言変換）の単体テスト（issue #127 PR1）
import { AnthropicProvider, toAnthropicSchema } from '../../../../src/lib/llm/AnthropicProvider';
import { LlmProviderError } from '../../../../src/lib/llm/LLMProvider';
import {
  EXTRACT_DATA_RESPONSE_SCHEMA,
  extractDataResponseSchema,
} from '../../../../src/features/extraction/skills/extractData';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

function errorResponse(status: number, body = 'err', retryAfter: string | null = null): Response {
  return {
    ok: false,
    status,
    json: async () => ({}),
    text: async () => body,
    headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? retryAfter : null) },
  } as unknown as Response;
}

describe('AnthropicProvider.chat', () => {
  test.each([undefined, null, 42, 'claude-version'])('最終本文と応答モデル版を記録する: %j', async (model) => {
    const fetch = jest.fn().mockResolvedValue(jsonResponse({
      model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn',
    }));
    const result = await new AnthropicProvider({ apiKey: 'k', model: 'test-model', fetch }).chat([], {
      temperature: 0.3, maxOutputTokens: 123, responseSchema: { type: 'object' },
    });
    const body = JSON.parse(fetch.mock.calls[0]![1].body);
    expect(body.temperature).toBeUndefined();
    expect(result.sentSettings).toEqual({
      temperature: body.temperature ?? null, reasoningEffort: body.output_config?.effort ?? null,
      maxOutputTokens: body.max_tokens ?? null, structuredOutput: 'output_format', adjustments: [],
    });
    expect(result.responseModel).toBe(typeof model === 'string' ? model : null);
  });

  test('HTTP 失敗にも最終本文の設定を残す', async () => {
    const fetch = jest.fn().mockResolvedValue(errorResponse(500));
    const error = await new AnthropicProvider({ apiKey: 'k', model: 'test-model', fetch }).chat([]).catch((err: unknown) => err);
    const body = JSON.parse(fetch.mock.calls[0]![1].body);
    expect(error).toBeInstanceOf(LlmProviderError);
    expect((error as LlmProviderError).sentSettings).toEqual({
      temperature: null, reasoningEffort: body.output_config?.effort ?? null,
      maxOutputTokens: body.max_tokens, structuredOutput: 'none', adjustments: [],
    });
  });

  test('user メッセージを messages に渡し、テキストを返す（固定ヘッダー4種・max_tokens既定・effort既定）', async () => {
    const fetch = jest.fn().mockResolvedValue(
      jsonResponse({
        content: [{ type: 'text', text: 'Hello!' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 10, output_tokens: 20 },
      }),
    );
    const provider = new AnthropicProvider({ apiKey: 'sk-ant-xxx', model: 'claude-opus-5', fetch });
    const result = await provider.chat([{ role: 'user', content: 'hi' }]);
    // usage が返っているので cachedTokensIn は 0（= 計測できてヒット 0 件）。null は usage ごと無い場合
    expect(result).toEqual({ text: 'Hello!', tokensIn: 10, tokensOut: 20, cachedTokensIn: 0, raw: expect.any(Object), responseModel: null, sentSettings: expect.any(Object) });
    expect(provider.providerId).toBe('anthropic');
    expect(provider.model).toBe('claude-opus-5');
    expect(provider.supportsImageInput).toBe(true);

    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'x-api-key': 'sk-ant-xxx',
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
      // Chrome が拡張ページからの POST に付ける Origin ヘッダのため必須。無いと 401
      // （実 API で確認済み。AnthropicProvider.ts の BROWSER_ACCESS_HEADER のコメント参照）
      'anthropic-dangerous-direct-browser-access': 'true',
    });
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      model: 'claude-opus-5',
      // DEFAULT_MAX_TOKENS（16000・本文予算）+ THINKING_HEADROOM_TOKENS（4000）
      max_tokens: 20000,
      messages: [{ role: 'user', content: 'hi' }],
      output_config: { effort: 'low' },
    });
    expect(body.system).toBeUndefined();
    expect(body.thinking).toBeUndefined();
  });

  // 回帰テスト: このヘッダを落とすと実機（拡張ページからの POST に Chrome が Origin を付ける）で
  // 全リクエストが 401 になる。Node 上の実 API 疎通では Origin が付かないため露見せず、
  // モックでも 401 を再現できないため、ヘッダの存在自体を独立したテストで固定する（issue #127）
  test('ブラウザ直接呼び出しの opt-in ヘッダを常に送る（構造化出力や画像入力の有無に依らない）', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(
        jsonResponse({ content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn', usage: {} }),
      );
    const provider = new AnthropicProvider({
      apiKey: 'sk-ant-xxx',
      model: 'claude-haiku-4-5',
      fetch,
    });
    await provider.chat([{ role: 'user', content: 'hi' }]);
    await provider.chat(
      [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      { responseSchema: { type: 'object' }, maxOutputTokens: 64 },
    );
    for (const call of fetch.mock.calls) {
      const [, init] = call as [string, RequestInit];
      expect(
        (init.headers as Record<string, string>)['anthropic-dangerous-direct-browser-access'],
      ).toBe('true');
    }
  });

  test('role: model は assistant へ、system メッセージは複数あれば結合してトップレベル system へ写す', async () => {
    const fetch = jest.fn().mockResolvedValue(
      jsonResponse({
        content: [{ type: 'text', text: 'ok' }],
        stop_reason: 'end_turn',
        usage: {},
      }),
    );
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-sonnet-5', fetch });
    await provider.chat([
      { role: 'system', content: 's1' },
      { role: 'system', content: 's2' },
      { role: 'user', content: 'u' },
      { role: 'model', content: 'a' },
    ]);
    const init = fetch.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string);
    expect(body.system).toBe('s1\n\ns2');
    expect(body.messages).toEqual([
      { role: 'user', content: 'u' },
      { role: 'assistant', content: 'a' },
    ]);
  });

  test('system メッセージのパート配列は text パートだけを連結する（image パートは無視）', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-haiku-4-5', fetch });
    await provider.chat([
      {
        role: 'system',
        content: [
          { type: 'text', text: 'a' },
          { type: 'image', mimeType: 'image/png', dataBase64: 'zzz' },
          { type: 'text', text: 'b' },
        ],
      },
      { role: 'user', content: 'u' },
    ]);
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.system).toBe('ab');
  });

  test('パート配列 content（text + image）は Anthropic の image ブロックに写す', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
    await provider.chat([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'see this' },
          { type: 'image', mimeType: 'image/png', dataBase64: 'aGVsbG8=' },
        ],
      },
    ]);
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'see this' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'aGVsbG8=' } },
        ],
      },
    ]);
  });

  test('maxOutputTokens を指定すれば max_tokens へ thinking の取り分（4000）を上乗せして反映する', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
    await provider.chat([{ role: 'user', content: 'u' }], { maxOutputTokens: 4096 });
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.max_tokens).toBe(8096);
  });

  // 小さい「本文予算」の回帰テスト（Options 接続テストの現在の上限は 4096）。
  // claude-opus-5 / claude-sonnet-5 は thinking が既定 ON
  // で max_tokens が thinking + 本文の合計に対する上限のため、64 をそのまま max_tokens に送ると
  // thinking だけで使い切り stop_reason:'max_tokens' で打ち切られてしまう。文字通り 64 を
  // 送ってはいけない（余地を上乗せする）ことを固定する
  test('maxOutputTokens: 64 のような極小値でも max_tokens は 64 そのものではなく余地を上乗せした値になる', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
    await provider.chat([{ role: 'user', content: 'u' }], { maxOutputTokens: 64 });
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.max_tokens).toBe(4064);
    expect(body.max_tokens).toBeGreaterThan(64);
  });

  test('maxOutputTokens 未指定でも既定の本文予算（16000）へ余地を上乗せした値になる', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
    await provider.chat([{ role: 'user', content: 'u' }]);
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.max_tokens).toBe(20000);
  });

  test('maxOutputTokens が極端に大きくても max_tokens は上限 64000 へクランプする', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
    await provider.chat([{ role: 'user', content: 'u' }], { maxOutputTokens: 1_000_000 });
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.max_tokens).toBe(64_000);
  });

  test('temperature を指定しても body には含めない（claude-opus-5 / claude-sonnet-5 等はサンプリングパラメータ非サポートで 400 になるため）', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
    await provider.chat([{ role: 'user', content: 'u' }], { temperature: 0.2 });
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body).not.toHaveProperty('temperature');
    expect(Object.keys(body)).not.toContain('temperature');
  });

  test('claude-haiku-4-5 は output_config.effort を送らない（Haiku 4.5 は effort 非サポートで 400 になるため）', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-haiku-4-5', fetch });
    await provider.chat([{ role: 'user', content: 'u' }]);
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    // responseSchema も無いため output_config 自体が空になり、フィールドごと省略される
    expect(body).not.toHaveProperty('output_config');
  });

  test('claude-haiku-4-5 + responseSchema は output_config.format のみ送り、effort は含めない', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: '[]' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-haiku-4-5', fetch });
    const schema = { type: 'object' };
    await provider.chat([{ role: 'user', content: 'u' }], { responseSchema: schema });
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.output_config).toEqual({
      format: { type: 'json_schema', schema: toAnthropicSchema(schema) },
    });
    expect(body.output_config).not.toHaveProperty('effort');
  });

  test('claude-opus-5 / claude-sonnet-5 のような effort 対応モデルは既定で effort:low を送る', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-sonnet-5', fetch });
    await provider.chat([{ role: 'user', content: 'u' }]);
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.output_config).toEqual({ effort: 'low' });
  });

  // issue #127 PR5: reasoning effort の設定化。「未指定 → 従来どおり」が最重要の受け入れ条件
  describe('reasoning effort（issue #127 PR5）', () => {
    test('construction 時に reasoningEffort を渡さなければ従来どおり effort:low を送る（回帰）', async () => {
      const fetch = jest
        .fn()
        .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-sonnet-5', fetch });
      await provider.chat([{ role: 'user', content: 'u' }]);
      const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
      expect(body.output_config).toEqual({ effort: 'low' });
    });

    test('construction 時に reasoningEffort: null を渡しても従来どおり effort:low を送る', async () => {
      const fetch = jest
        .fn()
        .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
      const provider = new AnthropicProvider({
        apiKey: 'k',
        model: 'claude-sonnet-5',
        fetch,
        reasoningEffort: null,
      });
      await provider.chat([{ role: 'user', content: 'u' }]);
      const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
      expect(body.output_config).toEqual({ effort: 'low' });
    });

    test('construction 時の reasoningEffort（Options 既定値）を output_config.effort へ写す', async () => {
      const fetch = jest
        .fn()
        .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
      const provider = new AnthropicProvider({
        apiKey: 'k',
        model: 'claude-sonnet-5',
        fetch,
        reasoningEffort: 'high',
      });
      await provider.chat([{ role: 'user', content: 'u' }]);
      const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
      expect(body.output_config).toEqual({ effort: 'high' });
    });

    test('呼び出し 1 回ぶんの ChatOptions.reasoningEffort が construction 時の既定より優先する', async () => {
      const fetch = jest
        .fn()
        .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
      const provider = new AnthropicProvider({
        apiKey: 'k',
        model: 'claude-sonnet-5',
        fetch,
        reasoningEffort: 'high',
      });
      await provider.chat([{ role: 'user', content: 'u' }], { reasoningEffort: 'medium' });
      const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
      expect(body.output_config).toEqual({ effort: 'medium' });
    });

    test('claude-haiku-4-5 は reasoningEffort を設定しても送らない（deny list が勝つ）', async () => {
      const fetch = jest
        .fn()
        .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
      const provider = new AnthropicProvider({
        apiKey: 'k',
        model: 'claude-haiku-4-5',
        fetch,
        reasoningEffort: 'high',
      });
      await provider.chat([{ role: 'user', content: 'u' }]);
      const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
      expect(body).not.toHaveProperty('output_config');
    });
  });

  test('responseSchema を渡すと output_config.format = json_schema（toAnthropicSchema 変換込み）で要求する', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: '[]' }], stop_reason: 'end_turn' }));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
    const schema = { type: ['string', 'null'] };
    await provider.chat([{ role: 'user', content: 'u' }], { responseFormat: 'json', responseSchema: schema });
    const body = JSON.parse((fetch.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.output_config).toEqual({
      effort: 'low',
      format: { type: 'json_schema', schema: toAnthropicSchema(schema) },
    });
  });

  test('thinking block はテキスト抽出から除外し、text block だけを連結する', async () => {
    const fetch = jest.fn().mockResolvedValue(
      jsonResponse({
        content: [
          { type: 'thinking', thinking: '' },
          { type: 'text', text: 'a' },
          { type: 'text', text: 'b' },
        ],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1, output_tokens: 2 },
      }),
    );
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
    const result = await provider.chat([{ role: 'user', content: 'u' }]);
    expect(result.text).toBe('ab');
  });

  describe('HTTP エラー応答', () => {
    test('HTTP 400 は retryable=false・failureKind=null で例外化する', async () => {
      const fetch = jest.fn().mockResolvedValue(errorResponse(400, 'bad schema'));
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        status: 400,
        responseBody: 'bad schema',
        retryable: false,
        failureKind: null,
      });
    });

    test('構造化出力が 400 で弾かれたときも原因（メッセージ・応答本文）が分かる例外になる', async () => {
      const fetch = jest
        .fn()
        .mockResolvedValue(
          errorResponse(400, JSON.stringify({ error: { message: 'schema is invalid: unsupported keyword' } })),
        );
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(
        provider.chat([{ role: 'user', content: 'u' }], { responseSchema: { type: 'object' } }),
      ).rejects.toMatchObject({
        status: 400,
        responseBody: expect.stringContaining('unsupported keyword'),
        providerId: 'anthropic',
      });
    });

    test('HTTP 429 は retry-after ヘッダを retryAfterMs へ、failureKind は null のまま', async () => {
      const fetch = jest.fn().mockResolvedValue(errorResponse(429, 'rate limited', '3'));
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        status: 429,
        retryAfterMs: 3000,
        failureKind: null,
      });
    });

    test('エラー応答の text() が失敗しても responseBody は空文字で例外を投げる', async () => {
      const fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 500,
        json: async () => ({}),
        text: async () => {
          throw new Error('body unavailable');
        },
        headers: { get: () => null },
      } as unknown as Response);
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        status: 500,
        responseBody: '',
      });
    });

    test('HTTP 529（overloaded_error）は retryable=true として扱う', async () => {
      const fetch = jest.fn().mockResolvedValue(errorResponse(529, 'overloaded'));
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        status: 529,
        retryable: true,
        failureKind: null,
      });
    });
  });

  describe('応答内容の検査（stop_reason 分岐）', () => {
    test('応答ボディが JSON として読めない場合は malformed・retryable', async () => {
      const fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => 'not json{{{',
      } as unknown as Response);
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        retryable: true,
        failureKind: 'malformed',
      });
    });

    test('stop_reason=refusal かつ content が空配列でも例外を投げず content_filter として扱う', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          content: [],
          stop_reason: 'refusal',
          stop_details: { type: 'refusal', category: null, explanation: null },
        }),
      );
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        failureKind: 'content_filter',
      });
    });

    test('stop_reason=refusal かつ content に部分本文があっても content_filter として扱う（stop_details ではなく stop_reason で分岐）', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          content: [{ type: 'text', text: '途中まで' }],
          stop_reason: 'refusal',
          stop_details: null,
        }),
      );
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        failureKind: 'content_filter',
      });
    });

    test('stop_reason=max_tokens は output_limit として扱う', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          content: [{ type: 'text', text: '途中' }],
          stop_reason: 'max_tokens',
        }),
      );
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        failureKind: 'output_limit',
      });
    });

    test('text block が無い（thinking のみ等）場合は本文なしエラー（failureKind は不明のまま null）', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          content: [{ type: 'thinking', thinking: '' }],
          stop_reason: 'end_turn',
        }),
      );
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        failureKind: null,
      });
    });

    test('content / stop_reason が両方欠落した応答も本文なしエラーになる（"不明" 表示に倒れる）', async () => {
      const fetch = jest.fn().mockResolvedValue(jsonResponse({}));
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      await expect(provider.chat([{ role: 'user', content: 'u' }])).rejects.toMatchObject({
        message: expect.stringContaining('不明'),
        failureKind: null,
      });
    });

    test('text ブロックに text フィールドが無い場合は空文字として連結する', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          content: [{ type: 'text' }, { type: 'text', text: 'x' }],
          stop_reason: 'end_turn',
        }),
      );
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5', fetch });
      const result = await provider.chat([{ role: 'user', content: 'u' }]);
      expect(result.text).toBe('x');
    });
  });

  test('fetch 未注入時は globalThis.fetch を使う', async () => {
    const original = globalThis.fetch;
    const mock = jest
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }));
    globalThis.fetch = mock as unknown as typeof fetch;
    try {
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5' });
      const result = await provider.chat([{ role: 'user', content: 'u' }]);
      expect(result.text).toBe('ok');
      expect(mock).toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('toAnthropicSchema', () => {
  test.each([[false, false], [false, true], [true, false], [true, true]])(
    '計算記録の変換: box=%s derivation=%s', (box, derivation) => {
      const converted = toAnthropicSchema(extractDataResponseSchema(box, derivation));
      const items = converted['items'] as Record<string, unknown>;
      const properties = items['properties'] as Record<string, unknown>;
      expect(properties['box_2d'] !== undefined).toBe(box);
      if (!derivation) {
        expect(properties['derivation']).toBeUndefined();
        return;
      }
      expect(items['required']).toContain('derivation');
      expect(properties['derivation']).toEqual({ anyOf: [{
        type: 'object', required: ['formula', 'inputs'], additionalProperties: false,
        properties: { formula: { type: 'string' }, inputs: { type: 'array', items: {
          type: 'object', required: ['id', 'label', 'value', 'quote', 'page', 'section', 'document_index'],
          additionalProperties: false,
          properties: { id: { type: 'string' }, label: { type: 'string' }, value: { type: 'string' },
            quote: { type: 'string' }, page: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
            section: { anyOf: [{ type: 'string' }, { type: 'null' }] }, document_index: { type: 'integer' } },
        } } },
      }, { type: 'null' }] });
    },
  );
  test('type: string はそのまま通す', () => {
    expect(toAnthropicSchema({ type: 'string' })).toEqual({ type: 'string' });
  });

  test('型の配列は anyOf へ変換する（null 以外の型ぶんの枝 + null 枝）', () => {
    expect(toAnthropicSchema({ type: ['string', 'null'] })).toEqual({
      anyOf: [{ type: 'string' }, { type: 'null' }],
    });
    expect(toAnthropicSchema({ type: ['integer', 'null'] })).toEqual({
      anyOf: [{ type: 'integer' }, { type: 'null' }],
    });
  });

  test('null を含まない型配列は null 枝を付けない', () => {
    expect(toAnthropicSchema({ type: ['string'] })).toEqual({ anyOf: [{ type: 'string' }] });
  });

  test('enum に null を含む複合型は enum から null を除いて非 null 側の枝へ付ける', () => {
    expect(
      toAnthropicSchema({ type: ['string', 'null'], enum: ['high', 'medium', 'low', null] }),
    ).toEqual({
      anyOf: [{ type: 'string', enum: ['high', 'medium', 'low'] }, { type: 'null' }],
    });
  });

  test('maxItems は必ず削除する', () => {
    expect(toAnthropicSchema({ type: 'array', items: { type: 'string' }, maxItems: 5 })).toEqual({
      type: 'array',
      items: { type: 'string' },
    });
  });

  test('minItems は 0 または 1 のときだけ残し、それ以外（例: 4）は削除する', () => {
    expect(toAnthropicSchema({ type: 'array', items: { type: 'string' }, minItems: 0 })).toEqual({
      type: 'array',
      items: { type: 'string' },
      minItems: 0,
    });
    expect(toAnthropicSchema({ type: 'array', items: { type: 'string' }, minItems: 1 })).toEqual({
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
    });
    expect(toAnthropicSchema({ type: 'array', items: { type: 'string' }, minItems: 4 })).toEqual({
      type: 'array',
      items: { type: 'string' },
    });
  });

  test('型配列 + minItems/maxItems 同居（box_2d 相当）は anyOf の array 枝へ items だけ引き継ぎ minItems/maxItems は落ちる', () => {
    expect(
      toAnthropicSchema({
        type: ['array', 'null'],
        items: { type: 'integer' },
        minItems: 4,
        maxItems: 4,
      }),
    ).toEqual({
      anyOf: [{ type: 'array', items: { type: 'integer' } }, { type: 'null' }],
    });
  });

  test('additionalProperties: false はそのまま維持する', () => {
    expect(
      toAnthropicSchema({
        type: 'object',
        properties: { a: { type: 'string' } },
        required: ['a'],
        additionalProperties: false,
      }),
    ).toEqual({
      type: 'object',
      properties: { a: { type: 'string' } },
      required: ['a'],
      additionalProperties: false,
    });
  });

  test('properties / items はネストして再帰的に変換する', () => {
    expect(
      toAnthropicSchema({
        type: 'object',
        properties: {
          child: {
            type: 'object',
            properties: { v: { type: ['string', 'null'] } },
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      }),
    ).toEqual({
      type: 'object',
      properties: {
        child: {
          type: 'object',
          properties: { v: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    });
  });

  test('ルートの type:array はそのままパススルーする（ラップしない）', () => {
    const out = toAnthropicSchema({ type: 'array', items: { type: 'string' } });
    expect(out['type']).toBe('array');
    expect(out['anyOf']).toBeUndefined();
  });

  test('EXTRACT_DATA_RESPONSE_SCHEMA 全体を変換できる', () => {
    const out = toAnthropicSchema(EXTRACT_DATA_RESPONSE_SCHEMA);
    expect(out['type']).toBe('array');
    const items = out['items'] as Record<string, unknown>;
    const properties = items['properties'] as Record<string, unknown>;
    expect(properties['field_id']).toEqual({ type: 'string' });
    expect(properties['value']).toEqual({ anyOf: [{ type: 'string' }, { type: 'null' }] });
    expect(properties['confidence']).toEqual({
      anyOf: [{ type: 'string', enum: ['high', 'medium', 'low'] }, { type: 'null' }],
    });
    expect(items['additionalProperties']).toBe(false);
    expect(items['required']).toEqual(
      (EXTRACT_DATA_RESPONSE_SCHEMA['items'] as Record<string, unknown>)['required'],
    );
  });

  test('extractDataResponseSchema(true) の box_2d は anyOf 化 + minItems/maxItems 両方削除で変換できる', () => {
    const schema = extractDataResponseSchema(true);
    const out = toAnthropicSchema(schema);
    const items = out['items'] as Record<string, unknown>;
    const properties = items['properties'] as Record<string, unknown>;
    expect(properties['box_2d']).toEqual({
      anyOf: [{ type: 'array', items: { type: 'integer' } }, { type: 'null' }],
    });
    expect((items['required'] as string[]).includes('box_2d')).toBe(true);
  });

  // Anthropic の input_tokens は最後のブレークポイントより後ろだけの「外数」なので、
  // 他 provider と揃えるため provider 境界で 3 項を足して総入力にする
  test('tokensIn は input_tokens + cache_read + cache_creation の総入力（cachedTokensIn は read 分）', async () => {
    const fetch = jest.fn().mockResolvedValue(
      jsonResponse({
        content: [{ type: 'text', text: 'ok' }],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 50,
          output_tokens: 20,
          cache_read_input_tokens: 9_000,
          cache_creation_input_tokens: 1_000,
        },
      }),
    );
    const provider = new AnthropicProvider({ apiKey: 'sk-ant-xxx', model: 'claude-opus-5', fetch });
    const result = await provider.chat([{ role: 'user', content: 'hi' }]);
    expect(result.tokensIn).toBe(10_050);
    expect(result.cachedTokensIn).toBe(9_000);
  });

  test('usage ごと無ければ tokensIn / cachedTokensIn とも null（不明）', async () => {
    const fetch = jest.fn().mockResolvedValue(
      jsonResponse({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }),
    );
    const provider = new AnthropicProvider({ apiKey: 'sk-ant-xxx', model: 'claude-opus-5', fetch });
    const result = await provider.chat([{ role: 'user', content: 'hi' }]);
    expect(result.tokensIn).toBeNull();
    expect(result.cachedTokensIn).toBeNull();
  });

});

describe('AnthropicProvider のエラー使用量', () => {
  test.each(['max_tokens', 'refusal', 'end_turn'])(
    '応答内容エラーでも正規化した課金対象使用量を保持する: %s',
    async (reason) => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          stop_reason: reason,
          content: [],
          usage: {
            input_tokens: 10,
            output_tokens: 20,
            cache_read_input_tokens: 80,
            cache_creation_input_tokens: 10,
          },
        }),
      );
      const provider = new AnthropicProvider({ apiKey: 'k', model: 'test-model', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
        usage: {
          tokensIn: 100,
          tokensOut: 20,
          cachedTokensIn: 80,
          thoughtsTokensOut: null,
        },
      });
    },
  );

  test('使用量なしの解析済み応答は全内訳を不明にする', async () => {
    const fetch = jest.fn().mockResolvedValue(jsonResponse({}));
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'test-model', fetch });
    await expect(provider.chat([])).rejects.toMatchObject({
      usage: { tokensIn: null, tokensOut: null, cachedTokensIn: null, thoughtsTokensOut: null },
    });
  });

  test('HTTP エラーと解析不能な本文では使用量を取得しない', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => '{"usage":{}}',
        headers: { get: () => null },
      } as unknown as Response)
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => '{' } as Response);
    const provider = new AnthropicProvider({ apiKey: 'k', model: 'test-model', fetch });
    await expect(provider.chat([])).rejects.toMatchObject({ usage: null });
    await expect(provider.chat([])).rejects.toMatchObject({ usage: null });
  });
});
