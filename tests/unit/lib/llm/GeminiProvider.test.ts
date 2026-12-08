// GeminiProvider（API キー方式 / systemInstruction 分離 / 構造化出力）の単体テスト
// （sr-query-builder から流用。nullable union → nullable 変換のテストを追加）
import { GeminiProvider, toGeminiSchema } from '../../../../src/lib/llm/GeminiProvider';
import { extractDataResponseSchema } from '../../../../src/features/extraction/skills/extractData';
import { estimateCostUsd } from '../../../../src/lib/llm/pricing';
import { LlmProviderError } from '../../../../src/lib/llm/LLMProvider';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

test.each([[false, false], [false, true], [true, false], [true, true]])(
  '計算記録の Gemini スキーマ変換: box=%s derivation=%s', (box, derivation) => {
    const converted = toGeminiSchema(extractDataResponseSchema(box, derivation));
    const items = converted['items'] as Record<string, unknown>;
    const properties = items['properties'] as Record<string, unknown>;
    expect(properties['box_2d'] !== undefined).toBe(box);
    if (!derivation) {
      expect(properties['derivation']).toBeUndefined();
      return;
    }
    expect(items['required']).toContain('derivation');
    expect(properties['derivation']).toEqual({
      type: 'OBJECT', nullable: true, required: ['formula', 'inputs'],
      properties: { formula: { type: 'STRING' }, inputs: { type: 'ARRAY', items: {
        type: 'OBJECT', required: ['id', 'label', 'value', 'quote', 'page', 'section', 'document_index'],
        properties: { id: { type: 'STRING' }, label: { type: 'STRING' }, value: { type: 'STRING' },
          quote: { type: 'STRING' }, page: { type: 'INTEGER', nullable: true },
          section: { type: 'STRING', nullable: true }, document_index: { type: 'INTEGER' } },
      } } },
    });
  },
);

function errorResponse(status: number, body = 'err', retryAfter: string | null = null): Response {
  return {
    ok: false,
    status,
    json: async () => ({}),
    text: async () => body,
    headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? retryAfter : null) },
  } as unknown as Response;
}

describe('GeminiProvider.chat', () => {
  test.each([undefined, null, 42, 'gemini-version'])('送信本文とモデル版を記録する: %j', async (modelVersion) => {
    const fetch = jest.fn().mockResolvedValue(jsonResponse({
      modelVersion, candidates: [{ content: { parts: [{ text: 'ok' }] } }],
    }));
    const result = await new GeminiProvider({ apiKey: 'k', fetch }).chat([], {
      temperature: 0.2, maxOutputTokens: 123, responseSchema: { type: 'object' },
    });
    const config = JSON.parse(fetch.mock.calls[0]![1].body).generationConfig;
    expect(result.sentSettings).toEqual({
      temperature: config.temperature ?? null,
      reasoningEffort: config.thinkingConfig?.thinkingLevel ?? null,
      maxOutputTokens: config.maxOutputTokens ?? null,
      structuredOutput: 'response_schema', adjustments: [],
    });
    expect(result.responseModel).toBe(typeof modelVersion === 'string' ? modelVersion : null);
  });

  test('再送後の本文を記録し、失敗にも設定を残す', async () => {
    const fetch = jest.fn()
      .mockResolvedValueOnce(errorResponse(400, 'thinking level unsupported'))
      .mockResolvedValueOnce(errorResponse(500));
    const error = await new GeminiProvider({ apiKey: 'k', fetch }).chat([], {
      temperature: 0.3, maxOutputTokens: 50, responseFormat: 'json',
    }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(LlmProviderError);
    const config = JSON.parse(fetch.mock.calls[1]![1].body).generationConfig;
    expect((error as LlmProviderError).sentSettings).toEqual({
      temperature: config.temperature, reasoningEffort: config.thinkingConfig?.thinkingLevel ?? null,
      maxOutputTokens: config.maxOutputTokens, structuredOutput: 'json_mime',
      adjustments: ['thinking_config_dropped'],
    });
  });

  test.each([
    [undefined, undefined, 'low'],
    [null, undefined, 'low'],
    ['medium', undefined, 'medium'],
    ['high', 'low', 'low'],
    ['low', 'high', 'high'],
  ] as const)('構築時 %s / 呼び出し時 %s の effort は %s', async (stored, override, expected) => {
    const fetch = jest.fn().mockResolvedValue(jsonResponse({
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
    }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch, reasoningEffort: stored });
    await provider.chat([], { reasoningEffort: override });
    expect(JSON.parse(fetch.mock.calls[0]![1].body).generationConfig.thinkingConfig)
      .toEqual({ thinkingLevel: expected });
  });

  test.each(['gemini-2.5-pro', 'custom-model'])('%s には thinkingConfig を送らない', async (model) => {
    const fetch = jest.fn().mockResolvedValue(jsonResponse({
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
    }));
    await new GeminiProvider({ apiKey: 'k', model, fetch, reasoningEffort: 'high' }).chat([]);
    expect(JSON.parse(fetch.mock.calls[0]![1].body).generationConfig).toBeUndefined();
  });

  test('Thinking level の 400 だけ指定を外し、その他の設定を保って再送する', async () => {
    const fetch = jest.fn()
      .mockResolvedValueOnce(errorResponse(400, 'THINKING LEVEL is not supported'))
      .mockResolvedValueOnce(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    const result = await provider.chat([], { temperature: 0.3, responseFormat: 'json' });
    expect(result.text).toBe('ok');
    const first = JSON.parse(fetch.mock.calls[0]![1].body);
    const second = JSON.parse(fetch.mock.calls[1]![1].body);
    expect(first.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    delete first.generationConfig.thinkingConfig;
    expect(second).toEqual(first);
    expect(result.sentSettings).toEqual({
      temperature: second.generationConfig.temperature,
      reasoningEffort: second.generationConfig.thinkingConfig?.thinkingLevel ?? null,
      maxOutputTokens: second.generationConfig.maxOutputTokens ?? null,
      structuredOutput: 'json_mime',
      adjustments: ['thinking_config_dropped'],
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetch.mock.calls) {
      expect(new URL(url as string).search).toBe('');
      expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'k' });
    }
  });

  test.each([false, true])('再送も失敗ならそのエラーを返す（本文読み取り失敗: %s）', async (broken) => {
    const response = errorResponse(400, 'Thinking level still rejected', '2');
    if (broken) {
      response.text = async () => {
        throw new Error('切断');
      };
    }
    const fetch = jest.fn()
      .mockResolvedValueOnce(errorResponse(400, 'Thinking level unsupported'))
      .mockResolvedValueOnce(response);
    await expect(new GeminiProvider({ apiKey: 'k', fetch }).chat([])).rejects.toMatchObject({
      status: 400,
      responseBody: broken ? '' : 'Thinking level still rejected',
      retryAfterMs: 2000,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['gemini-3.8-flash', 500, 'Thinking level'],
    ['gemini-3.8-flash', 400, 'Invalid key'],
    ['gemini-2.5-pro', 400, 'Thinking level'],
  ] as const)('対象外の失敗は再送しない: %s / %s / %s', async (model, status, text) => {
    const fetch = jest.fn().mockResolvedValue(errorResponse(status, text));
    await expect(new GeminiProvider({ apiKey: 'k', model, fetch }).chat([]))
      .rejects.toBeInstanceOf(LlmProviderError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test.each([
    [{ candidatesTokenCount: 20, thoughtsTokenCount: 30 }, 50],
    [{ candidatesTokenCount: 20 }, 20],
    [{ thoughtsTokenCount: 30 }, 30],
    [{ candidatesTokenCount: 0, thoughtsTokenCount: 0 }, 0],
    [{}, null],
    [undefined, null],
  ])('出力トークンは思考を含め、両方未取得なら null: %j', async (usageMetadata, expected) => {
    const raw = {
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      usageMetadata,
    };
    const fetch = jest.fn().mockResolvedValue(jsonResponse(raw));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    const result = await provider.chat([{ role: 'user', content: 'q' }]);
    expect(result.tokensOut).toBe(expected);
    expect(result.thoughtsTokensOut).toBe(
      usageMetadata === undefined
        ? null
        : ((usageMetadata as { thoughtsTokenCount?: number }).thoughtsTokenCount ?? 0),
    );
    expect(result.raw).toEqual(raw);
  });

  test('Gemini の実測コストには思考トークンも出力単価で含まれる', async () => {
    const fetch = jest.fn().mockResolvedValue(jsonResponse({
      candidates: [{ content: { parts: [{ text: 'ok' }] } }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 30 },
    }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    const result = await provider.chat([{ role: 'user', content: 'q' }]);
    expect(estimateCostUsd(provider.model, result.tokensIn, result.tokensOut)).toBeCloseTo(
      (100 * 1.5 + 50 * 9) / 1_000_000,
      10,
    );
  });

  test('user メッセージを contents に渡し、テキストを返す', async () => {
    const fetch = jest.fn().mockResolvedValue(
      jsonResponse({
        candidates: [
          {
            content: { parts: [{ text: 'Hello!' }], role: 'model' },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20 },
      }),
    );
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    const result = await provider.chat([{ role: 'user', content: 'hi' }], {
      logContext: { studyId: 'study-1', section: 'methods' },
    });
    expect(result).toEqual({
      text: 'Hello!',
      tokensIn: 10,
      tokensOut: 20,
      // usage が返っているので 0（計測できてヒット 0 件）。null は usage ごと無い場合
      cachedTokensIn: 0,
      thoughtsTokensOut: 0,
      raw: expect.any(Object), responseModel: null, sentSettings: expect.any(Object),
    });
    expect(provider.providerId).toBe('gemini');
    expect(provider.model).toBe('gemini-3.5-flash');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toContain('/models/gemini-3.5-flash:generateContent');
    expect(new URL(url as string).search).toBe('');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'k' });
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'hi' }] }]);
    expect(JSON.stringify(body)).not.toContain('logContext');
    expect(JSON.stringify(body)).not.toContain('study-1');
    expect(body.systemInstruction).toBeUndefined();
    expect(body.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'low' } });
  });

  test('system メッセージは systemInstruction に分離される', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await provider.chat([
      { role: 'system', content: 'You are helpful.' },
      { role: 'user', content: 'q' },
    ]);
    const body = JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string);
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'You are helpful.' }] });
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: 'q' }] }]);
  });

  test('ChatOptions.reasoningEffort を thinkingLevel に反映し、未指定なら low にする', async () => {
    const fetchWithout = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const providerWithout = new GeminiProvider({ apiKey: 'k', fetch: fetchWithout });
    await providerWithout.chat([{ role: 'user', content: 'q' }]);
    const bodyWithout = JSON.parse((fetchWithout.mock.calls[0][1] as RequestInit).body as string);

    const fetchWith = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const providerWith = new GeminiProvider({ apiKey: 'k', fetch: fetchWith });
    await providerWith.chat([{ role: 'user', content: 'q' }], { reasoningEffort: 'high' });
    const bodyWith = JSON.parse((fetchWith.mock.calls[0][1] as RequestInit).body as string);

    expect(bodyWithout.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    expect(bodyWith.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'high' });
  });

  test('model ロールはそのまま contents に入る', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await provider.chat([
      { role: 'user', content: 'q1' },
      { role: 'model', content: 'a1' },
      { role: 'user', content: 'q2' },
    ]);
    const body = JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string);
    expect(body.contents.map((c: { role: string }) => c.role)).toEqual(['user', 'model', 'user']);
  });

  test('temperature / maxOutputTokens / responseFormat=json を generationConfig に反映する', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await provider.chat([{ role: 'user', content: 'q' }], {
      temperature: 0.2,
      maxOutputTokens: 256,
      responseFormat: 'json',
    });
    const body = JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string);
    expect(body.generationConfig).toEqual({
      thinkingConfig: { thinkingLevel: 'low' },
      temperature: 0.2,
      maxOutputTokens: 256,
      responseMimeType: 'application/json',
    });
  });

  test('responseSchema を渡すと responseMimeType + 変換済み responseSchema を載せる', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await provider.chat([{ role: 'user', content: 'q' }], {
      responseFormat: 'json',
      responseSchema: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
        additionalProperties: false,
      },
      temperature: 0.3,
    });
    const body = JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    // type は大文字 enum へ、additionalProperties は落ちる
    expect(body.generationConfig.responseSchema).toEqual({
      type: 'OBJECT',
      properties: { name: { type: 'STRING' } },
      required: ['name'],
    });
    expect(body.generationConfig.temperature).toBe(0.3);
  });

  test('responseFormat=text なら responseMimeType を付けない', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await provider.chat([{ role: 'user', content: 'q' }], { responseFormat: 'text' });
    const body = JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string);
    expect(body.generationConfig.responseMimeType).toBeUndefined();
  });

  test('複数 parts は連結してテキスト化、空 parts は除外', async () => {
    const fetch = jest.fn().mockResolvedValue(
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'foo' }, { text: '' }, { text: 'bar' }] } }],
      }),
    );
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    const r = await provider.chat([{ role: 'user', content: 'q' }]);
    expect(r.text).toBe('foobar');
  });

  test('parts に text が無いキーが混ざっても他の text パートを拾う', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{}, { text: 'ok' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    const r = await provider.chat([{ role: 'user', content: 'q' }]);
    expect(r.text).toBe('ok');
  });

  // 応答内容の検査（issue #187）: 空応答・打ち切り・ボディ切断を原因付きで throw する
  describe('応答内容の検査（issue #187）', () => {
    test('candidates が無い場合は「本文がありません」で throw する', async () => {
      const fetch = jest.fn().mockResolvedValue(jsonResponse({}));
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      try {
        await provider.chat([{ role: 'user', content: 'q' }]);
        throw new Error('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(LlmProviderError);
        const e = err as LlmProviderError;
        expect(e.message).toContain('本文がありません');
        expect(e.message).toContain('finishReason=不明');
        expect(e.retryable).toBe(false);
      }
    });

    test('プロンプトがブロックされた場合は blockReason も message に載る', async () => {
      const fetch = jest
        .fn()
        .mockResolvedValue(jsonResponse({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }));
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toThrow(
        'blockReason=PROHIBITED_CONTENT',
      );
    });

    test('finishReason=MAX_TOKENS は text があっても出力トークン上限の打ち切りとして throw', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: '[{"trunca' }] }, finishReason: 'MAX_TOKENS' }],
        }),
      );
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toThrow(
        '出力トークン上限で打ち切られました（finishReason=MAX_TOKENS）',
      );
    });

    test('finishReason=RECITATION は引用チェックの打ち切りとして throw し、診断を responseBody に残す', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          candidates: [{ content: { parts: [] }, finishReason: 'RECITATION' }],
        }),
      );
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      try {
        await provider.chat([{ role: 'user', content: 'q' }]);
        throw new Error('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(LlmProviderError);
        const e = err as LlmProviderError;
        expect(e.message).toContain('引用（recitation）チェックで打ち切られました');
        expect(JSON.parse(e.responseBody)).toEqual({ finishReason: 'RECITATION', blockReason: null });
      }
    });

    test('未知の finishReason はそのままラベルとして message に載る', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: 'x' }] }, finishReason: 'NEW_REASON' }],
        }),
      );
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toThrow(
        'NEW_REASONで打ち切られました',
      );
    });

    test('HTTP 200 でもボディが JSON として読めなければ retryable な LlmProviderError（切断疑い）', async () => {
      const fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => '{"candidates":[{"content":{"par',
      } as unknown as Response);
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      try {
        await provider.chat([{ role: 'user', content: 'q' }]);
        throw new Error('should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(LlmProviderError);
        const e = err as LlmProviderError;
        expect(e.message).toContain('JSON として読めません');
        expect(e.retryable).toBe(true);
        expect(e.status).toBe(200);
        expect(e.failureKind).toBe('malformed');
      }
    });
  });

  // 失敗種別（LlmFailureKind）の分類（実データ抽出の失敗ヒント）
  describe('失敗種別（LlmFailureKind）の分類', () => {
    test('finishReason=MAX_TOKENS は output_limit', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          candidates: [{ content: { parts: [{ text: '[{"trunca' }] }, finishReason: 'MAX_TOKENS' }],
        }),
      );
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
        failureKind: 'output_limit',
      });
    });

    test.each(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'])(
      'finishReason=%s は content_filter',
      async (finishReason) => {
        const fetch = jest.fn().mockResolvedValue(
          jsonResponse({ candidates: [{ content: { parts: [] }, finishReason }] }),
        );
        const provider = new GeminiProvider({ apiKey: 'k', fetch });
        await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
          failureKind: 'content_filter',
        });
      },
    );

    test('finishReason=RECITATION（表に無い値）は理由不明のまま failureKind が null', async () => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({ candidates: [{ content: { parts: [] }, finishReason: 'RECITATION' }] }),
      );
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
        failureKind: null,
      });
    });

    test('candidates が無い（空応答）は failureKind が null', async () => {
      const fetch = jest.fn().mockResolvedValue(jsonResponse({}));
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
        failureKind: null,
      });
    });

    // プロンプト自体がブロックされた場合（candidates 空 / finishReason undefined）の
    // blockReason 判定（issue #191 レビュー対応）
    test.each(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'IMAGE_SAFETY'])(
      'candidates 空 + promptFeedback.blockReason=%s は content_filter',
      async (blockReason) => {
        const fetch = jest
          .fn()
          .mockResolvedValue(jsonResponse({ promptFeedback: { blockReason } }));
        const provider = new GeminiProvider({ apiKey: 'k', fetch });
        await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
          failureKind: 'content_filter',
        });
      },
    );

    test('blockReason 無しの空本文は failureKind が null のまま（回帰確認）', async () => {
      const fetch = jest.fn().mockResolvedValue(jsonResponse({}));
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
        failureKind: null,
      });
    });

    test('未知の blockReason は理由不明のまま failureKind が null', async () => {
      const fetch = jest
        .fn()
        .mockResolvedValue(jsonResponse({ promptFeedback: { blockReason: 'OTHER' } }));
      const provider = new GeminiProvider({ apiKey: 'k', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
        failureKind: null,
      });
    });
  });

  test('model オプションを反映する', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', model: 'gemini-2.5-pro', fetch });
    await provider.chat([{ role: 'user', content: 'q' }]);
    const url = fetch.mock.calls[0][0] as string;
    expect(url).toContain('/models/gemini-2.5-pro:');
  });

  test('HTTP エラーは LlmProviderError', async () => {
    const fetch = jest.fn().mockResolvedValue(errorResponse(429, 'rate limit'));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    try {
      await provider.chat([{ role: 'user', content: 'q' }]);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(LlmProviderError);
      const e = err as LlmProviderError;
      expect(e.status).toBe(429);
      expect(e.responseBody).toBe('rate limit');
      expect(e.providerId).toBe('gemini');
    }
  });

  test('429 の Retry-After ヘッダ（秒）を retryAfterMs に載せる', async () => {
    const fetch = jest.fn().mockResolvedValue(errorResponse(429, 'rate limit', '30'));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 30_000,
    });
  });

  test('Retry-After ヘッダが無ければ retryAfterMs は null', async () => {
    const fetch = jest.fn().mockResolvedValue(errorResponse(500, 'boom'));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
      status: 500,
      retryAfterMs: null,
    });
  });

  test('text() が失敗しても空文字で吸収して LlmProviderError を投げる', async () => {
    const failingRes = {
      ok: false,
      status: 500,
      json: async () => ({}),
      text: async (): Promise<string> => {
        throw new Error('net');
      },
      headers: { get: () => null },
    } as unknown as Response;
    const fetch = jest.fn().mockResolvedValue(failingRes);
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
      status: 500,
      responseBody: '',
    });
  });

  test('既定の fetch を使ったコンストラクタ（注入なし）', () => {
    // fetch が globalThis に無い jsdom 環境では作るだけは成功する
    const provider = new GeminiProvider({ apiKey: 'k' });
    expect(provider.providerId).toBe('gemini');
  });

  test('supportsImageInput は true（Gemini はネイティブ対応）', () => {
    const provider = new GeminiProvider({ apiKey: 'k' });
    expect(provider.supportsImageInput).toBe(true);
  });

  test('パート配列 content（text + image）は parts へ inlineData で写す', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await provider.chat([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'この画像の項目を抽出して' },
          { type: 'image', mimeType: 'image/png', dataBase64: 'aGVsbG8=' },
        ],
      },
    ]);
    const body = JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string);
    expect(body.contents).toEqual([
      {
        role: 'user',
        parts: [
          { text: 'この画像の項目を抽出して' },
          { inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } },
        ],
      },
    ]);
  });

  test('system メッセージがパート配列でも text パートのみ systemInstruction に採用し、image は無視する', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await provider.chat([
      {
        role: 'system',
        content: [
          { type: 'text', text: 'あなたは抽出アシスタントです。' },
          { type: 'image', mimeType: 'image/png', dataBase64: 'ZGF0YQ==' },
          { type: 'text', text: '厳密に抽出すること。' },
        ],
      },
      { role: 'user', content: 'q' },
    ]);
    const body = JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string);
    // image パートは無視され、text パートのみ連結される（[image ...] プレースホルダも混入しない）
    expect(body.systemInstruction).toEqual({
      parts: [{ text: 'あなたは抽出アシスタントです。厳密に抽出すること。' }],
    });
  });

  test('文字列 content のパスは配列対応を追加しても出力が完全一致する', async () => {
    const fetch = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    await provider.chat([
      { role: 'system', content: 'You are helpful.' },
      { role: 'user', content: 'q' },
      { role: 'model', content: 'a' },
    ]);
    const body = JSON.parse((fetch.mock.calls[0][1] as RequestInit).body as string);
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'You are helpful.' }] });
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'q' }] },
      { role: 'model', parts: [{ text: 'a' }] },
    ]);
  });

  test('fetch 未注入なら globalThis.fetch にフォールバックする', async () => {
    const stub = jest
      .fn()
      .mockResolvedValue(jsonResponse({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    const original = (globalThis as { fetch?: typeof fetch }).fetch;
    (globalThis as { fetch?: typeof fetch }).fetch = stub as unknown as typeof fetch;
    try {
      const provider = new GeminiProvider({ apiKey: 'k' });
      const r = await provider.chat([{ role: 'user', content: 'q' }]);
      expect(r.text).toBe('ok');
      expect(stub).toHaveBeenCalled();
    } finally {
      if (original === undefined) {
        delete (globalThis as { fetch?: typeof fetch }).fetch;
      } else {
        (globalThis as { fetch?: typeof fetch }).fetch = original;
      }
    }
  });
});

describe('toGeminiSchema', () => {
  test('type を大文字 enum に写し、未対応キーを落とす', () => {
    expect(
      toGeminiSchema({
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'd' },
          items: { type: 'array', items: { type: 'string' } },
        },
        required: ['summary', 'items'],
        additionalProperties: false,
        $schema: 'http://json-schema.org/draft-07/schema#',
      }),
    ).toEqual({
      type: 'OBJECT',
      properties: {
        summary: { type: 'STRING', description: 'd' },
        items: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['summary', 'items'],
    });
  });

  test('enum はそのまま保持する', () => {
    expect(toGeminiSchema({ type: 'string', enum: ['a', 'b'] })).toEqual({
      type: 'STRING',
      enum: ['a', 'b'],
    });
  });

  test('nullable union（type: [T, null]）は type + nullable: true に写す', () => {
    expect(toGeminiSchema({ type: ['string', 'null'] })).toEqual({
      type: 'STRING',
      nullable: true,
    });
    expect(toGeminiSchema({ type: ['integer', 'null'] })).toEqual({
      type: 'INTEGER',
      nullable: true,
    });
  });

  test('null を含まない配列 type は単型として写し、nullable を付けない', () => {
    expect(toGeminiSchema({ type: ['string'] })).toEqual({ type: 'STRING' });
  });

  test('解決できない配列 type（多型 union / 未知型）は type ごと落とす', () => {
    expect(toGeminiSchema({ type: ['string', 'integer'] })).toEqual({});
    expect(toGeminiSchema({ type: ['mystery', 'null'] })).toEqual({});
  });

  test('type が文字列でも配列でもない場合は落とす', () => {
    expect(toGeminiSchema({ type: 42 })).toEqual({});
  });

  test('未知の型名（文字列）は type ごと落とす', () => {
    expect(toGeminiSchema({ type: 'mystery' })).toEqual({});
  });

  test('enum の null は取り除いて nullable: true に写す（extract-data の confidence）', () => {
    expect(toGeminiSchema({ type: ['string', 'null'], enum: ['high', 'medium', 'low', null] })).toEqual(
      {
        type: 'STRING',
        nullable: true,
        enum: ['high', 'medium', 'low'],
      },
    );
  });

  test('enum が配列でない場合はそのまま通す（プロバイダ側でエラーにさせる）', () => {
    expect(toGeminiSchema({ enum: 'oops' })).toEqual({ enum: 'oops' });
  });

  // プロンプトキャッシュのヒット計測。Gemini の promptTokenCount はキャッシュ分を内数として
  // 含むため tokensIn はそのまま総入力になり、cachedContentTokenCount がその内訳になる
  test('cachedContentTokenCount を cachedTokensIn として返す（promptTokenCount は総入力のまま）', async () => {
    const fetch = jest.fn().mockResolvedValue(
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 12_000,
          candidatesTokenCount: 800,
          cachedContentTokenCount: 9_480,
        },
      }),
    );
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    const result = await provider.chat([{ role: 'user', content: 'hi' }]);
    expect(result.tokensIn).toBe(12_000);
    expect(result.cachedTokensIn).toBe(9_480);
  });

  test('usageMetadata ごと無ければ cachedTokensIn は null（0 件ではなく「不明」）', async () => {
    const fetch = jest.fn().mockResolvedValue(
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }],
      }),
    );
    const provider = new GeminiProvider({ apiKey: 'k', fetch });
    const result = await provider.chat([{ role: 'user', content: 'hi' }]);
    expect(result.tokensIn).toBeNull();
    expect(result.cachedTokensIn).toBeNull();
  });

});

describe('GeminiProvider のエラー使用量', () => {
  test.each(['MAX_TOKENS', 'SAFETY', 'OTHER', 'STOP'])(
    '応答内容エラーでも正規化した課金対象使用量を保持する: %s',
    async (reason) => {
      const fetch = jest.fn().mockResolvedValue(
        jsonResponse({
          candidates: [{ finishReason: reason }],
          usageMetadata: {
            promptTokenCount: 100,
            candidatesTokenCount: 20,
            thoughtsTokenCount: 30,
            cachedContentTokenCount: 80,
          },
        }),
      );
      const provider = new GeminiProvider({ apiKey: 'k', model: 'test-model', fetch });
      await expect(provider.chat([{ role: 'user', content: 'q' }])).rejects.toMatchObject({
        usage: {
          tokensIn: 100,
          tokensOut: 50,
          cachedTokensIn: 80,
          thoughtsTokensOut: 30,
        },
      });
    },
  );

  test('使用量なしの解析済み応答は全内訳を不明にする', async () => {
    const fetch = jest.fn().mockResolvedValue(jsonResponse({}));
    const provider = new GeminiProvider({ apiKey: 'k', model: 'test-model', fetch });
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
    const provider = new GeminiProvider({ apiKey: 'k', model: 'test-model', fetch });
    await expect(provider.chat([])).rejects.toMatchObject({ usage: null });
    await expect(provider.chat([])).rejects.toMatchObject({ usage: null });
  });
});
