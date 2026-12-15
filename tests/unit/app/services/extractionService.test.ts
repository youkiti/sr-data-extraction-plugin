import { runExtraction } from '../../../../src/app/services/extractionService';
import { readAllSchemaOutcomes } from '../../../../src/features/schema/schemaOutcomeRepository';
import { listSchemaVersions } from '../../../../src/features/schema/schemaRepository';
import type { SchemaOutcome } from '../../../../src/domain/schemaOutcome';
import type { SchemaVersion } from '../../../../src/domain/schemaVersion';
import type { DocumentRecord } from '../../../../src/domain/document';
import type { SchemaField } from '../../../../src/domain/schemaField';
import * as aiAnnotationRowsModule from '../../../../src/features/extraction/aiAnnotationRows';
import { upsertResultsDataRows, upsertStudyDataRows } from '../../../../src/features/extraction/annotationRepository';
import {
  appendEvidenceRows,
  ensureEvidenceBboxColumns,
} from '../../../../src/features/extraction/evidenceRepository';
import {
  appendExtractionRun,
  ensureRunOptionalColumns,
} from '../../../../src/features/extraction/runRepository';
import { EXTRACT_DATA_PROMPT_VERSION, type ExtractDataPage } from '../../../../src/features/extraction/skills/extractData';
import { readAllArmStructures } from '../../../../src/features/verification/armStructureRepository';
import { uploadTextFile } from '../../../../src/lib/google/drive';
import type { GoogleApiDeps } from '../../../../src/lib/google/types';
import { appendLlmApiLog, ensureLlmApiLogColumns } from '../../../../src/lib/llm/apiLogRepository';
import type { ChatResponse, LLMProvider } from '../../../../src/lib/llm/LLMProvider';
import type { RateLimitPolicy } from '../../../../src/lib/llm/rateLimitPolicy';

jest.mock('../../../../src/features/extraction/annotationRepository');
jest.mock('../../../../src/features/schema/schemaOutcomeRepository');
jest.mock('../../../../src/features/schema/schemaRepository');
jest.mock('../../../../src/features/extraction/evidenceRepository');
jest.mock('../../../../src/features/extraction/runRepository');
jest.mock('../../../../src/features/verification/armStructureRepository');
jest.mock('../../../../src/lib/google/drive');
jest.mock('../../../../src/lib/llm/apiLogRepository');

const mockedUpload = jest.mocked(uploadTextFile);
const mockedEnsureLogColumns = jest.mocked(ensureLlmApiLogColumns);
const mockedAppendLog = jest.mocked(appendLlmApiLog);
const mockedAppendEvidence = jest.mocked(appendEvidenceRows);
const mockedEnsureBboxColumns = jest.mocked(ensureEvidenceBboxColumns);
const mockedUpsertStudy = jest.mocked(upsertStudyDataRows);
const mockedUpsertResults = jest.mocked(upsertResultsDataRows);
const mockedAppendRun = jest.mocked(appendExtractionRun);
const mockedEnsureRunOptionalColumns = jest.mocked(ensureRunOptionalColumns);
const mockedReadArmRows = jest.mocked(readAllArmStructures);

const GOOGLE: GoogleApiDeps = {
  fetch: jest.fn(),
  getAccessToken: jest.fn().mockResolvedValue('token'),
};

function makeDocument(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    documentId: 'doc-1',
    studyId: 'study-1',
    documentRole: 'article',
    driveFileId: 'drive-1',
    sourceFileId: 'src-1',
    filename: 'smith2020.pdf',
    pmid: null,
    doi: null,
    textRef: 'https://drive/text-1',
    textStatus: 'ok',
    pageCount: 1,
    charCount: 500,
    importedAt: 't0',
    importedBy: 'me',
    note: null,
    excluded: false,
    exclusionReason: null,
    exclusionNote: null,
    excludedAt: null,
    ...overrides,
  };
}

function makeField(overrides: Partial<SchemaField> = {}): SchemaField {
  return {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 2,
    fieldId: 'f-study',
    fieldIndex: 1,
    section: 'population',
    fieldName: 'sample_size_total',
    fieldLabel: '総サンプルサイズ',
    entityLevel: 'study',
    dataType: 'integer',
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: '総サンプルサイズを抽出する',
    example: null,
    aiGenerated: true,
    note: null,
    ...overrides,
  };
}

const PAGES: ExtractDataPage[] = [{ page: 1, text: 'A total of 120 patients were enrolled.' }];

const AI_RESPONSE: ChatResponse = {
  text: JSON.stringify([
    {
      field_id: 'f-study',
      entity_key: '-',
      value: '120',
      not_reported: false,
      quote: '120 patients',
      page: 1,
      confidence: 'high',
    },
  ]),
  tokensIn: 1000,
  tokensOut: 200,
  cachedTokensIn: null,
  responseModel: 'gemini-2.5-flash-001',
  raw: {},
};

function makeProvider(chat: jest.Mock): LLMProvider {
  return { providerId: 'gemini', model: 'gemini-2.5-flash', supportsImageInput: true, chat };
}

function makeDeps(chat: jest.Mock) {
  let uuidCount = 0;
  return {
    google: GOOGLE,
    apiKey: 'KEY',
    loadDocumentPages: jest.fn().mockResolvedValue(PAGES),
    loadDocumentPageImages: jest.fn().mockResolvedValue([]),
    buildProvider: jest.fn().mockReturnValue(makeProvider(chat)),
    newUuid: () => `u${++uuidCount}`,
    now: () => 'NOW',
  };
}

function baseParams() {
  return {
    spreadsheetId: 'sid',
    logsLlmFolderId: 'folder-logs',
    runType: 'full' as const,
    documents: [makeDocument()],
    fields: [makeField()],
    model: 'gemini-2.5-flash',
    fieldIds: null,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(readAllSchemaOutcomes).mockResolvedValue([]);
  jest.mocked(listSchemaVersions).mockResolvedValue([]);
  mockedUpload.mockResolvedValue({ id: 'file-1', webViewLink: 'https://drive/log' });
  // 既定: ArmStructures は未確定（arm completeness チェックは応答内の自己整合のみ。issue #106）
  mockedReadArmRows.mockResolvedValue([]);
});

describe('アウトカムの一覧の抽出への受け渡し', () => {
  test('版を一度だけ読み、最新版ではなく対象版の設定で依頼を分ける', async () => {
    jest.mocked(readAllSchemaOutcomes).mockResolvedValue(['a', 'b', 'c'].map((outcomeId, i): SchemaOutcome => ({
      schemaVersion: 2, aliases: [], outcomeIndex: i + 1, outcomeId, outcomeLabel: outcomeId,
      description: null, typicalTimepoints: null, addedVia: 'schema_editor', note: null,
    })));
    jest.mocked(listSchemaVersions).mockResolvedValue([
      { schemaVersion: 3 } as SchemaVersion, { schemaVersion: 2, outcomesPerRequest: 2 } as SchemaVersion,
    ]);
    const chat = jest.fn().mockResolvedValue({ ...AI_RESPONSE, text: '[]' });
    const { plan } = await runExtraction({
      ...baseParams(), fields: [makeField({ entityLevel: 'outcome_result' })],
    }, makeDeps(chat));
    expect(listSchemaVersions).toHaveBeenCalledTimes(1);
    expect(plan.batches.map((batch) => batch.outcomeIds)).toEqual([['a', 'b'], ['c']]);
    expect(chat).toHaveBeenCalledTimes(2);
  });

  test('項目が空なら計画時にエラーにする', async () => {
    await expect(runExtraction({ ...baseParams(), fields: [] }, makeDeps(jest.fn())))
      .rejects.toThrow('抽出項目が 1 件も渡されていません');
  });

  test.each([1, 2])('実行版以前の一覧（保存版 %i）を渡し、一覧外の応答も Evidence と ai 行に保存する', async (schemaVersion) => {
    const row = (version: number, outcomeId: string): SchemaOutcome => ({
      schemaVersion: version, aliases: [], outcomeIndex: 1, outcomeId, outcomeLabel: '全死亡',
      description: '死亡の所見', typicalTimepoints: '30d', addedVia: 'schema_editor', note: null,
    });
    jest.mocked(readAllSchemaOutcomes).mockResolvedValue([row(3, 'future'), row(schemaVersion, 'mortality')]);
    jest.mocked(listSchemaVersions).mockResolvedValue([3, 2, 1].map((version) => ({ schemaVersion: version } as SchemaVersion)));
    const entityKey = 'outcome:unexpected_pain|arm:1|time:60d';
    const chat = jest.fn().mockResolvedValue({
      ...AI_RESPONSE,
      text: JSON.stringify([{
        field_id: 'f-outcome', entity_key: entityKey, value: '120', not_reported: false,
        quote: '120 patients', page: 1, document_index: 1, confidence: 'high',
      }]),
    });
    await runExtraction({
      ...baseParams(), fields: [makeField({ fieldId: 'f-outcome', entityLevel: 'outcome_result' })],
    }, makeDeps(chat));
    expect(jest.mocked(readAllSchemaOutcomes)).toHaveBeenCalledWith('sid', GOOGLE);
    const prompt = chat.mock.calls[0]![0][1].content as string;
    expect(prompt).toContain('## Outcome list');
    expect(prompt).toContain('outcome_id: mortality; label: 全死亡; description: 死亡の所見; typical timepoints (reference only): 30d');
    expect(prompt).not.toContain('outcome_id: future');
    expect(mockedAppendEvidence).toHaveBeenCalledWith('sid', [expect.objectContaining({
      entityKey, fieldId: 'f-outcome', value: '120',
    })], GOOGLE);
    expect(mockedUpsertResults).toHaveBeenCalledWith('sid', [expect.objectContaining({
      entityKey, fieldId: 'f-outcome', value: '120', annotatorType: 'ai',
    })], GOOGLE, { newUuid: expect.any(Function) });
  });

  test('一覧の無い旧プロジェクトでは一覧を渡さず版の追加読み込みもしない', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    await runExtraction(baseParams(), makeDeps(chat));
    expect(chat.mock.calls[0]![0][1].content).not.toContain('## Outcome list');
    expect(listSchemaVersions).not.toHaveBeenCalled();
  });
});

describe('抽出実行の再現情報', () => {
  test.each(['signed-in', 'no-profile', 'failed'])('実行者の取得状態 %s と版を記録する', async (kind) => {
    const deps = makeDeps(jest.fn().mockResolvedValue(AI_RESPONSE));
    const profile = kind === 'no-profile' ? undefined : {
      getProfileUserInfo: jest.fn().mockImplementation(async () => {
        if (kind === 'failed') {
          throw new Error('profile failed');
        }
        return { email: 'user@example.test', id: '' };
      }),
    };
    const { run } = await runExtraction(baseParams(), { ...deps, profile, getToolVersion: () => '1.2.3' });
    expect(run).toMatchObject({
      executedBy: kind === 'signed-in' ? 'user@example.test' : null,
      promptVersion: EXTRACT_DATA_PROMPT_VERSION, extensionVersion: '1.2.3',
    });
    expect(mockedAppendRun.mock.calls[0]![1]).toMatchObject({
      temperature: null, reasoningEffort: null, status: 'running',
    });
  });
});

describe('runExtraction', () => {
  test('確認時のプレビュー警告を計画と実行記録へ残す', async () => {
    const warning = { kind: 'preview_pdf' as const, documentId: 'doc-1', filename: 'preview.pdf', message: 'プレビュー版の疑い' };
    const outcome = await runExtraction({ ...baseParams(), previewWarnings: [warning] }, makeDeps(jest.fn().mockResolvedValue(AI_RESPONSE)));
    expect(outcome.plan.warnings).toContain(warning.message);
    expect(outcome.run.warnings).toContainEqual(warning);
    expect(mockedAppendRun.mock.calls[0]![1].warnings).toEqual([warning]);
  });

  test('任意のページ画像を添付して新しい入力方式を両方の run 行へ記録する', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    deps.loadDocumentPageImages = jest.fn().mockResolvedValue([{ page: 1, mimeType: 'image/png', dataBase64: 'QUJD' }]);
    const outcome = await runExtraction({ ...baseParams(), pageImages: true }, deps);
    expect(outcome.run.inputMode).toBe('text_with_page_images');
    expect(deps.loadDocumentPageImages).toHaveBeenCalledWith('doc-1');
    expect(mockedAppendRun.mock.calls.map((call) => call[1].inputMode)).toEqual(['text_with_page_images', 'text_with_page_images']);
  });
  test('planRun → executeRun → Evidence 追記 → ai 行転記 → ExtractionRuns 追記を結線する', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    const progress: number[] = [];
    const outcome = await runExtraction(
      { ...baseParams(), onProgress: (p) => progress.push(p.completedBatches) },
      deps,
    );

    // 実行結果と ExtractionRuns 行
    expect(outcome.result.status).toBe('done');
    expect(outcome.run).toEqual({
      executedBy: null,
      promptVersion: EXTRACT_DATA_PROMPT_VERSION,
      extensionVersion: '0.0.0-test',
      temperature: null,
      reasoningEffort: null,
      runId: 'u1', // 最初の uuid が run_id
      runType: 'full',
      schemaVersion: 2,
      studyIds: ['study-1'],
      provider: 'gemini',
      requestedModel: 'gemini-2.5-flash',
      modelVersion: 'gemini-2.5-flash-001',
      inputMode: 'text_only',
      status: 'done',
      startedAt: 'NOW',
      finishedAt: 'NOW',
      tokensIn: 1000,
      tokensOut: 200,
      costEstimate: outcome.plan.costEstimateUsd,
      fieldIds: null, // フェーズ 1: UI 未結線のため常に全項目（issue #80）
      warnings: null, // arm completeness 警告なし（issue #106）
    });
    // 2 行プロトコル: running 行 → 完了行の順に 2 回追記する
    expect(mockedAppendRun).toHaveBeenCalledTimes(2);
    expect(mockedAppendRun).toHaveBeenNthCalledWith(
      1,
      'sid',
      {
        ...outcome.run,
        modelVersion: null,
        status: 'running',
        finishedAt: null,
        tokensIn: null,
        tokensOut: null,
      },
      GOOGLE,
    );
    expect(mockedAppendRun).toHaveBeenNthCalledWith(2, 'sid', outcome.run, GOOGLE);
    // running 行は Evidence 追記より先（孤児 Evidence を生まない不変条件）
    expect(mockedAppendRun.mock.invocationCallOrder[0]).toBeLessThan(
      mockedAppendEvidence.mock.invocationCallOrder[0] as number,
    );
    // Evidence タブのヘッダ拡張（bbox 5 列。既存プロジェクトの後方互換移行）は
    // running 行の追記よりも先に行う（§7.4 PR3。怠ると旧ヘッダのまま列がずれた行を書いてしまう）
    expect(mockedEnsureBboxColumns).toHaveBeenCalledWith('sid', GOOGLE);
    expect(mockedEnsureBboxColumns.mock.invocationCallOrder[0]).toBeLessThan(
      mockedAppendRun.mock.invocationCallOrder[0] as number,
    );
    // ExtractionRuns タブのヘッダ拡張（field_ids / warnings 列。issue #80 / #106）も running 行より先に行う
    expect(mockedEnsureRunOptionalColumns).toHaveBeenCalledWith('sid', GOOGLE);
    expect(mockedEnsureRunOptionalColumns.mock.invocationCallOrder[0]).toBeLessThan(
      mockedAppendRun.mock.invocationCallOrder[0] as number,
    );

    expect(mockedEnsureLogColumns).toHaveBeenCalledWith('sid', GOOGLE);
    expect(mockedEnsureLogColumns.mock.invocationCallOrder[0]).toBeLessThan(
      mockedAppendRun.mock.invocationCallOrder[0] as number,
    );
    expect(mockedAppendLog.mock.calls[0]?.[1]).toMatchObject({
      logId: 'u2', runId: 'u1', studyId: 'study-1', section: null,
      promptVersion: EXTRACT_DATA_PROMPT_VERSION, thoughtsTokensOut: null,
    });

    // Evidence はアンカリング確定済みで追記される
    expect(mockedAppendEvidence).toHaveBeenCalledTimes(1);
    const [sheetId, evidence] = mockedAppendEvidence.mock.calls[0] as unknown as [
      string,
      { fieldId: string; runId: string; anchorStatus: string }[],
    ];
    expect(sheetId).toBe('sid');
    expect(evidence[0]).toMatchObject({ fieldId: 'f-study', runId: 'u1', anchorStatus: 'exact' });

    // ai annotator 行への転記（§4.3）
    expect(mockedUpsertStudy).toHaveBeenCalledWith(
      'sid',
      [
        expect.objectContaining({
          studyId: 'study-1',
          annotator: 'ai',
          runId: 'u1',
          values: { sample_size_total: '120' },
        }),
      ],
      GOOGLE,
    );
    expect(mockedUpsertResults).toHaveBeenCalledWith('sid', [], GOOGLE, { newUuid: deps.newUuid });

    // LLM 呼び出しは温度 0 + 構造化出力で 1 バッチ 1 回
    expect(chat).toHaveBeenCalledTimes(1);
    expect(chat.mock.calls[0][1]).toMatchObject({ temperature: 0 });

    // 進捗通知
    expect(progress).toEqual([1]);
  });

  test('fieldIds（run 単位のフィールド選択）を running 行・完了行の両方に記録する（issue #80）', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    const outcome = await runExtraction(
      { ...baseParams(), fieldIds: ['f-study', 'f-other'] },
      deps,
    );
    expect(outcome.run.fieldIds).toEqual(['f-study', 'f-other']);
    expect(mockedAppendRun).toHaveBeenNthCalledWith(
      1,
      'sid',
      expect.objectContaining({ status: 'running', fieldIds: ['f-study', 'f-other'] }),
      GOOGLE,
    );
    expect(mockedAppendRun).toHaveBeenNthCalledWith(
      2,
      'sid',
      expect.objectContaining({ status: 'done', fieldIds: ['f-study', 'f-other'] }),
      GOOGLE,
    );
    // runExtraction 自体は params.fieldIds で params.fields を絞り込まない
    // （絞り込み済みの fields を渡す設計は呼び出し側の責務）
    expect(chat).toHaveBeenCalledTimes(1);
  });

  test('withLogging の配線: プロンプト版数付き payload を logs/llm へ保存し LLMApiLog に追記する', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    await runExtraction(baseParams(), deps);

    // prompt / response の 2 ファイル
    expect(mockedUpload).toHaveBeenCalledTimes(2);
    const promptCall = mockedUpload.mock.calls[0]?.[0];
    expect(promptCall?.parentId).toBe('folder-logs');
    expect(promptCall?.mimeType).toBe('application/json');
    expect(promptCall?.name).toMatch(/\.prompt\.json$/);
    expect(JSON.parse(promptCall?.content ?? '{}').promptVersion).toBe(19); // EXTRACT_DATA_PROMPT_VERSION
    expect(mockedUpload.mock.calls[1]?.[0].name).toMatch(/\.response\.json$/);

    expect(mockedAppendLog).toHaveBeenCalledTimes(1);
    const [logSheetId, entry] = mockedAppendLog.mock.calls[0] ?? [];
    expect(logSheetId).toBe('sid');
    expect(entry).toMatchObject({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      purpose: 'extract_study',
      tokensIn: 1000,
      tokensOut: 200,
      error: null,
    });
  });

  test('Options の reasoning effort を provider の構築へ渡す（issue #381）', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = { ...makeDeps(chat), reasoningEffort: 'high' as const };
    await runExtraction(baseParams(), deps);
    expect(deps.buildProvider).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'gemini-2.5-flash', reasoningEffort: 'high' }),
    );
  });

  test('全文献がテキスト層なしでも「対象外」にはせず、pdf_native（画像入力）として実行する', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    const loadImages = jest.fn().mockResolvedValue([
      { page: 1, mimeType: 'image/png', dataBase64: 'QUJD' },
    ]);
    const outcome = await runExtraction(
      {
        ...baseParams(),
        documents: [makeDocument({ textStatus: 'no_text_layer', textRef: null, pageCount: 2 })],
      },
      { ...deps, loadDocumentPageImages: loadImages },
    );
    expect(outcome.run.inputMode).toBe('pdf_native');
    expect(loadImages).toHaveBeenCalledWith('doc-1');
    // 画像入力の文書にはテキスト層が無いためアンカリングできず null のまま保存する
    expect(outcome.result.evidence[0]?.anchorStatus).toBeNull();
    expect(mockedAppendRun).toHaveBeenCalledTimes(2);
  });

  test('省略可能な依存（buildProvider / newUuid / now）は既定実装で動く', async () => {
    // loadDocumentPages を失敗させると LLM 呼び出しなしで partial_failure になり、
    // 既定 buildProvider（createProvider = 実 GeminiProvider 生成）でもネットワークに触れない
    const outcome = await runExtraction(baseParams(), {
      google: GOOGLE,
      apiKey: 'KEY',
      loadDocumentPages: jest.fn().mockRejectedValue(new Error('drive down')),
      loadDocumentPageImages: jest.fn().mockResolvedValue([]),
    });
    expect(outcome.run.status).toBe('partial_failure');
    expect(outcome.result.batchFailures).toEqual([
      { studyId: 'study-1', section: null, reason: 'load_failed', detail: 'drive down', failureKind: null },
    ]);
    expect(outcome.run.provider).toBe('gemini');
    expect(outcome.run.runId).toMatch(/^[0-9a-f]{8}-/); // 既定 UUID 発番
    expect(outcome.run.tokensIn).toBeNull();
    expect(mockedAppendRun).toHaveBeenCalledTimes(2); // running 行 + 完了行
  });

  test('resolveRateLimitPolicy 注入時: バッチ間を RPM 間隔でスロットルする（429 対策 A）', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    // 2 study = 2 バッチ。RPM=30 → 2000ms 間隔。仮想クロックで実待ちを回避
    const waits: number[] = [];
    const clock = { now: 0 };
    const outcome = await runExtraction(
      {
        ...baseParams(),
        documents: [
          makeDocument({ documentId: 'doc-1', studyId: 'study-1' }),
          makeDocument({ documentId: 'doc-2', studyId: 'study-2', filename: 'jones2021.pdf' }),
        ],
      },
      {
        ...deps,
        resolveRateLimitPolicy: async () => ({
          requestsPerMinute: 30,
          maxAttempts: 3,
          baseDelayMs: 1_000,
          maxDelayMs: 60_000,
          maxConcurrency: 1,
          flushEveryNStudies: 5,
        }),
        rateLimitClock: {
          now: () => clock.now,
          sleep: (ms) => {
            waits.push(ms);
            clock.now += ms;
            return Promise.resolve();
          },
        },
      },
    );
    expect(chat).toHaveBeenCalledTimes(2);
    // 初回は待たず 2 バッチ目で 1 間隔（2000ms）だけスロットルする
    expect(waits).toEqual([2_000]);
    expect(outcome.run.status).toBe('done');
  });

  test('flushEveryNStudies 省略 + resolveRateLimitPolicy 未注入時: UNLIMITED ポリシー値が executeRun へ注入され、2 study なら 1 回にまとまって appendEvidenceRows が呼ばれる（429 対策）', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    const outcome = await runExtraction(
      {
        ...baseParams(),
        documents: [
          makeDocument({ documentId: 'doc-1', studyId: 'study-1' }),
          makeDocument({ documentId: 'doc-2', studyId: 'study-2', filename: 'jones2021.pdf' }),
        ],
      },
      deps, // flushEveryNStudies は指定しない
    );
    expect(outcome.result.status).toBe('done');
    expect(mockedAppendEvidence).toHaveBeenCalledTimes(1);
    const [, rows] = mockedAppendEvidence.mock.calls[0] as unknown as [string, unknown[]];
    expect(rows).toHaveLength(2);
  });

  test('flushEveryNStudies 注入: 指定した study 数ごとに appendEvidenceRows を分割して呼ぶ（429 対策）', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    const outcome = await runExtraction(
      {
        ...baseParams(),
        documents: [
          makeDocument({ documentId: 'doc-1', studyId: 'study-1' }),
          makeDocument({ documentId: 'doc-2', studyId: 'study-2', filename: 'jones2021.pdf' }),
        ],
      },
      { ...deps, flushEveryNStudies: 1 },
    );
    expect(outcome.result.status).toBe('done');
    // flushEveryNStudies=1 なら study ごとに appendEvidenceRows が呼ばれる（従来相当の挙動）
    expect(mockedAppendEvidence).toHaveBeenCalledTimes(2);
  });

  test('flushEveryNStudies は tier 連動ポリシーの値を deps 明示指定より優先度低く使う（429 対策・tier 連動）', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    // 2 study だが resolveRateLimitPolicy が flushEveryNStudies=1 の tier を返す
    // → deps.flushEveryNStudies 未指定でも policy の値（1）が使われ、study ごとに分割される
    const outcome = await runExtraction(
      {
        ...baseParams(),
        documents: [
          makeDocument({ documentId: 'doc-1', studyId: 'study-1' }),
          makeDocument({ documentId: 'doc-2', studyId: 'study-2', filename: 'jones2021.pdf' }),
        ],
      },
      {
        ...deps,
        resolveRateLimitPolicy: async () => ({
          requestsPerMinute: null,
          maxAttempts: 3,
          baseDelayMs: 1_000,
          maxDelayMs: 15_000,
          maxConcurrency: 1,
          flushEveryNStudies: 1,
        }),
      },
    );
    expect(outcome.result.status).toBe('done');
    expect(mockedAppendEvidence).toHaveBeenCalledTimes(2);
  });

  test('flushEveryNStudies: deps 明示指定は policy の値より優先する（429 対策）', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    // policy は flushEveryNStudies=1（study ごとに分割）だが、deps.flushEveryNStudies=2 を
    // 明示注入しているので 2 study が 1 回にまとまる
    const outcome = await runExtraction(
      {
        ...baseParams(),
        documents: [
          makeDocument({ documentId: 'doc-1', studyId: 'study-1' }),
          makeDocument({ documentId: 'doc-2', studyId: 'study-2', filename: 'jones2021.pdf' }),
        ],
      },
      {
        ...deps,
        flushEveryNStudies: 2,
        resolveRateLimitPolicy: async () => ({
          requestsPerMinute: null,
          maxAttempts: 3,
          baseDelayMs: 1_000,
          maxDelayMs: 15_000,
          maxConcurrency: 1,
          flushEveryNStudies: 1,
        }),
      },
    );
    expect(outcome.result.status).toBe('done');
    expect(mockedAppendEvidence).toHaveBeenCalledTimes(1);
  });

  test('flushEveryNStudies: deps・policy のどちらにも値が無ければ DEFAULT_FLUSH_EVERY_N_STUDIES（5）へフォールバックする', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    const documents = Array.from({ length: 6 }, (_, i) =>
      makeDocument({
        documentId: `doc-${i + 1}`,
        studyId: `study-${i + 1}`,
        filename: `s${i + 1}.pdf`,
      }),
    );
    // resolveRateLimitPolicy が（本来ありえないが）flushEveryNStudies を欠いたポリシーを返す
    // ケースを型キャストで意図的に再現し、DEFAULT_FLUSH_EVERY_N_STUDIES への 2 段目フォールバックを検証する
    const policyWithoutFlush = {
      requestsPerMinute: null,
      maxAttempts: 3,
      baseDelayMs: 1_000,
      maxDelayMs: 15_000,
      maxConcurrency: 1,
    } as unknown as RateLimitPolicy;
    const outcome = await runExtraction(
      { ...baseParams(), documents },
      { ...deps, resolveRateLimitPolicy: async () => policyWithoutFlush },
    );
    expect(outcome.result.status).toBe('done');
    // DEFAULT_FLUSH_EVERY_N_STUDIES=5 なら 6 study は [5, 1] に分割される
    expect(mockedAppendEvidence).toHaveBeenCalledTimes(2);
    const rowCounts = mockedAppendEvidence.mock.calls.map(
      ([, rows]) => (rows as unknown[]).length,
    );
    expect(rowCounts).toEqual([5, 1]);
  });

  test('arm completeness 警告（issue #106）: ArmStructures 確定 arm との突合で欠落を検出し、完了行の warnings と LLMApiLog へ記録する（status は done のまま）', async () => {
    // ArmStructures は study-1 に arm:1 / arm:2 の 2 群を確定済み
    mockedReadArmRows.mockResolvedValue([
      {
        studyId: 'study-1',
        version: 1,
        armKey: 'arm:1',
        armName: '介入群',
        annotator: 'me@example.com',
        annotatorType: 'human_with_ai',
        confirmedAt: 't0',
        note: null,
      },
      {
        studyId: 'study-1',
        version: 1,
        armKey: 'arm:2',
        armName: '対照群',
        annotator: 'me@example.com',
        annotatorType: 'human_with_ai',
        confirmedAt: 't0',
        note: null,
      },
    ]);
    // 応答は arm:1 の arm レベル項目のみ返す（arm:2 が丸ごと欠落）
    const chat = jest.fn().mockResolvedValue({
      text: JSON.stringify([
        {
          field_id: 'f-arm',
          entity_key: 'arm:1',
          value: '60',
          not_reported: false,
          quote: '60 patients',
          page: 1,
          confidence: 'high',
        },
      ]),
      tokensIn: 10,
      tokensOut: 5,
      cachedTokensIn: null,
      raw: {},
    } satisfies ChatResponse);
    const deps = makeDeps(chat);
    const outcome = await runExtraction(
      {
        ...baseParams(),
        fields: [makeField({ fieldId: 'f-arm', fieldName: 'sample_size', entityLevel: 'arm' })],
      },
      deps,
    );

    const expectedWarning = {
      kind: 'arm_completeness',
      studyId: 'study-1',
      section: null,
      expectedArmKeys: ['arm:1', 'arm:2'],
      missingItems: [{ armKey: 'arm:2', fieldId: 'f-arm' }],
    };
    // warning のみで status には影響しない（issue #106 の設計判断）
    expect(outcome.run.status).toBe('done');
    expect(outcome.result.armWarnings).toEqual([expectedWarning]);
    expect(outcome.run.warnings).toEqual([expectedWarning]);
    // 完了行（2 回目の追記）に warnings が載る。running 行（1 回目）は null のまま
    expect(mockedAppendRun).toHaveBeenNthCalledWith(
      1,
      'sid',
      expect.objectContaining({ status: 'running', warnings: null }),
      GOOGLE,
    );
    expect(mockedAppendRun).toHaveBeenNthCalledWith(
      2,
      'sid',
      expect.objectContaining({ status: 'done', warnings: [expectedWarning] }),
      GOOGLE,
    );
    // LLMApiLog には chat の 1 行 + 警告の 1 行が追記される
    expect(mockedAppendLog).toHaveBeenCalledTimes(2);
    const warningEntry = mockedAppendLog.mock.calls
      .map(([, entry]) => entry)
      .find((entry) => entry.error !== null);
    expect(warningEntry).toMatchObject({
      purpose: 'extract_study',
      promptRef: '',
      responseRef: '',
      promptSummary: `[arm_completeness] run ${outcome.run.runId}`,
      runId: outcome.run.runId,
      studyId: expectedWarning.studyId,
      section: expectedWarning.section,
      promptVersion: null,
      thoughtsTokensOut: null,
    });
    expect(warningEntry?.error).toContain('警告（arm_completeness）');
    expect(warningEntry?.error).toContain('arm:2 × sample_size');
  });

  test('Evidence 行数不一致（issue #247）: appendEvidenceRows が部分書き込み相当で reject したら run が partial_failure になり、完了行の warnings に evidence_row_count が載る', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
    const deps = makeDeps(chat);
    mockedAppendEvidence.mockRejectedValueOnce(
      new Error('要求 1 行に対して 0 行しか追記できませんでした'),
    );
    const outcome = await runExtraction(baseParams(), deps);

    const expectedWarning = { kind: 'evidence_row_count', expectedRows: 1, savedRows: 0 };
    expect(outcome.result.status).toBe('partial_failure');
    expect(outcome.result.evidenceRowCountWarning).toEqual(expectedWarning);
    // arm completeness 警告は出ていないため、完了行の warnings には evidence_row_count のみが載る
    expect(outcome.run.status).toBe('partial_failure');
    expect(outcome.run.warnings).toEqual([expectedWarning]);
    expect(mockedAppendRun).toHaveBeenNthCalledWith(
      2,
      'sid',
      expect.objectContaining({ status: 'partial_failure', warnings: [expectedWarning] }),
      GOOGLE,
    );
  });

  test('arm completeness 警告: ArmStructures の読み出し失敗は握りつぶし、応答内の自己整合のみでチェックして run を続行する（issue #106）', async () => {
    mockedReadArmRows.mockRejectedValue(new Error('sheets down'));
    // 応答内で arm:2 が outcome に現れるのに arm レベル項目が arm:1 しか無い → 自己整合だけで検出できる
    const chat = jest.fn().mockResolvedValue({
      text: JSON.stringify([
        {
          field_id: 'f-arm',
          entity_key: 'arm:1',
          value: '60',
          not_reported: false,
          quote: '60 patients',
          page: 1,
          confidence: 'high',
        },
        {
          field_id: 'f-events',
          entity_key: 'outcome:mortality|arm:2',
          value: '3',
          not_reported: false,
          quote: '3 deaths',
          page: 1,
          confidence: 'high',
        },
      ]),
      tokensIn: 10,
      tokensOut: 5,
      cachedTokensIn: null,
      raw: {},
    } satisfies ChatResponse);
    const deps = makeDeps(chat);
    const outcome = await runExtraction(
      {
        ...baseParams(),
        fields: [
          makeField({ fieldId: 'f-arm', fieldName: 'sample_size', entityLevel: 'arm' }),
          makeField({ fieldId: 'f-events', fieldName: 'events', entityLevel: 'outcome_result' }),
        ],
      },
      deps,
    );
    expect(outcome.run.status).toBe('done');
    expect(outcome.result.armWarnings).toEqual([
      expect.objectContaining({
        studyId: 'study-1',
        expectedArmKeys: ['arm:1', 'arm:2'],
        missingItems: [{ armKey: 'arm:2', fieldId: 'f-arm' }],
      }),
    ]);
  });

  /** arm:2 が欠落した応答で warning 付きの完了行を作る共通セットアップ（フォールバック検証用） */
  function armWarningRunSetup() {
    mockedReadArmRows.mockResolvedValue([
      {
        studyId: 'study-1',
        version: 1,
        armKey: 'arm:1',
        armName: '介入群',
        annotator: 'me@example.com',
        annotatorType: 'human_with_ai',
        confirmedAt: 't0',
        note: null,
      },
      {
        studyId: 'study-1',
        version: 1,
        armKey: 'arm:2',
        armName: '対照群',
        annotator: 'me@example.com',
        annotatorType: 'human_with_ai',
        confirmedAt: 't0',
        note: null,
      },
    ]);
    const chat = jest.fn().mockResolvedValue({
      text: JSON.stringify([
        {
          field_id: 'f-arm',
          entity_key: 'arm:1',
          value: '60',
          not_reported: false,
          quote: '60 patients',
          page: 1,
          confidence: 'high',
        },
      ]),
      tokensIn: 10,
      tokensOut: 5,
      cachedTokensIn: null,
      raw: {},
    } satisfies ChatResponse);
    return {
      params: {
        ...baseParams(),
        fields: [makeField({ fieldId: 'f-arm', fieldName: 'sample_size', entityLevel: 'arm' })],
      },
      deps: makeDeps(chat),
    };
  }

  test('warnings 付き完了行の追記に失敗したら warnings なしで 1 回だけ再試行する（完了行の成立を優先。issue #106 レビュー対応）', async () => {
    const { params, deps } = armWarningRunSetup();
    // 完了行（status=done）かつ warnings 付きの追記だけを 1 回失敗させる
    mockedAppendRun.mockImplementation(async (_sid, run) => {
      if (run.status === 'done' && run.warnings !== null) {
        throw new Error('セルサイズ超過（400）');
      }
    });
    const outcome = await runExtraction(params, deps);
    // running 行 → warnings 付き完了行（失敗）→ warnings なし完了行（成功）の 3 回
    expect(mockedAppendRun).toHaveBeenCalledTimes(3);
    expect(mockedAppendRun).toHaveBeenNthCalledWith(
      3,
      'sid',
      expect.objectContaining({ status: 'done', warnings: null }),
      GOOGLE,
    );
    // run は「中断」に転落しない。戻り値の run はシートに書けた内容（warnings なし）を反映し、
    // S7 表示用の result.armWarnings は保持される
    expect(outcome.run.status).toBe('done');
    expect(outcome.run.warnings).toBeNull();
    expect(outcome.result.armWarnings).toHaveLength(1);
  });

  test('warnings なし（null）の完了行の追記失敗はフォールバックせずそのまま失敗させる', async () => {
    const chat = jest.fn().mockResolvedValue(AI_RESPONSE); // 警告なしの通常応答
    const deps = makeDeps(chat);
    mockedAppendRun.mockImplementation(async (_sid, run) => {
      if (run.status === 'done') {
        throw new Error('ネットワーク断');
      }
    });
    await expect(runExtraction(baseParams(), deps)).rejects.toThrow('ネットワーク断');
    expect(mockedAppendRun).toHaveBeenCalledTimes(2); // running 行 + 失敗した完了行のみ
  });

  describe('ai annotator 行への転記が失敗しても run を中断させない', () => {
    beforeEach(() => {
      // 外側の beforeEach（jest.clearAllMocks）は呼び出し履歴のみをクリアし実装は引き継ぐため、
      // 直前のテストが個別に設定した実装（mockRejectedValue 等）が後続テストへ漏れないよう
      // このブロックの既定（すべて成功）を明示する
      mockedUpsertStudy.mockResolvedValue(undefined);
      mockedUpsertResults.mockResolvedValue(undefined);
      mockedAppendRun.mockResolvedValue(undefined);
    });

    test('StudyData への転記が失敗しても ResultsData は独立に試み、完了行を partial_failure で追記する', async () => {
      const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
      const deps = makeDeps(chat);
      mockedUpsertStudy.mockRejectedValue(new Error('StudyData 書き込み失敗'));
      const outcome = await runExtraction(baseParams(), deps);

      expect(outcome.transferError).toBe('StudyData 書き込み失敗');
      expect(outcome.run.status).toBe('partial_failure');
      // Evidence は executeRun 側で既に保存済み。転記失敗で中断（追記なし）にはしない
      expect(mockedAppendEvidence).toHaveBeenCalledTimes(1);
      expect(mockedUpsertResults).toHaveBeenCalledTimes(1); // 片方の失敗でもう片方は試みる
      expect(mockedAppendRun).toHaveBeenCalledTimes(2); // running 行 + 完了行
      expect(mockedAppendRun).toHaveBeenNthCalledWith(
        2,
        'sid',
        expect.objectContaining({ status: 'partial_failure' }),
        GOOGLE,
      );
    });

    test('ResultsData への転記のみ失敗しても StudyData 側は実行済みのまま完了行を追記する', async () => {
      const chat = jest.fn().mockResolvedValue({
        text: JSON.stringify([
          {
            field_id: 'f-study',
            entity_key: '-',
            value: '120',
            not_reported: false,
            quote: '120 patients',
            page: 1,
            confidence: 'high',
          },
          {
            field_id: 'f-arm',
            entity_key: 'arm:1',
            value: '60',
            not_reported: false,
            quote: '60 patients',
            page: 1,
            confidence: 'high',
          },
        ]),
        tokensIn: 10,
        tokensOut: 5,
        cachedTokensIn: null,
        raw: {},
      } satisfies ChatResponse);
      const deps = makeDeps(chat);
      mockedUpsertResults.mockRejectedValue(new Error('ResultsData 書き込み失敗'));
      const outcome = await runExtraction(
        {
          ...baseParams(),
          fields: [
            makeField(),
            makeField({ fieldId: 'f-arm', fieldName: 'sample_size', entityLevel: 'arm' }),
          ],
        },
        deps,
      );

      expect(outcome.transferError).toBe('ResultsData 書き込み失敗');
      expect(outcome.run.status).toBe('partial_failure');
      // StudyData 側は実行済み（実際の変換結果まで検証する）
      expect(mockedUpsertStudy).toHaveBeenCalledWith(
        'sid',
        [expect.objectContaining({ studyId: 'study-1', values: { sample_size_total: '120' } })],
        GOOGLE,
      );
      // StudyData だけ成功したときは transferredRowCount は studyRows のぶんだけ（1 件）。
      // ResultsData は失敗して書けていないため resultsRows（1 件）は数えない
      expect(outcome.transferredRowCount).toBe(1);
    });

    test('転記が全部成功したとき: transferredRowCount は StudyData + ResultsData の合計になる', async () => {
      const chat = jest.fn().mockResolvedValue({
        text: JSON.stringify([
          {
            field_id: 'f-study',
            entity_key: '-',
            value: '120',
            not_reported: false,
            quote: '120 patients',
            page: 1,
            confidence: 'high',
          },
          {
            field_id: 'f-arm',
            entity_key: 'arm:1',
            value: '60',
            not_reported: false,
            quote: '60 patients',
            page: 1,
            confidence: 'high',
          },
        ]),
        tokensIn: 10,
        tokensOut: 5,
        cachedTokensIn: null,
        raw: {},
      } satisfies ChatResponse);
      const deps = makeDeps(chat);
      const outcome = await runExtraction(
        {
          ...baseParams(),
          fields: [
            makeField(),
            makeField({ fieldId: 'f-arm', fieldName: 'sample_size', entityLevel: 'arm' }),
          ],
        },
        deps,
      );

      expect(outcome.transferError).toBeNull();
      // studyRows（f-study: 1 件）+ resultsRows（f-arm: 1 件）の合計
      expect(outcome.transferredRowCount).toBe(2);
    });

    test('buildAiAnnotationRows が throw した場合は転記素材を作れず、そのエラーのみを扱う（StudyData / ResultsData への書き込みは試みない）', async () => {
      const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
      const deps = makeDeps(chat);
      const spy = jest
        .spyOn(aiAnnotationRowsModule, 'buildAiAnnotationRows')
        .mockImplementation(() => {
          throw new Error('未知の field_id');
        });
      try {
        const outcome = await runExtraction(baseParams(), deps);
        expect(outcome.transferError).toBe('未知の field_id');
        expect(outcome.run.status).toBe('partial_failure');
        expect(mockedUpsertStudy).not.toHaveBeenCalled();
        expect(mockedUpsertResults).not.toHaveBeenCalled();
        // 転記素材そのものが作れないため、書けた行は 0 件
        expect(outcome.transferredRowCount).toBe(0);
      } finally {
        spy.mockRestore();
      }
    });

    test('Error インスタンス以外で reject されても文字列化して扱う', async () => {
      const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
      const deps = makeDeps(chat);
      mockedUpsertStudy.mockRejectedValue('文字列で reject');
      const outcome = await runExtraction(baseParams(), deps);

      expect(outcome.transferError).toBe('文字列で reject');
      expect(outcome.run.status).toBe('partial_failure');
    });

    test('StudyData / ResultsData の両方が失敗すると両方のエラーメッセージを 1 つの文字列にまとめる', async () => {
      const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
      const deps = makeDeps(chat);
      mockedUpsertStudy.mockRejectedValue(new Error('StudyData 失敗'));
      mockedUpsertResults.mockRejectedValue(new Error('ResultsData 失敗'));
      const outcome = await runExtraction(baseParams(), deps);

      expect(outcome.transferError).toContain('StudyData 失敗');
      expect(outcome.transferError).toContain('ResultsData 失敗');
      expect(outcome.run.status).toBe('partial_failure');
    });

    test('転記失敗時は LLMApiLog へ「転記失敗」の行を追記する', async () => {
      const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
      const deps = makeDeps(chat);
      mockedUpsertStudy.mockRejectedValue(new Error('StudyData 失敗'));
      const outcome = await runExtraction(baseParams(), deps);

      const transferLogEntry = mockedAppendLog.mock.calls
        .map(([, entry]) => entry)
        .find((entry) => entry.error?.startsWith('転記失敗'));
      expect(transferLogEntry).toMatchObject({
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        purpose: 'extract_study',
        promptRef: '',
        responseRef: '',
        tokensIn: null,
        tokensOut: null,
        latencyMs: null,
        costEstimateUsd: null,
      });
      expect(transferLogEntry).toMatchObject({
        runId: outcome.run.runId, studyId: null, section: null,
        promptVersion: null, thoughtsTokensOut: null,
      });
      expect(transferLogEntry?.error).toBe('転記失敗: StudyData 失敗');
    });

    test('転記失敗ログの書き込み自体が失敗しても完了行は書かれ run は成立する', async () => {
      const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
      const deps = makeDeps(chat);
      mockedUpsertStudy.mockRejectedValue(new Error('StudyData 失敗'));
      let callCount = 0;
      mockedAppendLog.mockImplementation(async () => {
        callCount += 1;
        if (callCount === 2) {
          // 1 回目は withLogging 経由の chat ログ。2 回目（転記失敗ログ）だけ失敗させる
          throw new Error('LLMApiLog 書き込み失敗');
        }
      });
      const outcome = await runExtraction(baseParams(), deps);

      expect(outcome.transferError).toBe('StudyData 失敗');
      expect(outcome.run.status).toBe('partial_failure');
      expect(mockedAppendRun).toHaveBeenCalledTimes(2); // running 行 + 完了行（ログ失敗で中断しない）
    });

    test('転記が成功したときは transferError が null で status は executeRun の結果のまま（回帰防止）', async () => {
      const chat = jest.fn().mockResolvedValue(AI_RESPONSE);
      const deps = makeDeps(chat);
      const outcome = await runExtraction(baseParams(), deps);

      expect(outcome.transferError).toBeNull();
      expect(outcome.run.status).toBe('done');
      expect(outcome.transferredRowCount).toBe(1); // studyRows 1 件のみ
    });
  });
});

describe('バッチ失敗のログ配線', () => {
  test('API を呼べない失敗も run・study・section を持つ警告専用行に記録する', async () => {
    const deps = makeDeps(jest.fn());
    deps.loadDocumentPages.mockRejectedValue(new Error('本文失敗'));
    const outcome = await runExtraction(baseParams(), deps);
    expect(mockedAppendLog).toHaveBeenCalledWith(
      'sid',
      expect.objectContaining({
        promptSummary: `[batch_failed] run ${outcome.run.runId}`,
        error: 'バッチ失敗（load_failed）: 本文失敗',
        purpose: 'extract_study',
        runId: outcome.run.runId,
        studyId: 'study-1',
        section: null,
        promptRef: '',
        responseRef: '',
        tokensIn: null,
        tokensOut: null,
        cachedTokensIn: null,
        thoughtsTokensOut: null,
        promptVersion: null,
        costEstimateUsd: null,
      }),
      GOOGLE,
    );
    expect(outcome.run.status).toBe('partial_failure');
  });
});
