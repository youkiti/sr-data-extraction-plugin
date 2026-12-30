import { readDocuments } from '../../../src/features/documents/documentRepository';
import * as pilotOutcomeService from '../../../src/app/services/pilotOutcomeService';
import * as schemaEnumService from '../../../src/app/services/schemaEnumService';
import { withSpreadsheetWriteLock } from '../../../src/app/services/verificationService';
import * as pendingWrites from '../../../src/app/services/pendingWrites';
import * as dashboardService from '../../../src/app/services/dashboardService';
import * as criteriaService from '../../../src/app/services/acceptanceCriteriaService';
import { confirmCriteria, emptyCriteriaDraft } from '../../../src/features/verification/acceptanceCriteria';
import { createSavingBadge } from '../../../src/app/ui/savingBadge';
import { saveConsensusQuotes } from '../../../src/app/services/adjudicationService';
// メインビュー起動配線のテスト。hashchange の発火タイミングを決定的に制御するため、
// 実 window ではなくスタブ（location / addEventListener のみ実装）を注入する
import { sendAskPaperQuestion } from '../../../src/app/services/askPaperUiService';
import { disposeAskPaperPanelCache } from '../../../src/app/views/askPaperPanel';
jest.mock('../../../src/app/services/askPaperUiService', () => ({
  sendAskPaperQuestion: jest.fn(),
}));
import { askPaperUsedStudiesStorageKey } from '../../../src/lib/storage/askPaperStore';
import { installChromeMock, type ChromeMock } from '../../setup/chrome-mock';
import { bootstrapApp, createChromeAppDeps, seedState, type AppDeps } from '../../../src/app/bootstrap';
import { BUILD_DATE } from '../../../src/build-info';
import { makeField as matrixField, makeRun as matrixRun, makeEvidence as matrixEvidence } from '../features/verification/pilotMatrixFixtures';
import { emptyPilotMatrix } from '../../../src/app/services/pilotMatrixService';
import * as reviewSetServices from '../../../src/app/services/reviewSetService';
import * as verifyServices from '../../../src/app/services/verifyService';
import * as schemaServices from '../../../src/app/services/schemaService';
import * as schemaTransferServices from '../../../src/app/services/schemaTransferService';
import { configureApiErrorLog, recordApiErrorLog } from '../../../src/lib/diagnostics/apiErrorLog';

// bootstrap → lib/pdf/loadPdf 経由で pdfjs-dist（ESM 専用）が require されるのを防ぐ
// （loadPdf 自体の挙動は tests/unit/lib/pdf/loadPdf.test.ts で検証済み）
jest.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: jest.fn(),
}));
// 費用カードのコールバック配線はサービス単体のテストから分離する。
jest.mock('../../../src/app/services/usageService', () => ({
  ...jest.requireActual('../../../src/app/services/usageService'),
  loadUsage: jest.fn(), saveBudget: jest.fn(),
}));
jest.mock('../../../src/app/services/usageExportService', () => ({
  generateUsageExport: jest.fn(), downloadUsageExport: jest.fn(),
}));
import { loadUsage, saveBudget } from '../../../src/app/services/usageService';
import { generateUsageExport, downloadUsageExport } from '../../../src/app/services/usageExportService';
import { aggregateUsage } from '../../../src/features/usage/aggregateUsage';
// 相談用ドキュメントの配線テストもサービス呼び出しの委譲だけを見る（実処理は schemaConsultDocService.test.ts）
jest.mock('../../../src/app/services/schemaConsultDocService', () => ({
  selectConsultDocVersion: jest.fn(),
  exportSchemaConsultDoc: jest.fn(),
}));
import { exportSchemaConsultDoc, selectConsultDocVersion } from '../../../src/app/services/schemaConsultDocService';
// #/export の配線テストはサービス呼び出しの委譲だけを見る（実処理は exportService.test.ts）
jest.mock('../../../src/app/services/exportService', () => ({
  loadExportData: jest.fn(),
  selectExportFormat: jest.fn(),
  setExportDraft: jest.fn(),
  requestExportGenerate: jest.fn(),
  confirmExportGenerate: jest.fn(),
  cancelExportWarning: jest.fn(),
  downloadExportResult: jest.fn(),
  changeMethodsLanguage: jest.fn(),
  changeMethodsWorkflow: jest.fn(),
  copyMethodsText: jest.fn(),
}));
import {
  cancelExportWarning,
  changeMethodsLanguage,
  changeMethodsWorkflow,
  confirmExportGenerate,
  copyMethodsText,
  downloadExportResult,
  loadExportData,
  requestExportGenerate,
  selectExportFormat,
  setExportDraft,
} from '../../../src/app/services/exportService';
// #/adjudicate（S12）の配線テストもサービス呼び出しの委譲だけを見る（実処理は adjudicationService.test.ts）
jest.mock('../../../src/app/services/adjudicationService', () => ({
  saveConsensusQuotes: jest.fn(),
  loadAdjudicateTargets: jest.fn(),
  openAdjudicateStudy: jest.fn(),
  openStudyForDiscussion: jest.fn(),
  backToAdjudicateList: jest.fn(),
  updateAdjudicateArmDraftRow: jest.fn(),
  addAdjudicateArmDraftRow: jest.fn(),
  removeAdjudicateArmDraftRow: jest.fn(),
  confirmAdjudicateArms: jest.fn(),
  acceptAllMatchingCells: jest.fn(),
  adjudicateCellChoice: jest.fn(),
  adjudicateCellCustomValue: jest.fn(),
  adjudicateCellNotReported: jest.fn(),
  skipAdjudicateCell: jest.fn(),
  unskipAdjudicateCell: jest.fn(),
  undoAdjudicateCell: jest.fn(),
  setAdjudicateArmMapping: jest.fn(),
  setAdjudicateMismatchOnlyFilter: jest.fn(),
  setAdjudicatePairSelection: jest.fn(),
  loadAgreementReport: jest.fn(),
  downloadAgreementCsv: jest.fn(),
}));
import {
  acceptAllMatchingCells,
  addAdjudicateArmDraftRow,
  adjudicateCellChoice,
  adjudicateCellCustomValue,
  adjudicateCellNotReported,
  backToAdjudicateList,
  confirmAdjudicateArms,
  downloadAgreementCsv,
  loadAdjudicateTargets,
  loadAgreementReport,
  openAdjudicateStudy,
  openStudyForDiscussion,
  removeAdjudicateArmDraftRow,
  setAdjudicateArmMapping,
  setAdjudicateMismatchOnlyFilter,
  setAdjudicatePairSelection,
  skipAdjudicateCell,
  undoAdjudicateCell,
  unskipAdjudicateCell,
  updateAdjudicateArmDraftRow,
} from '../../../src/app/services/adjudicationService';
import type { BuiltExport, ClassicExportFormat } from '../../../src/features/export/buildExport';
import { createInitialState, type AdjudicateWorking, type AppState } from '../../../src/app/store';
import type { SchemaField } from '../../../src/domain/schemaField';
import { buildRedraftDiff, defaultRedraftSelection } from '../../../src/features/schema/redraftDiff';
import type { SchemaEditorRow } from '../../../src/features/schema/types';
import { SHEET_HEADERS } from '../../../src/domain/sheetsSchema';
import { documentToRow } from '../../../src/features/documents/documentRepository';
import { CURRENT_PROJECT_STORAGE_KEY } from '../../../src/features/project/projectStore';
import { setUiLanguage } from '../../../src/lib/i18n';
import { AI_DATA_CONSENT_VERSION } from '../../../src/lib/storage/aiDataConsentStore';

interface WindowStub {
  document: Document;
  location: { hash: string };
  // hashchange を発火しない URL 正規化（syncVerifyRoute の ?doc= 書き戻し）用
  history: { replaceState: jest.Mock };
  __E2E_PRELOADED_STATE__?: Partial<AppState>;
  addEventListener: jest.Mock;
  fireHashChange(): void;
}

function createWindowStub(preloaded?: Partial<AppState>): WindowStub {
  const listeners: Record<string, EventListener[]> = {};
  const stub: WindowStub = {
    document,
    location: { hash: '' },
    // 実 history と同じく、hashchange を発火せずに location.hash だけ差し替える
    history: {
      replaceState: jest.fn((_state: unknown, _title: string, url: string) => {
        stub.location.hash = url;
      }),
    },
    __E2E_PRELOADED_STATE__: preloaded,
    addEventListener: jest.fn((type: string, handler: EventListener) => {
      (listeners[type] ??= []).push(handler);
    }),
    fireHashChange() {
      for (const handler of listeners['hashchange'] ?? []) {
        handler(new Event('hashchange'));
      }
    },
  };
  return stub;
}

const asWindow = (stub: WindowStub): Window => stub as unknown as Window;

describe('createChromeAppDeps', () => {
  test('loadApiKey はプロバイダ別に secretsStore のキーを引く', async () => {
    const chromeMock = installChromeMock();
    chromeMock.storage.local.data['secrets.geminiApiKey'] = 'g-key';
    chromeMock.storage.local.data['secrets.openRouterApiKey'] = 'or-key';
    chromeMock.storage.local.data['secrets.openAiCompatibleApiKey'] = 'custom-key';
    chromeMock.storage.local.data['secrets.anthropicApiKey'] = 'anthropic-key';
    chromeMock.storage.local.data['secrets.azureOpenAiApiKey'] = 'azure-key';
    const deps = createChromeAppDeps();
    await expect(deps.loadApiKey('gemini')).resolves.toBe('g-key');
    await expect(deps.loadApiKey('openrouter')).resolves.toBe('or-key');
    await expect(deps.loadApiKey('openai_compatible')).resolves.toBe('custom-key');
    // issue #127 PR2: 'anthropic' 未対応のまま Gemini キーへ黙ってフォールバックしていたバグの回帰防止
    await expect(deps.loadApiKey('anthropic')).resolves.toBe('anthropic-key');
    // issue #127 PR3: 'azure_openai' 未対応のまま Gemini キーへ黙ってフォールバックする回帰の防止
    // （PR2 で Anthropic に対して発生した実バグと同型）
    await expect(deps.loadApiKey('azure_openai')).resolves.toBe('azure-key');
    await expect(deps.loadApiKey('local_llm')).resolves.toBeNull();
    await expect(deps.loadLlmConnectionSettings?.()).resolves.toEqual({
      provider: null,
      openAiCompatibleEndpoint: null,
      azureOpenAiEndpoint: null,
      localLlmEndpoint: null,
    });
  });

  test('AI へ送る前の同意のゲートを必ず注入する（issue #381。未注入だと確認なしで送ってしまう）', async () => {
    const chromeMock = installChromeMock();
    chromeMock.storage.local.data.aiDataConsent = { version: AI_DATA_CONSENT_VERSION, acceptedAt: '2026-10-20T00:00:00Z' };
    const deps = createChromeAppDeps();
    expect(deps.ensureAiDataConsent).toBeDefined();
    await expect(deps.ensureAiDataConsent?.('gemini')).resolves.toBe(true);
  });
});

const APP_TEMPLATE = `
  <div class="app">
    <header class="app__header">
      <button id="app-title" type="button">SR データ抽出</button>
      <p id="app-status">読み込み中…</p>
      <a id="app-open-popup" href="../popup/popup.html" hidden>プロジェクト選択を開く</a>
      <a id="app-open-options" href="#/options" aria-label="設定を開く">⚙</a>
      <p id="app-context" aria-live="polite">起動中</p>
    </header>
    <ul id="app-nav"></ul>
    <section id="app-content"></section>
  </div>
`;

function toastTexts(): string[] {
  return Array.from(document.querySelectorAll('.toast')).map((node) => node.textContent ?? '');
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const adjudicateRefreshCases = ['#/adjudicate', '#/dashboard'].flatMap((route) =>
  ['decision', 'arms', 'instance'].map((action) => ({ route, action })),
);

async function expectAdjudicateRefresh(stub: WindowStub, deps: AppDeps, route: string): Promise<void> {
  let finishFirst!: () => void;
  let finishLast!: () => void;
  const first = pendingWrites.trackPendingWrite(() => new Promise<void>((resolve) => { finishFirst = resolve; }));
  const last = pendingWrites.trackPendingWrite(() => new Promise<void>((resolve) => { finishLast = resolve; }));
  const subscribe = pendingWrites.subscribePendingWrites;
  const unsubscribe = jest.fn();
  const subscription = jest.spyOn(pendingWrites, 'subscribePendingWrites').mockImplementation((listener) => {
    const dispose = subscribe(listener);
    return () => { unsubscribe(); dispose(); };
  });
  jest.mocked(loadAdjudicateTargets).mockClear();
  stub.location.hash = route;
  stub.fireHashChange();
  await flush();
  expect(loadAdjudicateTargets).not.toHaveBeenCalled();
  expect(subscription).toHaveBeenCalledTimes(1);
  finishFirst();
  await first;
  await flush();
  expect(loadAdjudicateTargets).not.toHaveBeenCalled();
  finishLast();
  await last;
  await flush();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  subscription.mockRestore();
  expect(loadAdjudicateTargets).toHaveBeenCalledTimes(1);
  expect(loadAdjudicateTargets).toHaveBeenLastCalledWith(expect.anything(), deps, { force: true });

  // 読み直した印は解除され、次の入場では通常のキャッシュを使う。
  stub.location.hash = '#/home';
  stub.fireHashChange();
  stub.location.hash = route;
  stub.fireHashChange();
  await flush();
  expect(loadAdjudicateTargets).toHaveBeenCalledTimes(2);
  expect(loadAdjudicateTargets).toHaveBeenLastCalledWith(expect.anything(), deps);
}


const PROJECT = {
  projectId: 'p1',
  spreadsheetId: 'sheet-1',
  driveFolderId: 'folder-1',
  name: 'テスト SR',
};

/** 起動時の進捗カウント読込（batchGet）を発火させないための注入（読込済み扱い） */
const COUNTS_LOADED = { countsLoaded: true } as AppState['home'];

/** Documents タブ 1 行分（SHEET_HEADERS.Documents の列順。v0.10: study_id + document_role） */
const DOC_ROW = [
  'doc-1',
  'study-1',
  'article',
  'drive-1',
  'src-1',
  'smith2020.pdf',
  '',
  '',
  'https://drive.google.com/file/d/txt-1/view',
  'ok',
  '10',
  '20000',
  '2026-07-02T00:00:00Z',
  'tester@example.com',
  '',
];

/** Studies タブ 1 行分（SHEET_HEADERS.Studies の列順。v0.10 新設） */
const STUDY_ROW = ['study-1', 'Smith 2020', '', '2026-07-02T00:00:00Z', 'tester@example.com', ''];

function schemaBatch(url: string, tabs: Record<string, string[][]>) {
  return { valueRanges: new URL(url).searchParams.getAll('ranges').map((range) => {
    const [name, cells] = range.split('!');
    const rows = tabs[name!] ?? [];
    if (cells === 'A2:A') return { values: rows.slice(1).map((row) => row.slice(0, 1)) };
    return { values: cells === '1:1' ? rows.slice(0, 1) : rows };
  }) };
}

/** Sheets API を values 応答で偽装した AppDeps（Picker / PDF は使う直前で失敗させる） */
function createFakeDeps(values: string[][]): { deps: AppDeps; fetchMock: jest.Mock } {
  const fetchMock = jest.fn(async (input: RequestInfo | URL) => ({
    ok: true,
    json: async () => String(input).includes('values:batchGet') && decodeURIComponent(String(input)).includes('Decisions!1:1')
      ? { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] }
      : String(input).includes('values:batchGet') && String(input).includes('SchemaVersions')
        ? schemaBatch(String(input), { SchemaVersions: values }) : { values },
    text: async () => '',
  }));
  const deps: AppDeps = {
    google: {
      fetch: fetchMock as unknown as typeof fetch,
      getAccessToken: async () => 'token',
    },
    profile: {
      getProfileUserInfo: async () => ({ email: 'tester@example.com', id: 'uid' }),
    },
    picker: {
      getAccessToken: async () => {
        throw new Error('picker offline');
      },
      extensionId: 'ext',
      pickerPageUrl: 'https://example.com/picker.html',
      createTab: jest.fn(),
      removeTab: jest.fn(),
      addExternalMessageListener: jest.fn(() => () => undefined),
      addTabRemovedListener: jest.fn(() => () => undefined),
    },
    extractPdfPages: jest.fn(),
    loadPdf: async () => {
      throw new Error('pdf not available in test');
    },
    extractDocxText: async () => {
      throw new Error('docx not available in test');
    },
    loadApiKey: async () => null,
    buildProvider: () => {
      throw new Error('llm not available in test');
    },
  };
  return { deps, fetchMock };
}

/** タブ名でルーティングする fetch モック（複数タブを読む画面用。GET は /values/{tab} を照合） */
function createTabRoutingDeps(tabValues: Record<string, string[][]>): {
  deps: AppDeps;
  fetchMock: jest.Mock;
} {
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = decodeURIComponent(String(input));
    const method = init?.method ?? 'GET';
    let json: unknown = {};
    if (method === 'GET' && url.includes('values:batchGet') && url.includes('Decisions!1:1')) {
      json = { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] };
    } else if (method === 'GET' && url.includes('values:batchGet') && url.includes('SchemaVersions')) {
      json = schemaBatch(url, tabValues);
    } else if (method === 'GET' && url.includes('/values/')) {
      const tab = Object.keys(tabValues).find((name) => url.includes(`/values/${name}`));
      json = { values: tab === undefined ? [] : tabValues[tab] };
    }
    return { ok: true, status: 200, json: async () => json, text: async () => '' };
  });
  const { deps } = createFakeDeps([]);
  deps.google = { fetch: fetchMock as unknown as typeof fetch, getAccessToken: async () => 'token' };
  return { deps, fetchMock };
}

describe('seedState', () => {
  let chromeMock: ChromeMock;

  beforeEach(() => {
    chromeMock = installChromeMock();
  });

  test('ストレージ・注入なしなら初期状態', async () => {
    const state = await seedState(asWindow(createWindowStub()));
    expect(state.currentProject).toBeNull();
    expect(state.counts.documents).toBe(0);
  });

  test('質問用モデルをOptionsから読み込み、会話sliceの部分注入もマージする', async () => {
    chromeMock.storage.local.data['settings.defaultModel'] = 'options-model';
    const state = await seedState(
      asWindow(createWindowStub({ askPaper: { error: 'テスト' } as AppState['askPaper'] })),
    );
    expect(state.askPaper).toEqual({
      conversations: {},
      usedStudyIds: [],
      sending: false,
      error: 'テスト',
      model: 'options-model',
    });
  });
  test('chrome.storage.local の currentProject を読み込む', async () => {
    const project = { projectId: 'p1', spreadsheetId: 's1', driveFolderId: 'f1', name: '保存済みプロジェクト' };
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = project;
    const state = await seedState(asWindow(createWindowStub()));
    expect(state.currentProject).toEqual(project);
  });

  test('E2E seam: __E2E_PRELOADED_STATE__ をシードへ上書きマージする', async () => {
    const stub = createWindowStub({
      currentProject: { projectId: 'pe', spreadsheetId: 'e2e', driveFolderId: 'fe', name: 'E2E プロジェクト' },
      counts: { documents: 4 } as AppState['counts'],
    });
    const state = await seedState(asWindow(stub));
    expect(state.currentProject?.name).toBe('E2E プロジェクト');
    expect(state.counts.documents).toBe(4);
    expect(state.counts.evidenceRows).toBe(0); // 未指定カウントは既定値を維持
  });

  test('E2E seam: counts なしの注入でも既定カウントを維持する', async () => {
    const stub = createWindowStub({
      currentProject: { projectId: 'pe', spreadsheetId: 'e2e', driveFolderId: 'fe', name: 'E2E プロジェクト' },
    });
    const state = await seedState(asWindow(stub));
    expect(state.counts.documents).toBe(0);
  });

  test('E2E seam: counts 注入で home.countsLoaded が立つ（起動時の Sheets 読込を抑止）', async () => {
    const withCounts = await seedState(
      asWindow(createWindowStub({ counts: { documents: 4 } as AppState['counts'] })),
    );
    expect(withCounts.home.countsLoaded).toBe(true);

    const withoutCounts = await seedState(asWindow(createWindowStub({})));
    expect(withoutCounts.home.countsLoaded).toBe(false);
  });

  test('E2E seam: home スライスも部分注入でマージする（counts 併用時の明示指定が勝つ）', async () => {
    const stub = createWindowStub({
      counts: { documents: 4 } as AppState['counts'],
      home: { countsLoaded: false, countsError: '注入エラー' } as AppState['home'],
    });
    const state = await seedState(asWindow(stub));
    expect(state.home.countsLoaded).toBe(false);
    expect(state.home.countsError).toBe('注入エラー');
    expect(state.home.countsLoading).toBe(false); // 未指定フィールドは既定値
  });

  test('E2E seam: documents スライスも部分注入でマージする', async () => {
    const stub = createWindowStub({
      documents: { records: [], importing: true } as unknown as AppState['documents'],
    });
    const state = await seedState(asWindow(stub));
    expect(state.documents.records).toEqual([]);
    expect(state.documents.importing).toBe(true);
    expect(state.documents.loading).toBe(false); // 未指定フィールドは既定値
  });

  test('E2E seam: protocol スライスも部分注入でマージする', async () => {
    const stub = createWindowStub({
      protocol: { records: [], editing: true } as unknown as AppState['protocol'],
    });
    const state = await seedState(asWindow(stub));
    expect(state.protocol.records).toEqual([]);
    expect(state.protocol.editing).toBe(true);
    expect(state.protocol.saving).toBe(false); // 未指定フィールドは既定値
  });

  test('E2E seam: schema スライスも部分注入でマージする', async () => {
    const stub = createWindowStub({
      schema: { versions: [], model: 'gemini-test' } as unknown as AppState['schema'],
    });
    const state = await seedState(asWindow(stub));
    expect(state.schema.versions).toEqual([]);
    expect(state.schema.model).toBe('gemini-test');
    expect(state.schema.drafting).toBe(false); // 未指定フィールドは既定値
  });

  test('E2E seam: dashboard スライスも部分注入でマージする', async () => {
    const stub = createWindowStub({
      dashboard: { loadError: '注入エラー' } as unknown as AppState['dashboard'],
    });
    const state = await seedState(asWindow(stub));
    expect(state.dashboard.loadError).toBe('注入エラー');
    expect(state.dashboard.loading).toBe(false); // 未指定フィールドは既定値
  });

  test('E2E seam: export スライスも部分注入でマージする', async () => {
    const stub = createWindowStub({
      export: { loadError: '注入エラー' } as unknown as AppState['export'],
    });
    const state = await seedState(asWindow(stub));
    expect(state.export.loadError).toBe('注入エラー');
    expect(state.export.format).toBe('study_wide'); // 未指定フィールドは既定値
  });

  // 接続方式 override（issue #191 レビュー対応）: 起動時に chrome.storage.local から
  // 保存済み接続方式を 1 回だけ読み込み、AppState.llmProviderOverride へ反映する
  describe('llmProviderOverride', () => {
    test('未保存なら null（従来どおりモデル名推定に従う）', async () => {
      const state = await seedState(asWindow(createWindowStub()));
      expect(state.llmProviderOverride).toBeNull();
    });

    test('chrome.storage.local の保存済み接続方式を読み込む', async () => {
      chromeMock.storage.local.data['settings.llmProvider'] = 'openai_compatible';
      const state = await seedState(asWindow(createWindowStub()));
      expect(state.llmProviderOverride).toBe('openai_compatible');
    });

    test('E2E seam: __E2E_PRELOADED_STATE__ の明示注入が優先される', async () => {
      chromeMock.storage.local.data['settings.llmProvider'] = 'openai_compatible';
      const stub = createWindowStub({ llmProviderOverride: 'gemini' });
      const state = await seedState(asWindow(stub));
      expect(state.llmProviderOverride).toBe('gemini');
    });
  });
});

describe('bootstrapApp', () => {
  test('起動時の取得単価を読み込み、単価だけの変更通知でも再読込する', async () => {
    const chromeMock = installChromeMock();
    const source = { addListener: jest.fn(), removeListener: jest.fn() };
    Object.assign(chromeMock.storage, { onChanged: source });
    const pricing = { openrouter: { custom: { inputPerMillion: 0.1, outputPerMillion: 0.4 } } };
    chromeMock.storage.local.data['settings.fetchedModelPricing'] = pricing;
    const { deps } = createFakeDeps([]);
    const store = (await bootstrapApp(asWindow(createWindowStub()), deps))!;
    expect(store.getState().fetchedModelPricing).toEqual(pricing);
    chromeMock.storage.local.data['settings.fetchedModelPricing'] = {};
    source.addListener.mock.calls[0]![0]({ 'settings.fetchedModelPricing': { newValue: {} } }, 'local');
    await flush();
    expect(store.getState().fetchedModelPricing).toEqual({});
  });

  test('storage の擬似イベントで接続方式と取得済みモデルを store に反映する', async () => {
    const chromeMock = installChromeMock();
    const source = { addListener: jest.fn(), removeListener: jest.fn() };
    Object.assign(chromeMock.storage, { onChanged: source });
    const stub = createWindowStub();
    const { deps } = createFakeDeps([]);
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    expect(store.getState().llmProviderOverride).toBeNull();
    expect(store.getState().fetchedModelIds).toEqual({});
    const onChanged = source.addListener.mock.calls[0]![0];
    chromeMock.storage.local.data['settings.llmProvider'] = 'anthropic';
    onChanged({ 'settings.llmProvider': { newValue: 'anthropic' } }, 'local');
    await flush();
    expect(store.getState().llmProviderOverride).toBe('anthropic');
    chromeMock.storage.local.data['settings.fetchedModelIds'] = { anthropic: ['custom'] };
    onChanged({ 'settings.fetchedModelIds': { newValue: { anthropic: ['custom'] } } }, 'local');
    await flush();
    expect(store.getState().fetchedModelIds).toEqual({ anthropic: ['custom'] });
  });

  test('未決着の書き込みだけで離脱確認し、バッジを再描画せず更新する', async () => {
    const state = createInitialState();
    state.verify.queuedDecisions = 3;
    state.adjudicate.queuedWrites = 2;
    const stub = createWindowStub(state);
    const { deps } = createFakeDeps([]);
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    const handlers = stub.addEventListener.mock.calls.filter(([type]) => type === 'beforeunload');
    expect(handlers).toHaveLength(1);
    const handler = handlers[0]![1] as (event: BeforeUnloadEvent) => void;
    const fire = () => {
      const event = { preventDefault: jest.fn(), returnValue: '' };
      handler(event as unknown as BeforeUnloadEvent);
      return event;
    };
    expect(fire()).toEqual({ preventDefault: expect.any(Function), returnValue: '' });
    expect(fire().preventDefault).not.toHaveBeenCalled();
    const badge = createSavingBadge('verify-saving');
    document.body.append(badge);
    const updated = jest.fn();
    const unsubscribe = store.subscribe(updated);
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    const write = withSpreadsheetWriteLock('unload-test', () => promise);
    const during = fire();
    expect(during.preventDefault).toHaveBeenCalledTimes(1);
    expect(during.returnValue).not.toBe('');
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('保存中（1 件）');
    resolve();
    await write;
    expect(fire().preventDefault).not.toHaveBeenCalled();
    expect(fire().returnValue).toBe('');
    expect(badge.hidden).toBe(true);
    expect(document.getElementById('verify-saving')).toBe(badge);
    expect(updated).not.toHaveBeenCalled();
    unsubscribe();
  });
  test('合格基準の入力・確認・取消・結果計算・再読込を配線する', async () => {
    const load = jest.spyOn(criteriaService, 'loadCriteria').mockResolvedValue();
    const change = jest.spyOn(criteriaService, 'changeCriteriaDraft').mockImplementation(() => undefined);
    const save = jest.spyOn(criteriaService, 'saveCriteria').mockResolvedValue();
    const cancel = jest.spyOn(criteriaService, 'cancelCriteriaConfirmation').mockImplementation(() => undefined);
    const calculate = jest.spyOn(criteriaService, 'calculateCriteria').mockResolvedValue();
    try {
      const state = createInitialState();
      state.currentProject = PROJECT;
      state.role.role = 'owner';
      state.home.countsLoaded = true;
      state.protocol.records = [];
      state.documents.records = [];
      state.documents.studies = [];
      state.counts = { ...state.counts, documents: 1, schemaVersions: 1, protocolVersions: 1 };
      state.schema.versions = [];
      state.schema.currentFields = [matrixField()];
      const draft = { ...emptyCriteriaDraft(), min_accuracy: '90' };
      state.pilot.criteria = { ...criteriaService.emptyCriteriaState(), draft, confirming: true, error: 'retry',
        versions: [confirmCriteria(draft, [], 'owner@example.com', '2026-11-07T00:00:00Z', 0)] };
      state.pilot.history = [];
      state.pilot.historyInitialized = true;
      const stub = createWindowStub(state);
      const { deps } = createFakeDeps([]);
      const store = (await bootstrapApp(asWindow(stub), deps))!;
      stub.location.hash = '#/pilot';
      stub.fireHashChange();
      await flush();
      const input = document.getElementById('pilot-criteria-min_accuracy') as HTMLInputElement;
      input.value = '95';
      input.dispatchEvent(new Event('input'));
      for (const id of ['confirm', 'save', 'cancel', 'calculate', 'reload']) {
        (document.getElementById(`pilot-criteria-${id}`) as HTMLButtonElement).click();
      }
      expect(change).toHaveBeenCalledWith(store, expect.objectContaining({ min_accuracy: '95' }));
      expect(save).toHaveBeenCalledWith(store, deps, false);
      expect(save).toHaveBeenCalledWith(store, deps, true);
      expect(cancel).toHaveBeenCalledWith(store);
      expect(calculate).toHaveBeenCalledWith(store, deps);
      expect(load).toHaveBeenCalledWith(store, deps);
    } finally {
      load.mockRestore();
      change.mockRestore();
      save.mockRestore();
      cancel.mockRestore();
      calculate.mockRestore();
    }
  });

  test('パイロットの並べ替え・再試行と項目編集クエリを配線する', async () => {
    const state = createInitialState();
    state.currentProject = PROJECT;
    state.role.role = 'owner';
    state.home.countsLoaded = true;
    state.protocol.records = [];
    state.documents.records = [];
    state.documents.studies = [];
    state.counts = { ...state.counts, documents: 1, schemaVersions: 1, protocolVersions: 1 };
    state.schema.versions = [];
    state.schema.currentFields = [matrixField()];
    state.pilot = { ...state.pilot, run: matrixRun(), runFields: [matrixField()], evidence: [matrixEvidence()],
      history: [], historyInitialized: true, matrix: { ...emptyPilotMatrix(), runId: 'run-1' } };
    const stub = createWindowStub(state);
    const { deps } = createFakeDeps([]);
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    stub.location.hash = '#/pilot'; stub.fireHashChange(); await flush();
    (document.getElementById('pilot-matrix-sort') as HTMLButtonElement).click();
    expect(store.getState().pilot.matrix?.sortByMisses).toBe(true);
    const oldSort = document.getElementById('pilot-matrix-sort') as HTMLButtonElement;
    store.setState({ pilot: { ...store.getState().pilot, matrix: undefined } });
    oldSort.click();
    expect(store.getState().pilot.matrix?.sortByMisses).toBe(true);
    store.setState({ pilot: { ...store.getState().pilot, matrix: { ...emptyPilotMatrix(), error: 'error' } } });
    (document.getElementById('pilot-matrix-retry') as HTMLButtonElement).click(); await flush();
    expect(document.getElementById('pilot-matrix-error')).not.toBeNull();
    stub.location.hash = '#/schema?field=f-1'; stub.fireHashChange(); await flush();
    expect(store.getState().schema.pilotFieldId).toBe('f-1');
    expect(document.activeElement?.getAttribute('data-schema-field')).toBe('f-1');
    stub.fireHashChange(); await flush();
    expect(document.activeElement?.getAttribute('data-schema-field')).toBe('f-1');
    stub.location.hash = '#/schema?field=missing'; stub.fireHashChange(); await flush();
    expect(store.getState().schema.pilotFieldId).toBeNull();
    stub.location.hash = '#/schema?field=f-1'; stub.fireHashChange();
    stub.location.hash = '#/home'; stub.fireHashChange(); await flush();
    expect(store.getState().schema.pilotFieldId).toBeNull();
  });
  beforeEach(() => {
    installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
  });

  test('必須要素が欠けている場合は null を返して何もしない', async () => {
    document.body.innerHTML = '<p>壊れた DOM</p>';
    await expect(bootstrapApp(asWindow(createWindowStub()))).resolves.toBeNull();
  });

  test('アプリ名の下にビルド日を表示する', async () => {
    const buildDateEl = document.createElement('p');
    buildDateEl.id = 'app-build-date';
    document.querySelector('.app__header')?.appendChild(buildDateEl);
    await bootstrapApp(asWindow(createWindowStub()));
    expect(document.getElementById('app-build-date')?.textContent).toBe(`build ${BUILD_DATE}`);
  });

  test('ヘッダーのアプリ名に dev サフィックスを付ける（jest は dev ビルド相当）', async () => {
    await bootstrapApp(asWindow(createWindowStub()));
    expect(document.getElementById('app-title')?.textContent).toBe('SR データ抽出 (dev)');
  });

  test('プロジェクト未選択（状態 A）: 未選択メッセージ + プロジェクト選択ページへの同一タブ導線', async () => {
    await bootstrapApp(asWindow(createWindowStub()));
    expect(document.getElementById('app-status')?.textContent).toContain(
      'プロジェクトが選択されていません',
    );
    const openPopup = document.getElementById('app-open-popup') as HTMLAnchorElement;
    expect(openPopup.hidden).toBe(false);
    // 同一タブ遷移のアンカー（新規タブは開かない）
    expect(openPopup.getAttribute('href')).toBe('../popup/popup.html');
  });

  test('プロジェクト選択済み: ヘッダのプロジェクト名がプロジェクト選択ページへのリンクになり、未選択導線は隠す', async () => {
    await bootstrapApp(
      asWindow(createWindowStub({ currentProject: { projectId: 'p1', spreadsheetId: 's1', driveFolderId: 'f1', name: '肺炎 SR' } })),
    );
    expect(document.getElementById('app-status')?.textContent).toBe('プロジェクト: 肺炎 SR');
    // プロジェクト名自体が同一タブ遷移のアンカー
    const statusLink = document.querySelector('#app-status a') as HTMLAnchorElement;
    expect(statusLink.getAttribute('href')).toBe('../popup/popup.html');
    expect(statusLink.title).toBe('別のプロジェクトを開く');
    expect((document.getElementById('app-open-popup') as HTMLAnchorElement).hidden).toBe(true);
  });

  test('初期表示は #/home（サイドバー 10 項目 + aria-current + スクリーンリーダ通知）', async () => {
    await bootstrapApp(asWindow(createWindowStub()));
    expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
    expect(document.getElementById('app-context')?.textContent).toBe('Home 画面を表示しています');
    const links = document.querySelectorAll('#app-nav a');
    expect(links).toHaveLength(10);
    expect(document.querySelector('#app-nav a[aria-current="page"]')?.getAttribute('href')).toBe(
      '#/home',
    );
  });

  test('表示言語: 保存値 en で起動すると en で描画し、切替で即時再描画する（issue #93）', async () => {
    const mock = installChromeMock();
    mock.storage.local.data['settings.uiLanguage'] = 'en';
    try {
      await bootstrapApp(asWindow(createWindowStub()));
      // <html lang> / タイトル / ヘッダ / ナビ / ルート内容 / スクリーンリーダ通知が en
      expect(document.documentElement.lang).toBe('en');
      expect(document.title).toBe('SR Data Extraction Plugin — Main view (dev)');
      expect(document.getElementById('app-status')?.textContent).toContain('No project selected');
      expect(document.getElementById('app-context')?.textContent).toBe('Showing the Home screen');
      expect(document.getElementById('app-content')?.textContent).toContain('Project overview');
      const labels = Array.from(document.querySelectorAll('#app-nav a')).map(
        (link) => link.textContent,
      );
      expect(labels).toContain('Table design');

      // 切替（Options の #ui-language 相当 = setUiLanguage）: リロード不要で ja へ即時再描画
      setUiLanguage('ja');
      expect(document.documentElement.lang).toBe('ja');
      expect(document.getElementById('app-context')?.textContent).toBe('Home 画面を表示しています');
      expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
      expect(
        Array.from(document.querySelectorAll('#app-nav a')).map((link) => link.textContent),
      ).toContain('表のデザイン');
    } finally {
      setUiLanguage('ja');
    }
  });

  test('ガード未充足のステップはディム表示され、クリックでトースト案内（状態 B）', async () => {
    const stub = createWindowStub();
    await bootstrapApp(asWindow(stub));
    const schemaLink = document.querySelector('#app-nav a[href="#/schema"]') as HTMLAnchorElement;
    expect(schemaLink.getAttribute('aria-disabled')).toBe('true');
    expect(schemaLink.classList.contains('app__nav-link--dimmed')).toBe(true);

    schemaLink.click();
    expect(toastTexts()).toContain('プロトコルを先に入力してください');
    expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
  });

  test('ガード充足済みのルートへ hashchange で遷移する', async () => {
    const stub = createWindowStub();
    await bootstrapApp(asWindow(stub));
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    expect(document.getElementById('app-content')?.textContent).toContain('文献取り込み');
    expect(document.getElementById('app-context')?.textContent).toBe(
      '文献取り込み 画面を表示しています',
    );
    expect(document.querySelector('#app-nav a[aria-current="page"]')?.getAttribute('href')).toBe(
      '#/documents',
    );
  });

  test('設定ルート #/options はサイドバー外だがアプリ内（同一タブ）で表示できる', async () => {
    const stub = createWindowStub();
    await bootstrapApp(asWindow(stub));
    stub.location.hash = '#/options';
    stub.fireHashChange();
    // 設定画面がコンテンツ領域に組み上がる（別ページ・別タブへ飛ばさない）
    expect(document.getElementById('app-content')?.querySelector('#gemini-api-key')).not.toBeNull();
    expect(document.getElementById('app-context')?.textContent).toBe('設定 画面を表示しています');
    // ステップナビは 10 項目のまま（設定はナビに出さない）
    expect(document.querySelectorAll('#app-nav a')).toHaveLength(10);
    // 戻る導線は #/home へのハッシュリンク（直前ルートの記録が無いため）
    expect(
      document.querySelector('#app-content .settings__back')?.getAttribute('href'),
    ).toBe('#/home');
    // 「アプリを開く」はスタンドアロン options.html 専用の導線（アプリ内には出さない）
    expect(document.getElementById('options-open-app')).toBeNull();
  });

  test('#/options への遷移は直前ルートを記録し、戻る導線がそこへ向く（B. 設定画面の「戻る」改善）', async () => {
    const stub = createWindowStub();
    await bootstrapApp(asWindow(stub));
    // #/home → #/documents → #/options と遷移すると、記録されるのは直前の #/documents
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    stub.location.hash = '#/options';
    stub.fireHashChange();
    expect(
      document.querySelector('#app-content .settings__back')?.getAttribute('href'),
    ).toBe('#/documents');
    expect(document.querySelector('#app-content .settings__back')?.textContent).toBe(
      '← 前の画面へ戻る',
    );

    // #/options 表示中の再描画（別スライスの更新）では記録が上書きされない
    stub.fireHashChange();
    expect(
      document.querySelector('#app-content .settings__back')?.getAttribute('href'),
    ).toBe('#/documents');
  });

  test('ガード未充足ルートへの直接遷移はトースト + 直前ルートへ戻す', async () => {
    const stub = createWindowStub();
    await bootstrapApp(asWindow(stub));
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    // #/verify の入場ガードは Evidence 起点から「確定スキーマ + 取り込み済み文献」起点へ変更
    // （AI 抽出が全滅した study も検証画面で人手入力できるようにするため）
    expect(
      toastTexts().some((text) => text.includes('確定済みの表のデザインと取り込み済み文献')),
    ).toBe(true);
    expect(stub.location.hash).toBe('#/home');
    expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
  });

  test('#/extract はパイロット未実施でも遷移を許可し警告トーストを出す', async () => {
    const stub = createWindowStub({ counts: { schemaVersions: 1 } as AppState['counts'] });
    await bootstrapApp(asWindow(stub));
    stub.location.hash = '#/extract';
    stub.fireHashChange();
    expect(document.getElementById('app-content')?.textContent).toContain('一括抽出');
    expect(toastTexts()).toContain('パイロット抽出を推奨します');
  });

  test('タイトルクリックで #/home へ戻る', async () => {
    const stub = createWindowStub();
    await bootstrapApp(asWindow(stub));
    stub.location.hash = '#/documents';
    stub.fireHashChange();

    (document.getElementById('app-title') as HTMLButtonElement).click();
    expect(stub.location.hash).toBe('#/home');
    stub.fireHashChange();
    expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
  });

  test('#/documents 入場で一覧を読み込む（0 件 → 空状態表示）', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps, fetchMock } = createTabRoutingDeps({
      Documents: [[...SHEET_HEADERS.Documents]],
      Studies: [[...SHEET_HEADERS.Studies]],
      ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns]],
    });
    await bootstrapApp(asWindow(stub), deps);

    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    // loadDocuments は Documents / Studies / ExtractionRuns を読む（v0.10）
    expect(fetchMock).toHaveBeenCalled();
    expect(document.getElementById('documents-empty')).not.toBeNull();
  });

  test('#/documents の再読み込みボタンで強制再取得する', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const tabs = {
      Documents: [[...SHEET_HEADERS.Documents], DOC_ROW],
      Studies: [[...SHEET_HEADERS.Studies], STUDY_ROW],
      ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns]],
    };
    const { deps, fetchMock } = createTabRoutingDeps(tabs);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();
    expect(document.querySelectorAll('.documents__study-group')).toHaveLength(1);

    const before = fetchMock.mock.calls.length;
    (document.getElementById('documents-reload') as HTMLButtonElement).click();
    await flush();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(before);
  });

  test('#/documents の取り込みボタンは Picker 起動失敗をトーストで案内する', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    (document.getElementById('documents-import') as HTMLButtonElement).click();
    await flush();
    expect(toastTexts()).toContain('Drive Picker を開けませんでした: picker offline');
  });

  test('#/documents のページ入力は再描画後も値とフォーカスを保つ', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();
    store.setState({
      documents: {
        ...store.getState().documents,
        importing: true,
        pageRangeDialog: { rows: [{ key: 'a', filename: 'a.pdf', total: 21, mode: 'pages', input: '', error: null }] },
      },
    });
    const input = document.getElementById('page-range-0-input') as HTMLInputElement;
    input.focus();
    input.value = '1-2';
    input.dispatchEvent(new Event('input'));
    await flush();
    expect(store.getState().documents.pageRangeDialog?.rows[0]?.input).toBe('1-2');
    expect(document.activeElement).toBe(document.getElementById('page-range-0-input'));
  });

  test('#/documents のローカルファイル入力は importFromFiles へ配線されている（非 PDF 除外のトースト経路）', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    const input = document.getElementById('documents-file-input') as HTMLInputElement;
    const file = new File(['x'], 'notes.txt', { type: 'text/plain' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    await flush();
    expect(toastTexts()).toContain('PDF ファイルが選択されていません');
  });

  test('#/documents の study_label 編集が保存まで配線されている', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps, fetchMock } = createTabRoutingDeps({
      Documents: [[...SHEET_HEADERS.Documents], DOC_ROW],
      Studies: [[...SHEET_HEADERS.Studies], STUDY_ROW],
      ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns]],
    });
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    const before = fetchMock.mock.calls.length;
    const input = document.querySelector('.documents__label-input') as HTMLInputElement;
    input.value = 'Smith 2020a';
    input.dispatchEvent(new Event('change'));
    await flush();

    // updateStudy = 検証用 Studies GET + 行 PUT の 2 呼び出しが追加される（Studies 行の上書き）
    expect(fetchMock.mock.calls.length).toBeGreaterThan(before);
    expect(toastTexts()).toContain('study_label を保存しました');
    expect(
      (document.querySelector('.documents__label-input') as HTMLInputElement).value,
    ).toBe('Smith 2020a');
  });

  test('一覧からページ指定を開くと入力にフォーカスし、キャンセルで閉じる', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps } = createTabRoutingDeps({
      Documents: [[...SHEET_HEADERS.Documents], DOC_ROW.map((value, i) => i === 10 ? '3' : value)],
      Studies: [[...SHEET_HEADERS.Studies], STUDY_ROW],
      ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns]],
    });
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();
    document.querySelector<HTMLButtonElement>('.documents__respecify-doc')!.click();
    expect(document.activeElement?.id).toBe('respecify-input');
    document.querySelector<HTMLButtonElement>('#respecify-cancel')!.click();
    expect(document.getElementById('respecify-dialog')).toBeNull();
  });

  test('#/documents のグルーピング操作（role / registration / 統合 / 候補）が配線されている', async () => {
    const study1 = { studyId: 'study-1', reviewSet: null, studyLabel: 'Smith 2020', registrationId: 'NCT01234567', createdAt: 't', createdBy: 'e', note: null };
    const study2 = { studyId: 'study-2', reviewSet: null, studyLabel: 'Jones 2021', registrationId: 'NCT01234567', createdAt: 't', createdBy: 'e', note: null };
    const doc1 = { documentId: 'doc-1', studyId: 'study-1', documentRole: 'article' as const, driveFileId: 'd1', sourceFileId: 's1', filename: 'a.pdf', pmid: null, doi: null, textRef: 't1', textStatus: 'ok' as const, pageCount: 1, charCount: 1, importedAt: 't', importedBy: 'e', note: null };
    const doc2 = { ...doc1, documentId: 'doc-2', studyId: 'study-2', filename: 'b.pdf' };
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      documents: {
        records: [doc1, doc2],
        studies: [study1, study2],
        extractedStudyIds: [],
        ignoredCandidateKeys: [],
        loading: false,
        loadError: null,
        importing: false,
        importRows: [],
        selectedStudyIds: [],
        mergeDialog: null,
        merging: false,
        mergeError: null,
      },
    } as unknown as Partial<AppState>);
    const DOC_ROW_2 = ['doc-2', 'study-2', 'article', 'd2', 's2', 'b.pdf', '', '', 't2', 'ok', '1', '1', 't', 'e', ''];
    const STUDY_ROW_2 = ['study-2', 'Jones 2021', 'NCT01234567', 't', 'e', ''];
    const { deps } = createTabRoutingDeps({
      Documents: [[...SHEET_HEADERS.Documents], DOC_ROW, DOC_ROW_2],
      Studies: [[...SHEET_HEADERS.Studies], STUDY_ROW, STUDY_ROW_2],
      ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns]],
    });
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    // 候補バナー → 統合ダイアログ（onOpenMergeCandidate）→ label / registration 入力 → キャンセル
    (document.querySelector('.documents__candidate-merge') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('merge-dialog')).not.toBeNull();
    const label = document.getElementById('merge-label') as HTMLInputElement;
    label.value = '統合ラベル';
    label.dispatchEvent(new Event('input'));
    const reg = document.getElementById('merge-registration') as HTMLInputElement;
    reg.value = 'NCT01234567';
    reg.dispatchEvent(new Event('input'));
    (document.getElementById('merge-cancel') as HTMLButtonElement).click();
    await flush();
    expect(store?.getState().documents.mergeDialog).toBeNull();

    // 候補の無視（onIgnoreCandidate）→ バナーが消える
    (document.querySelector('.documents__candidate-ignore') as HTMLButtonElement).click();
    await flush();
    expect(store?.getState().documents.ignoredCandidateKeys).toEqual(['study-1|study-2']);
    expect(document.querySelector('.documents__candidate')).toBeNull();

    // document_role 変更（onSaveDocumentRole）
    const roleSelect = document.querySelector('.documents__role-select') as HTMLSelectElement;
    roleSelect.value = 'registration';
    roleSelect.dispatchEvent(new Event('change'));
    await flush();

    // registration_id 編集（onSaveRegistrationId）
    const regInput = document.querySelector('.documents__registration-input') as HTMLInputElement;
    regInput.value = 'ISRCTN12345678';
    regInput.dispatchEvent(new Event('change'));
    await flush();

    // study を 2 件選択（onToggleStudySelection）→ 統合ボタン（onOpenMerge）→ 確定（onConfirmMerge）。
    // setState ごとに再描画されるためチェックボックスは毎回引き直す
    (document.querySelectorAll('.documents__study-check')[0] as HTMLInputElement).click();
    (document.querySelectorAll('.documents__study-check')[1] as HTMLInputElement).click();
    await flush();
    expect(store?.getState().documents.selectedStudyIds).toEqual(['study-1', 'study-2']);
    (document.getElementById('documents-merge') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('merge-dialog')).not.toBeNull();
    (document.getElementById('merge-confirm') as HTMLButtonElement).click();
    await flush();
    await flush();
    // 統合が走り、ダイアログは閉じる
    expect(store?.getState().documents.mergeDialog).toBeNull();
  });

  test('#/documents の文献除外機能（study / document の除外・解除・ダイアログ操作）が配線されている（issue #181）', async () => {
    const study1 = { studyId: 'study-1', reviewSet: null, studyLabel: 'Smith 2020', registrationId: null, createdAt: 't', createdBy: 'e', note: null };
    const doc1 = { documentId: 'doc-1', studyId: 'study-1', documentRole: 'article' as const, driveFileId: 'd1', sourceFileId: 's1', filename: 'a.pdf', pmid: null, doi: null, textRef: 't1', textStatus: 'ok' as const, pageCount: 1, charCount: 1, importedAt: 't', importedBy: 'e', note: null, excluded: false, exclusionReason: null, exclusionNote: null, excludedAt: null };
    const doc2 = { ...doc1, documentId: 'doc-2', filename: 'b.pdf' };
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      documents: {
        records: [doc1, doc2],
        studies: [study1],
        extractedStudyIds: [],
        ignoredCandidateKeys: [],
        loading: false,
        loadError: null,
        importing: false,
        importRows: [],
        selectedStudyIds: [],
        mergeDialog: null,
        merging: false,
        mergeError: null,
      },
    } as unknown as Partial<AppState>);

    // ensureDocumentExclusionColumns（values:batchGet）と updateDocuments（GET + values:batchUpdate）
    // まで届く配線を検証するため、createTabRoutingDeps を拡張したローカル fetch モックを使う。
    // 行番号解決（fetchDocuments）が全行をパースするため、doc1 / doc2 は妥当な行として与える
    const toRowStrings = (row: readonly (string | number | boolean | null)[]): string[] =>
      row.map((v) => (v === null ? '' : String(v)));
    const documentsHeader = [...SHEET_HEADERS.Documents];
    const documentsRows = [documentsHeader, toRowStrings(documentToRow(doc1)), toRowStrings(documentToRow(doc2))];
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = decodeURIComponent(String(input));
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('values:batchGet')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ valueRanges: [{ values: [documentsHeader] }] }),
          text: async () => '',
        };
      }
      if (method === 'POST' && url.includes('values:batchUpdate')) {
        return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
      }
      let json: unknown = {};
      if (method === 'GET' && url.includes('/values/Documents')) {
        json = { values: documentsRows };
      }
      return { ok: true, status: 200, json: async () => json, text: async () => '' };
    });
    const { deps } = createFakeDeps([]);
    deps.google = { fetch: fetchMock as unknown as typeof fetch, getAccessToken: async () => 'token' };

    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    // study 単位の除外ダイアログを開いてキャンセル（onOpenExcludeStudy / onCancelExclusion）
    (document.querySelector('.documents__exclude-study') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('exclusion-dialog')).not.toBeNull();
    (document.getElementById('exclusion-cancel') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('exclusion-dialog')).toBeNull();

    // 文書単位の除外ダイアログ（onOpenExcludeDocument）→ 理由・メモ入力（onUpdateExclusionDialog）→ 確定（onConfirmExclusion）
    (document.querySelectorAll('.documents__exclude-doc')[0] as HTMLButtonElement).click();
    await flush();
    const reasonSelect = document.getElementById('exclusion-reason') as HTMLSelectElement;
    reasonSelect.value = 'duplicate';
    reasonSelect.dispatchEvent(new Event('change'));
    const noteInput = document.getElementById('exclusion-note') as HTMLTextAreaElement;
    noteInput.value = '重複のため';
    noteInput.dispatchEvent(new Event('input'));
    (document.getElementById('exclusion-confirm') as HTMLButtonElement).click();
    await flush();
    await flush();

    expect(document.getElementById('exclusion-dialog')).toBeNull();
    expect(store?.getState().documents.records?.find((d) => d.documentId === 'doc-1')?.excluded).toBe(true);
    expect(toastTexts()).toContain('a.pdf を抽出候補から除外しました');

    // 文書単位の除外解除（onRestoreDocument）
    (document.querySelector('.documents__restore-doc') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(store?.getState().documents.records?.find((d) => d.documentId === 'doc-1')?.excluded).toBe(false);
    expect(toastTexts()).toContain('a.pdf の除外を解除しました');

    // 残る 2 文書目も除外して study を全除外にし、study 単位の除外解除（onRestoreStudy）まで確認する
    (document.querySelectorAll('.documents__exclude-doc')[0] as HTMLButtonElement).click();
    await flush();
    (document.getElementById('exclusion-confirm') as HTMLButtonElement).click();
    await flush();
    await flush();
    (document.querySelectorAll('.documents__exclude-doc')[0] as HTMLButtonElement).click();
    await flush();
    (document.getElementById('exclusion-confirm') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(document.querySelector('.documents__restore-study')).not.toBeNull();

    (document.querySelector('.documents__restore-study') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(store?.getState().documents.records?.every((d) => d.excluded === false)).toBe(true);
    expect(toastTexts()).toContain('Smith 2020 の除外を解除しました');
  });

  test('#/documents の tiab-review 取り込み（開く / プレビュー入力エラー / 閉じる）が配線されている', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps } = createTabRoutingDeps({
      Documents: [[...SHEET_HEADERS.Documents], DOC_ROW],
      Studies: [[...SHEET_HEADERS.Studies], STUDY_ROW],
      ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns]],
    });
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    // 開く（onTiabOpen）
    (document.getElementById('documents-tiab-open') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('documents-tiab')).not.toBeNull();

    // 不正入力でプレビュー（onTiabPreview）→ インラインエラー
    (document.getElementById('tiab-preview') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('tiab-error')?.textContent).toContain(
      'URL または ID を入力してください',
    );

    // 閉じる（onTiabClose）→ 導線ボタンへ戻る
    (document.getElementById('tiab-close') as HTMLButtonElement).click();
    await flush();
    expect(store?.getState().documents.tiabImport.open).toBe(false);
    expect(document.getElementById('documents-tiab')).toBeNull();
    expect(document.getElementById('documents-tiab-open')).not.toBeNull();
  });

  test('#/documents の tiab-review 取り込み実行（onTiabApply）が batchUpdate まで配線されている', async () => {
    const plan = {
      phase: 'fulltext',
      totalReferences: 1,
      includeCount: 1,
      orIncludeCount: 1,
      adjudicationExcluded: [],
      notCandidateExcluded: [],
      items: [
        {
          refId: 'r1',
          title: 'T1',
          studyLabel: 'Smith (2020)',
          status: 'update',
          matchedFilenames: ['smith2020.pdf'],
        },
      ],
      studyUpdates: [
        {
          studyId: 'study-1',
          reviewSet: null,
          studyLabel: 'Smith (2020)',
          registrationId: null,
          createdAt: 't',
          createdBy: 'e',
          note: null,
        },
      ],
      documentUpdates: [],
    };
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      documents: {
        records: [],
        studies: [],
        extractedStudyIds: [],
        ignoredCandidateKeys: [],
        loading: false,
        loadError: null,
        importing: false,
        importRows: [],
        selectedStudyIds: [],
        mergeDialog: null,
        merging: false,
        mergeError: null,
        tiabImport: {
          open: true,
          sheetInput: 'https://docs.google.com/spreadsheets/d/tiab-sheet/edit',
          loading: false,
          error: null,
          accessDenied: false,
          plan,
          applying: false,
          result: null,
        },
      },
    } as unknown as Partial<AppState>);
    const { deps, fetchMock } = createTabRoutingDeps({
      Documents: [[...SHEET_HEADERS.Documents], DOC_ROW],
      Studies: [[...SHEET_HEADERS.Studies], STUDY_ROW],
      ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns]],
    });
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    (document.getElementById('tiab-apply') as HTMLButtonElement).click();
    await flush();
    await flush();

    // Studies GET（行番号解決）→ values:batchUpdate POST が飛ぶ
    const batchUpdateCall = fetchMock.mock.calls.find(([input]) =>
      String(input).includes('values:batchUpdate'),
    );
    expect(batchUpdateCall).toBeDefined();
    expect(toastTexts()).toContain('tiab-review の採用リストを反映しました');
    const tiab = store?.getState().documents.tiabImport;
    expect(tiab?.result).toEqual({ studiesUpdated: 1, documentsUpdated: 0, unmatched: 0 });
    expect(document.getElementById('tiab-result')?.textContent).toContain(
      'study_label 1 件を更新し',
    );
  });

  test('#/documents の tiab-review Picker 許可導線（onTiabGrantAccess）が配線されている（issue #142）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      documents: {
        records: [],
        studies: [],
        extractedStudyIds: [],
        ignoredCandidateKeys: [],
        loading: false,
        loadError: null,
        importing: false,
        importRows: [],
        selectedStudyIds: [],
        mergeDialog: null,
        merging: false,
        mergeError: null,
        tiabImport: {
          open: true,
          sheetInput: 'https://docs.google.com/spreadsheets/d/tiab-sheet/edit',
          loading: false,
          error: 'このスプレッドシートを開く権限がまだありません（共有シートの場合は Picker での許可が必要です）',
          accessDenied: true,
          plan: null,
          applying: false,
          result: null,
        },
      },
    } as unknown as Partial<AppState>);
    // picker.getAccessToken は 'picker offline' で reject する既定（createFakeDeps）。
    // Picker タブを開く前段の getAccessToken で落ちるため、実タブは開かず配線だけを検証できる
    const { deps } = createFakeDeps([]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    const grant = document.getElementById('tiab-grant-access') as HTMLButtonElement;
    expect(grant).not.toBeNull();
    expect(grant.disabled).toBe(false);
    grant.click();
    // クリック直後（Picker 起動中）は二重起動防止で即 disabled
    expect(grant.disabled).toBe(true);
    await flush();
    expect(toastTexts()).toContain('Drive Picker を開けませんでした: picker offline');
  });

  test('#/documents の tiab-review 引き継ぎパネル（onTiabHandoffImport / onTiabHandoffDismiss）が配線されている（※Q2）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      documents: {
        records: [],
        studies: [],
        extractedStudyIds: [],
        ignoredCandidateKeys: [],
        loading: false,
        loadError: null,
        importing: false,
        importRows: [],
        selectedStudyIds: [],
        mergeDialog: null,
        merging: false,
        mergeError: null,
        tiabImport: {
          open: false,
          sheetInput: '',
          loading: false,
          error: null,
          accessDenied: false,
          plan: null,
          applying: false,
          result: null,
        },
        tiabHandoff: { tiabSheetId: 'tiab-sheet-1234567890', running: false, error: null },
      },
    } as unknown as Partial<AppState>);
    // records/studies が既に読込済み（[]）のため、#/documents 入場時の loadDocuments は no-op になり
    // 上で注入した tiabHandoff がそのまま残る（onTiabApply テストと同じ手法）
    const { deps } = createTabRoutingDeps({});
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();

    expect(document.getElementById('documents-tiab-handoff')).not.toBeNull();

    // 取り込み実行（onTiabHandoffImport）: tiab シートの読み込みに失敗し #tiab-handoff-error へ
    (document.getElementById('tiab-handoff-import') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(document.getElementById('tiab-handoff-error')).not.toBeNull();
    expect(store?.getState().documents.tiabHandoff?.running).toBe(false);

    // 閉じる（onTiabHandoffDismiss）: storage の引き継ぎ状態を破棄してパネルを消す
    (document.getElementById('tiab-handoff-dismiss') as HTMLButtonElement).click();
    await flush();
    expect(store?.getState().documents.tiabHandoff).toBeNull();
    expect(document.getElementById('documents-tiab-handoff')).toBeNull();
  });

  test('#/protocol 入場で全 version を読み込む（0 件 → 新規フォーム表示）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      documents: { ...createInitialState().documents, records: [], studies: [] },
    });
    const { deps, fetchMock } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    await bootstrapApp(asWindow(stub), deps);

    stub.location.hash = '#/protocol';
    stub.fireHashChange();
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1); // Protocol タブの values GET
    expect(document.getElementById('protocol-form')).not.toBeNull();
  });

  test('#/protocol の保存 → 読み取り専用 → 編集 / キャンセル / 再読み込みが配線されている', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps, fetchMock } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/protocol';
    stub.fireHashChange();
    await flush();

    // 保存: 手入力本文 → ensureChildFolder / version 解決 / 追記 まで fake fetch で通る
    const textarea = document.getElementById('protocol-inline') as HTMLTextAreaElement;
    textarea.value = 'P: 成人肺炎';
    (document.getElementById('protocol-form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flush();
    expect(toastTexts()).toContain('プロトコル v1 を保存しました');
    expect(document.getElementById('protocol-readonly')).not.toBeNull();

    // 編集 → 再入力フォーム → キャンセルで読み取り専用へ戻る
    (document.getElementById('protocol-edit') as HTMLButtonElement).click();
    expect(document.getElementById('protocol-form')).not.toBeNull();
    (document.getElementById('protocol-cancel') as HTMLButtonElement).click();
    expect(document.getElementById('protocol-readonly')).not.toBeNull();

    // 再読み込み（Protocol タブは fake ではヘッダーのみ → 空フォームへ戻る）
    const callsBefore = fetchMock.mock.calls.length;
    (document.getElementById('protocol-reload') as HTMLButtonElement).click();
    await flush();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(document.getElementById('protocol-form')).not.toBeNull();
  });

  test('#/protocol のバージョン切替が配線されている', async () => {
    const makeProtocolSeed = (version: number): Record<string, unknown> => ({
      version,
      frameworkType: null,
      researchQuestion: '',
      inclusionCriteria: null,
      exclusionCriteria: null,
      studyDesign: null,
      blockCount: 0,
      combinationExpression: '',
      sourceType: 'manual',
      sourceFilename: null,
      rawTextRef: null,
      rawTextPreview: 'preview',
      rawTextInline: '本文',
      createdAt: `2026-07-0${version}T00:00:00Z`,
      createdBy: 'tester@example.com',
    });
    const stub = createWindowStub({
      currentProject: PROJECT,
      protocol: {
        records: [makeProtocolSeed(2), makeProtocolSeed(1)],
      } as unknown as AppState['protocol'],
    });
    await bootstrapApp(asWindow(stub));
    stub.location.hash = '#/protocol';
    stub.fireHashChange();
    await flush();

    const select = document.getElementById('protocol-version-select') as HTMLSelectElement;
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    expect(document.getElementById('protocol-old-note')?.textContent).toContain('最新: v2');
  });

  const EDITOR_ROW = {
    maxQuotes: null,
    multiSelect: false,
    exclusiveValues: null,
    freeTextValues: null,
    fieldId: null,
    section: 'methods',
    fieldName: 'study_design',
    fieldLabel: '研究デザイン',
    entityLevel: 'study',
    dataType: 'text',
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: 'Report the design.',
    example: null,
    aiGenerated: true,
    note: null,
  };

  test('#/schema 入場で schema / documents / protocol を読み込む（版なし → ドラフトフォーム）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1 } as AppState['counts'],
    });
    const { deps, fetchMock } = createFakeDeps([[...SHEET_HEADERS.SchemaVersions]]);
    await bootstrapApp(asWindow(stub), deps);

    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();

    // SchemaVersions / Documents / Protocol とアウトカムのタブの有無を読む
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(document.getElementById('schema-draft-form')).not.toBeNull();

    // モデル入力とドラフト実行の配線（選択 0 本 → ガード文言）
    const model = document.getElementById('schema-model') as HTMLInputElement;
    model.value = 'gemini-test';
    model.dispatchEvent(new Event('change'));
    (document.getElementById('schema-draft-run') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('schema-draft-error')?.textContent).toContain('1〜3 本選択');
  });

  test('選択肢の提案・編集・反映・キャンセルをサービスへ配線する', async () => {
    const suggest = jest.spyOn(schemaEnumService, 'suggestEnum').mockResolvedValue();
    const update = jest.spyOn(schemaEnumService, 'updateEnumSuggestion');
    const apply = jest.spyOn(schemaEnumService, 'applyEnumSuggestion');
    const cancel = jest.spyOn(schemaEnumService, 'cancelEnumSuggestion');
    const stub = createWindowStub({ currentProject: PROJECT,
      counts: { protocolVersions: 1 } as AppState['counts'],
      schema: { versions: [], editorRows: [EDITOR_ROW] } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();
    (document.querySelector('.schema__suggest-enum') as HTMLButtonElement).click();
    expect(suggest).toHaveBeenCalledWith(store, 0, deps);
    const row = store.getState().schema.editorRows![0]!;
    store.setState({ schema: { ...store.getState().schema, enumSuggestion: {
      row, loading: false, values: 'a|unclear|other', appendInstruction: true, error: null,
    } } });
    const values = document.getElementById('schema-enum-values') as HTMLInputElement;
    values.value = 'b|unclear|other';
    values.dispatchEvent(new Event('input'));
    expect(update).toHaveBeenCalledWith(store, { values: 'b|unclear|other' });
    (document.getElementById('schema-enum-apply') as HTMLButtonElement).click();
    expect(apply).toHaveBeenCalledWith(store);
    store.setState({ schema: { ...store.getState().schema, enumSuggestion: {
      row: store.getState().schema.editorRows![0]!,
      loading: false, values: '', appendInstruction: true, error: '失敗',
    } } });
    (document.getElementById('schema-enum-cancel') as HTMLButtonElement).click();
    expect(cancel).toHaveBeenCalledWith(store);
    suggest.mockRestore(); update.mockRestore(); apply.mockRestore(); cancel.mockRestore();
  });

  test('#/schema のエディタ操作（追加 / 編集 / 削除 / プリセット / 確定 / キャンセル）が配線されている', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1 } as AppState['counts'],
      schema: { versions: [], editorRows: [EDITOR_ROW] } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();
    expect(document.getElementById('schema-editor')).not.toBeNull();

    (document.getElementById('schema-add-row') as HTMLButtonElement).click();
    expect(document.querySelectorAll('#schema-editor-table tbody tr')).toHaveLength(2);

    const nameInput = document.querySelector(
      'input[aria-label="2 行目の field_name"]',
    ) as HTMLInputElement;
    nameInput.value = 'country';
    nameInput.dispatchEvent(new Event('change'));

    (document.querySelector('button[aria-label="2 行目を削除"]') as HTMLButtonElement).click();
    expect(document.querySelectorAll('#schema-editor-table tbody tr')).toHaveLength(1);

    (document.getElementById('schema-preset-binary') as HTMLButtonElement).click();
    expect(document.querySelectorAll('#schema-editor-table tbody tr')).toHaveLength(3);

    // 確定: fake fetch は Protocol タブがヘッダーのみ → 「プロトコルが未入力」で失敗表示
    (document.getElementById('schema-confirm') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('schema-confirm-error')?.textContent).toContain(
      'プロトコルが未入力',
    );

    // RoB 2 系プリセットは事前設定ダイアログを開く（issue #103）。
    // 入力更新 → 確定（Review context 注入つきで 2 行挿入）まで配線を確認する
    (document.getElementById('schema-preset-rob2') as HTMLButtonElement).click();
    expect(document.getElementById('schema-preset-dialog')).not.toBeNull();
    const outcomeInput = document.getElementById('schema-prespec-outcome') as HTMLInputElement;
    outcomeInput.value = 'mortality';
    outcomeInput.dispatchEvent(new Event('change'));
    (document.getElementById('schema-prespec-confirm') as HTMLButtonElement).click();
    expect(document.getElementById('schema-preset-dialog')).toBeNull();
    expect(document.querySelectorAll('#schema-editor-table tbody tr')).toHaveLength(5);

    // スキップして挿入（軽量版のみ）とキャンセルの配線
    // （rob2 を重ねて挿入するため field_name 重複エラーになるが、配線確認には影響しない）
    (document.getElementById('schema-preset-rob2') as HTMLButtonElement).click();
    (document.getElementById('schema-prespec-skip') as HTMLButtonElement).click();
    expect(document.getElementById('schema-preset-dialog')).toBeNull();
    expect(document.querySelectorAll('#schema-editor-table tbody tr')).toHaveLength(7);
    (document.getElementById('schema-preset-rob2-sq') as HTMLButtonElement).click();
    expect(document.getElementById('schema-preset-dialog')).not.toBeNull();
    (document.getElementById('schema-prespec-cancel') as HTMLButtonElement).click();
    expect(document.getElementById('schema-preset-dialog')).toBeNull();
    expect(document.querySelectorAll('#schema-editor-table tbody tr')).toHaveLength(7);

    (document.getElementById('schema-editor-cancel') as HTMLButtonElement).click();
    expect(document.getElementById('schema-editor')).toBeNull();
    expect(document.getElementById('schema-draft-form')).not.toBeNull();
  });

  test('#/schema エディタの行並び替え（↑/↓・section でまとめる）が配線されている（issue #230）', async () => {
    const rowDesign = { ...EDITOR_ROW, fieldName: 'design', section: 'methods' };
    const rowAge = { ...EDITOR_ROW, fieldName: 'age', section: 'results' };
    const rowSex = { ...EDITOR_ROW, fieldName: 'sex', section: 'methods' };
    const rowNationality = { ...EDITOR_ROW, fieldName: 'nationality', section: 'results' };
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1 } as AppState['counts'],
      schema: {
        versions: [],
        editorRows: [rowDesign, rowAge, rowSex, rowNationality],
      } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();

    const fieldNamesInOrder = (): string[] =>
      Array.from(document.querySelectorAll('#schema-editor-table tbody tr')).map((row) => {
        const input = Array.from(row.querySelectorAll('input')).find((candidate) =>
          candidate.getAttribute('aria-label')?.includes('field_name'),
        ) as HTMLInputElement;
        return input.value;
      });
    expect(fieldNamesInOrder()).toEqual(['design', 'age', 'sex', 'nationality']);

    // 2 行目（age）を↑で 1 行目へ（onMoveRow の配線確認）。
    // 移動先は先頭行のため↑は disabled になり、逆向き（↓）へフォーカスがフォールバックする
    (document.querySelector('button[aria-label="2 行目を上へ移動"]') as HTMLButtonElement).click();
    expect(fieldNamesInOrder()).toEqual(['age', 'design', 'sex', 'nationality']);
    expect(document.activeElement).toBe(
      document.querySelector('[data-row-index="0"].schema__row-move-down'),
    );

    // section でまとめる（onSortBySection の配線確認）。移動後の並びは
    // results(age)・methods(design)・methods(sex)・results(nationality) と section が分断されたまま。
    // section の初出順（results → methods）を保ったまま同じ section を寄せると
    // age・nationality（results）→ design・sex（methods）の順に変わり、
    // 移動直後の並びとは異なる結果になることで onSortBySection の配線を確認する
    (document.getElementById('schema-sort-by-section') as HTMLButtonElement).click();
    expect(fieldNamesInOrder()).toEqual(['age', 'nationality', 'design', 'sex']);
  });

  test('#/schema 相談用ドキュメントの版選択と作成がサービスへ委譲される', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1 } as AppState['counts'],
      schema: {
        versions: [
          { schemaVersion: 2, parentVersion: 1, protocolVersion: 1, createdByType: 'user_edit', createdAt: 't', createdBy: 'a', note: null },
          { schemaVersion: 1, parentVersion: null, protocolVersion: 1, createdByType: 'ai_draft', createdAt: 't', createdBy: 'a', note: null },
        ],
        currentFields: [],
      } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();

    const select = document.getElementById('schema-consult-version') as HTMLSelectElement;
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    expect(selectConsultDocVersion).toHaveBeenCalledWith(store, 1);
    (document.getElementById('schema-consult-create') as HTMLButtonElement).click();
    expect(exportSchemaConsultDoc).toHaveBeenCalledWith(store, deps, 2);
  });

  test('#/schema 前の版に戻す: 版選択と開始がサービスへ委譲される（issue #318）', async () => {
    const select = jest.spyOn(schemaServices, 'selectRevertVersion');
    const start = jest.spyOn(schemaServices, 'startRevertFromVersion').mockResolvedValue();
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1 } as AppState['counts'],
      schema: {
        versions: [
          { schemaVersion: 3, parentVersion: 2, protocolVersion: 1, createdByType: 'user_edit', createdAt: 't', createdBy: 'a', note: null },
          { schemaVersion: 2, parentVersion: 1, protocolVersion: 1, createdByType: 'user_edit', createdAt: 't', createdBy: 'a', note: null },
          { schemaVersion: 1, parentVersion: null, protocolVersion: 1, createdByType: 'ai_draft', createdAt: 't', createdBy: 'a', note: null },
        ],
        currentFields: [],
      } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();

    const versionSelect = document.getElementById('schema-revert-version') as HTMLSelectElement;
    versionSelect.value = '1';
    versionSelect.dispatchEvent(new Event('change'));
    expect(select).toHaveBeenCalledWith(store, 1);
    await flush();
    (document.getElementById('schema-revert-start') as HTMLButtonElement).click();
    expect(start).toHaveBeenCalledWith(store, deps, 1);
    select.mockRestore();
    start.mockRestore();
  });

  test('#/schema スキーマのファイル: 版選択・書き出し・読み込みがサービスへ委譲される（issue #316）', async () => {
    const select = jest.spyOn(schemaTransferServices, 'selectSchemaExportVersion');
    const exportFile = jest.spyOn(schemaTransferServices, 'exportSchemaFile').mockResolvedValue();
    const importFile = jest.spyOn(schemaTransferServices, 'importSchemaFile').mockResolvedValue();
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1 } as AppState['counts'],
      schema: {
        versions: [
          { schemaVersion: 2, parentVersion: 1, protocolVersion: 1, createdByType: 'user_edit', createdAt: 't', createdBy: 'a', note: null },
          { schemaVersion: 1, parentVersion: null, protocolVersion: 1, createdByType: 'ai_draft', createdAt: 't', createdBy: 'a', note: null },
        ],
        currentFields: [],
      } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();

    const versionSelect = document.getElementById('schema-export-version') as HTMLSelectElement;
    versionSelect.value = '1';
    versionSelect.dispatchEvent(new Event('change'));
    expect(select).toHaveBeenCalledWith(store, 1);
    await flush();
    (document.getElementById('schema-export-file') as HTMLButtonElement).click();
    expect(exportFile).toHaveBeenCalledWith(store, deps, 1, 'json');
    (document.getElementById('schema-export-csv') as HTMLButtonElement).click();
    expect(exportFile).toHaveBeenCalledWith(store, deps, 1, 'csv');
    const input = document.getElementById('schema-import-file') as HTMLInputElement;
    const file = new File(['{}'], 'schema.json');
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    expect(importFile).toHaveBeenCalledWith(store, file);
    select.mockRestore();
    exportFile.mockRestore();
    importFile.mockRestore();
  });

  test('#/schema 行移動直後の無関係なストア更新でも移動ボタンのフォーカスを保持する', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1 } as AppState['counts'],
      schema: {
        versions: [],
        editorRows: [EDITOR_ROW, { ...EDITOR_ROW, fieldName: 'age' }],
      } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();

    (document.querySelector('button[aria-label="2 行目を上へ移動"]') as HTMLButtonElement).click();
    const movedButton = document.querySelector('button[aria-label="1 行目を下へ移動"]');
    expect(document.activeElement).toBe(movedButton);
    expect(store?.getState().schema.editorRows?.map((row) => row.fieldName)).toEqual(['age', 'study_design']);

    // 行移動と無関係な進捗カウントの更新で画面全体を作り直す。
    store?.setState({ counts: { ...store.getState().counts, documents: 1 } });
    const rerendered = document.querySelector('button[aria-label="1 行目を下へ移動"]');
    expect(rerendered).not.toBeNull();
    expect(rerendered).not.toBe(movedButton);
    expect(document.activeElement).toBe(rerendered);
  });

  test('#/schema セル入力中に非同期のストア更新が来ても入力途中の値・キャレット位置が保持され、blur で正しくコミットされる（issue #232）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1 } as AppState['counts'],
      schema: { versions: [], editorRows: [EDITOR_ROW] } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Protocol]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();

    const input = document.querySelector(
      'input[aria-label="1 行目の field_name"]',
    ) as HTMLInputElement;
    input.focus();
    // 末尾の 'n' を打つ前の状態を模す（= 未コミット。change はまだ発火させない）
    input.value = 'study_desig';
    input.setSelectionRange(11, 11);

    // 無関係な非同期ストア更新（例: 進捗カウントの読込完了）が着地し、再描画が走る状況を模す
    store?.setState({
      counts: {
        documents: 0,
        protocolVersions: 1,
        schemaVersions: 0,
        pilotRuns: 0,
        evidenceRows: 0,
        dataRows: 0,
      },
    });

    // 再描画で <input> は作り直されているが、入力途中の値・キャレット位置・フォーカスは保持される
    const rerendered = document.querySelector(
      'input[aria-label="1 行目の field_name"]',
    ) as HTMLInputElement;
    expect(rerendered).not.toBe(input);
    expect(rerendered.value).toBe('study_desig');
    expect(rerendered.selectionStart).toBe(11);
    expect(rerendered.selectionEnd).toBe(11);
    expect(document.activeElement).toBe(rerendered);

    // この時点ではまだストアへコミットされていない（change が発火していないため）
    expect(store?.getState().schema.editorRows?.[0]?.fieldName).toBe('study_design');

    // フォーカスを外す → 合成 change が発火し、通常どおりの経路でストアへコミットされる
    rerendered.blur();
    expect(store?.getState().schema.editorRows?.[0]?.fieldName).toBe('study_desig');
  });

  test('#/home レビュアー追加フォーム（type="email"）入力中に非同期のストア更新が来ても入力途中の値・フォーカスが保持され、送信で onAddReviewer へ渡る（issue #235）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      reviewers: {
        ...createInitialState().reviewers,
        assignments: [],
        loading: false,
        loadError: null,
        saving: false,
        saveError: null,
        confirmingChange: null,
        blockedChange: null,
      } as AppState['reviewers'],
    });
    const { deps } = createTabRoutingDeps({
      Reviewers: [[...SHEET_HEADERS.Reviewers]],
      Decisions: [[...SHEET_HEADERS.Decisions]],
      StudyData: [[...SHEET_HEADERS.StudyData]],
      ResultsData: [[...SHEET_HEADERS.ResultsData]],
    });
    const store = await bootstrapApp(asWindow(stub), deps);

    const input = document.getElementById('reviewer-email') as HTMLInputElement;
    input.focus();
    // 末尾のドメインを打つ前の状態を模す（= uncontrolled のため未コミットという概念は無いが、
    // DOM 上にしか存在しない入力途中の値という点は schema セル入力と同じ）
    input.value = 'new@exam';

    // 無関係な非同期ストア更新（例: 進捗カウントの読込完了）が着地し、再描画が走る状況を模す
    store?.setState({
      counts: {
        documents: 0,
        protocolVersions: 1,
        schemaVersions: 0,
        pilotRuns: 0,
        evidenceRows: 0,
        dataRows: 0,
      },
    });

    // 再描画で <input> は作り直されているが、type="email" は selection API 非対応のため
    // キャレット位置は復元対象にならない（値とフォーカスだけ復元される）
    const rerendered = document.getElementById('reviewer-email') as HTMLInputElement;
    expect(rerendered).not.toBe(input);
    expect(rerendered.value).toBe('new@exam');
    expect(document.activeElement).toBe(rerendered);

    // 続きを入力してフォーム送信 → uncontrolled なので送信時にまとめて emailInput.value を読む。
    // 復元後のノードが実際に onAddReviewer 配線先の closure と一致していることを確認する
    rerendered.value = 'new@example.com';
    (document.getElementById('reviewer-add-form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flush();
    expect(toastTexts()).toContain(
      'new@example.com を登録し、シートとフォルダを共有して、参加手順をメールで送りました',
    );
  });

  test('#/schema の確定済み画面（新しい版を作る / 再読み込み / サンプル選択）が配線されている', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1, schemaVersions: 1 } as AppState['counts'],
      schema: {
        versions: [
          {
            schemaVersion: 1,
            parentVersion: null,
            protocolVersion: 1,
            createdByType: 'ai_draft',
            createdAt: '2026-07-02T00:00:00Z',
            createdBy: 'e2e@example.com',
            note: null,
          },
        ],
        currentFields: [],
      } as unknown as AppState['schema'],
      documents: {
        records: [
          {
            documentId: 'doc-1',
            studyId: 'study-1',
            documentRole: 'article',
            driveFileId: 'drive-1',
            sourceFileId: 'src-1',
            filename: 'smith2020.pdf',
            pmid: null,
            doi: null,
            textRef: 'https://drive.google.com/file/d/txt-1/view',
            textStatus: 'ok',
            pageCount: 2,
            charCount: 4000,
            importedAt: '2026-07-01T00:00:00Z',
            importedBy: 'e2e@example.com',
            note: null,
          },
        ],
      } as unknown as AppState['documents'],
    });
    const { deps, fetchMock } = createFakeDeps([[...SHEET_HEADERS.SchemaVersions]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();
    expect(document.getElementById('schema-confirmed')).not.toBeNull();

    // 新しい版を作る → エディタ → キャンセルで戻る
    (document.getElementById('schema-new-version') as HTMLButtonElement).click();
    expect(document.getElementById('schema-editor')).not.toBeNull();
    (document.getElementById('schema-editor-cancel') as HTMLButtonElement).click();

    // 再読み込み（fake はヘッダーのみ → 版なしのドラフトフォームへ）
    (document.getElementById('schema-reload') as HTMLButtonElement).click();
    await flush();
    expect(fetchMock).toHaveBeenCalled();
    expect(document.getElementById('schema-draft-form')).not.toBeNull();

    // サンプル論文の選択切替
    const checkbox = document.querySelector(
      '#schema-sample-list input[type="checkbox"]',
    ) as HTMLInputElement;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    expect(document.querySelector('.schema__samples legend')?.textContent).toContain(
      '1 / 3 本選択中',
    );
  });

  test('#/schema の差分承認画面（追加 / 変更 / 削除候補のチェック切替・反映・キャンセル。issue #197）が配線されている', async () => {
    const currentField: SchemaField = {
      maxQuotes: null,
      multiSelect: null,
      schemaVersion: 1,
      fieldId: 'f-1',
      fieldIndex: 1,
      section: 'methods',
      fieldName: 'study_design',
      fieldLabel: '研究デザイン',
      entityLevel: 'study',
      dataType: 'text',
      unit: null,
      allowedValues: null,
      required: true,
      extractionInstruction: 'Report the design.',
      example: null,
      aiGenerated: true,
      note: null,
    };
    const draftedRow = { ...EDITOR_ROW, fieldId: null, fieldName: 'country' } as SchemaEditorRow;
    const diff = buildRedraftDiff([currentField], [draftedRow]);
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1, schemaVersions: 1 } as AppState['counts'],
      schema: {
        versions: [
          {
            schemaVersion: 1,
            parentVersion: null,
            protocolVersion: 1,
            createdByType: 'ai_draft',
            createdAt: '2026-07-01T00:00:00Z',
            createdBy: 'e2e@example.com',
            note: null,
          },
        ],
        currentFields: [currentField],
        redraft: { diff, selection: defaultRedraftSelection(diff) },
      } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.SchemaVersions]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();

    expect(document.getElementById('schema-redraft-review')).not.toBeNull();
    // 追加は既定でチェック済み → チェックを外す
    const addedCheckbox = document.querySelector(
      '#schema-redraft-added input[type="checkbox"]',
    ) as HTMLInputElement;
    expect(addedCheckbox.checked).toBe(true);
    addedCheckbox.checked = false;
    addedCheckbox.dispatchEvent(new Event('change'));

    (document.getElementById('schema-redraft-apply') as HTMLButtonElement).click();
    expect(document.getElementById('schema-redraft-review')).toBeNull();
    expect(document.getElementById('schema-editor')).not.toBeNull();
    // 追加のチェックを外していたので country は反映されない（study_design のみ）
    expect(document.querySelectorAll('#schema-editor-table tbody tr')).toHaveLength(1);
    expect(
      (document.querySelector('input[aria-label="1 行目の field_name"]') as HTMLInputElement).value,
    ).toBe('study_design');

    // エディタをキャンセルして確定済みへ戻り、再度差分承認を開いて「破棄して戻る」も確認する
    (document.getElementById('schema-editor-cancel') as HTMLButtonElement).click();
    expect(document.getElementById('schema-confirmed')).not.toBeNull();
  });

  test('#/schema の差分承認画面: 「破棄して戻る」でエディタを開かず確定済みへ戻る（issue #197）', async () => {
    const currentField: SchemaField = {
      maxQuotes: null,
      multiSelect: null,
      schemaVersion: 1,
      fieldId: 'f-1',
      fieldIndex: 1,
      section: 'methods',
      fieldName: 'study_design',
      fieldLabel: '研究デザイン',
      entityLevel: 'study',
      dataType: 'text',
      unit: null,
      allowedValues: null,
      required: true,
      extractionInstruction: 'Report the design.',
      example: null,
      aiGenerated: true,
      note: null,
    };
    const draftedRow = { ...EDITOR_ROW, fieldId: null, fieldName: 'country' } as SchemaEditorRow;
    const diff = buildRedraftDiff([currentField], [draftedRow]);
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { protocolVersions: 1, schemaVersions: 1 } as AppState['counts'],
      schema: {
        versions: [
          {
            schemaVersion: 1,
            parentVersion: null,
            protocolVersion: 1,
            createdByType: 'ai_draft',
            createdAt: '2026-07-01T00:00:00Z',
            createdBy: 'e2e@example.com',
            note: null,
          },
        ],
        currentFields: [currentField],
        redraft: { diff, selection: defaultRedraftSelection(diff) },
      } as unknown as AppState['schema'],
    });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.SchemaVersions]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema';
    stub.fireHashChange();
    await flush();

    expect(document.getElementById('schema-redraft-review')).not.toBeNull();
    (document.getElementById('schema-redraft-cancel') as HTMLButtonElement).click();
    expect(document.getElementById('schema-redraft-review')).toBeNull();
    expect(document.getElementById('schema-editor')).toBeNull();
    expect(document.getElementById('schema-confirmed')).not.toBeNull();
  });

  test('ストア更新でヘッダ・サイドバー・現在ルートを再描画する', async () => {
    const stub = createWindowStub();
    const store = await bootstrapApp(asWindow(stub));
    expect(store).not.toBeNull();

    // 盲検のフェイルクローズにより「プロジェクトあり + ロール未解決」はブロック画面になるため、
    // プロジェクトとロール（解決済み owner）を同時に注入して再描画の配線を確認する
    const current = store?.getState();
    store?.setState({
      currentProject: { projectId: 'p9', spreadsheetId: 's9', driveFolderId: 'f9', name: '追加プロジェクト' },
      role: { ...(current as AppState).role, role: 'owner' },
    });
    expect(document.getElementById('app-status')?.textContent).toBe(
      'プロジェクト: 追加プロジェクト',
    );
    expect(document.getElementById('app-content')?.textContent).toContain('追加プロジェクト');
  });

  test('押下中に届いた更新はリンクを付け直さず、離した後に最新の状態で描画する', async () => {
    const store = (await bootstrapApp(asWindow(createWindowStub())))!;
    const link = document.querySelector('#app-nav a')!;
    link.dispatchEvent(new MouseEvent('pointerdown'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    store.setState({
      currentProject: PROJECT,
      role: { ...store.getState().role, role: 'owner' },
    });
    store.setState({ currentProject: { ...PROJECT, name: '最新の名前' } });
    link.dispatchEvent(new MouseEvent('pointerup'));
    expect(document.querySelector('#app-nav a')).toBe(link);
    expect(document.getElementById('app-status')?.textContent).not.toContain('最新の名前');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(link.isConnected).toBe(false);
    expect(document.getElementById('app-status')?.textContent).toContain('最新の名前');
  });

  test.each(['verify', 'pilot'] as const)('押下中でも %s の保存の競合は即座に描画する', async (slice) => {
    const store = (await bootstrapApp(asWindow(createWindowStub())))!;
    const link = document.querySelector('#app-nav a')!;
    link.dispatchEvent(new MouseEvent('pointerdown'));
    store.setState({ [slice]: { ...store.getState()[slice], conflictMessage: '競合' } });
    expect(link.isConnected).toBe(false);
    document.dispatchEvent(new MouseEvent('pointerup'));
  });

  test('押下中でもロール確認中に変われば即座に画面を遮断する', async () => {
    const store = (await bootstrapApp(asWindow(createWindowStub())))!;
    document.querySelector('#app-nav a')!.dispatchEvent(new MouseEvent('pointerdown'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    store.setState({ currentProject: PROJECT });
    expect(document.getElementById('app-role-resolving')).not.toBeNull();
    expect(document.querySelectorAll('#app-nav a')).toHaveLength(0);
    document.dispatchEvent(new MouseEvent('pointerup'));
  });

  test('プロジェクトが選択されたのにロール未解決の間はブロック画面になる（盲検のフェイルクローズ）', async () => {
    const stub = createWindowStub();
    const store = await bootstrapApp(asWindow(stub));

    // ロールを注入せずにプロジェクトだけを与える → 確認中プレースホルダ + ナビ非表示
    store?.setState({ currentProject: PROJECT });
    expect(document.getElementById('app-role-resolving')).not.toBeNull();
    expect(document.querySelectorAll('#app-nav a')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 進捗カウントの起動時読込（#/home + ガードの実データ化）
// ---------------------------------------------------------------------------

describe('bootstrapApp: 進捗カウントの起動時読込', () => {
  beforeEach(() => {
    installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
  });

  /** batchGet 応答（8 範囲）。failFirst = true なら 1 回目だけ HTTP 500 を返す */
  function createCountsDeps(options: { failFirst?: boolean } = {}): {
    deps: AppDeps;
    fetchMock: jest.Mock;
  } {
    const { deps, fetchMock } = createFakeDeps([]);
    let failed = false;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (options.failFirst === true && !failed) {
        failed = true;
        return { ok: false, status: 500, json: async () => ({}), text: async () => 'boom' };
      }
      let json: unknown = {};
      if (url.includes('/values:batchGet')) {
        json = {
          valueRanges: [
            { values: [['doc-1'], ['doc-2']] }, // Documents
            { values: [['1']] }, // Protocol
            { values: [['1']] }, // SchemaVersions
            // ExtractionRuns run_type〜status（完了行のみ pilot に数える）
            { values: [['pilot', '1', 'doc-1', 'gemini', 'gemini-test', '', 'text_only', 'done']] },
            { values: [['ev-1'], ['ev-2'], ['ev-3']] }, // Evidence
            { values: [['doc-1']] }, // StudyData
            { values: [['r-1']] }, // ResultsData
            { values: [['1']] }, // SchemaFields
          ],
        };
      }
      return { ok: true, status: 200, json: async () => json, text: async () => '' };
    });
    return { deps, fetchMock };
  }

  test('起動時に batchGet 1 回で counts を読み、サマリとガードのディム解除へ反映する', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      documents: { ...createInitialState().documents, records: [], studies: [] },
    });
    const { deps, fetchMock } = createCountsDeps();
    const store = await bootstrapApp(asWindow(stub), deps);
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(String(fetchMock.mock.calls[0][0]))).toContain('/values:batchGet');
    expect(store?.getState().counts).toEqual({
      documents: 2,
      protocolVersions: 1,
      schemaVersions: 1,
      pilotRuns: 1,
      evidenceRows: 3,
      dataRows: 2,
    });
    // #/home のサマリが実データで描画される
    expect(document.querySelector('.home__summary')?.textContent).toContain('文献数');
    // ガード: protocolVersions = 1 で #/schema のディムが解除される
    const schemaLink = document.querySelector('#app-nav a[href="#/schema"]') as HTMLAnchorElement;
    expect(schemaLink.getAttribute('aria-disabled')).toBeNull();
  });

  test('読込失敗は #home-counts-error + 再読み込みで force 再取得して復帰する', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      documents: { ...createInitialState().documents, records: [], studies: [] },
    });
    const { deps, fetchMock } = createCountsDeps({ failFirst: true });
    const store = await bootstrapApp(asWindow(stub), deps);
    await flush();

    expect(document.getElementById('home-counts-error')?.textContent).toContain(
      '進捗を読み込めませんでした',
    );
    expect(store?.getState().home.countsLoaded).toBe(false);

    (document.getElementById('home-counts-reload') as HTMLButtonElement).click();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store?.getState().home.countsLoaded).toBe(true);
    expect(document.getElementById('home-counts-error')).toBeNull();
    expect(document.querySelector('.home__summary')).not.toBeNull();
  });

  test('E2E seam: counts 注入済み（countsLoaded）なら起動時読込を行わない', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { documents: 4 } as AppState['counts'],
      documents: { ...createInitialState().documents, records: [], studies: [] },
    });
    const { deps, fetchMock } = createCountsDeps();
    await bootstrapApp(asWindow(stub), deps);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('プロジェクト未選択なら起動時読込を行わない', async () => {
    const stub = createWindowStub();
    const { deps, fetchMock } = createCountsDeps();
    await bootstrapApp(asWindow(stub), deps);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// #/pilot（S6）の配線
// ---------------------------------------------------------------------------

describe('bootstrapApp: #/pilot', () => {
  // パネルのモジュールキャッシュを毎回破棄する（キーボードリスナの後始末）
  afterEach(async () => {
    const { disposeVerificationPanelCache } = await import(
      '../../../src/app/views/verificationPanel'
    );
    disposeVerificationPanelCache();
  });

  const FIELD = {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldId: 'f-total',
    fieldIndex: 1,
    section: 'methods',
    fieldName: 'sample_size_total',
    fieldLabel: '総サンプルサイズ',
    entityLevel: 'study' as const,
    dataType: 'integer' as const,
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: '総 N を抽出',
    example: null,
    aiGenerated: false,
    note: null,
  };

  const DOC_RECORD = {
    documentId: 'doc-1',
    studyId: 'study-1',
    documentRole: 'article' as const,
    driveFileId: 'drive-1',
    sourceFileId: 'src-1',
    filename: 'smith2020.pdf',
    pmid: null,
    doi: null,
    textRef: 'https://drive.google.com/file/d/txt-1/view',
    textStatus: 'ok' as const,
    pageCount: 10,
    charCount: 20000,
    importedAt: '2026-07-02T00:00:00Z',
    importedBy: 'tester@example.com',
    note: null,
  };

  const STUDY_RECORD = {
    studyId: 'study-1',
    reviewSet: null,
    studyLabel: 'Smith 2020',
    registrationId: null,
    createdAt: 't0',
    createdBy: 'tester@example.com',
    note: null,
  };

  const SCHEMA_VERSION_ROW = {
    schemaVersion: 1,
    parentVersion: null,
    protocolVersion: 1,
    createdByType: 'user_edit' as const,
    createdAt: 't0',
    createdBy: 'tester@example.com',
    note: null,
  };

  const RUN = {
    runId: 'run-1',
    runType: 'pilot' as const,
    schemaVersion: 1,
    studyIds: ['study-1', 'study-x'],
    provider: 'gemini',
    requestedModel: 'gemini-test',
    modelVersion: null,
    inputMode: 'text_only' as const,
    status: 'done' as const,
    startedAt: 't1',
    finishedAt: 't2',
    tokensIn: null,
    tokensOut: null,
    costEstimate: null,
    fieldIds: null,
    warnings: null,
  };

  function pilotPreloaded(pilotPatch: Partial<AppState['pilot']> = {}): Partial<AppState> {
    return {
      currentProject: PROJECT,
      counts: { schemaVersions: 1, documents: 1 } as AppState['counts'],
      documents: {
        records: [DOC_RECORD],
        studies: [STUDY_RECORD],
      } as unknown as AppState['documents'],
      schema: {
        versions: [SCHEMA_VERSION_ROW],
        currentFields: [FIELD],
      } as unknown as AppState['schema'],
      pilot: pilotPatch as AppState['pilot'],
    };
  }

  test('パイロットの一覧への追加をサービスへ渡す', async () => {
    const add = jest.spyOn(pilotOutcomeService, 'addPilotOutcome').mockResolvedValue(undefined);
    const field = { ...FIELD, entityLevel: 'outcome_result' as const };
    const outcomeList = { schemaVersion: 1, outcomes: [], currentIds: new Set<string>(), aliasToId: new Map(), everIds: new Set<string>() };
    const stub = createWindowStub(pilotPreloaded({
      run: { ...RUN, provider: 'gemini' }, runFields: [field], evidence: [], verifyStudyId: 'study-1', outcomeList,
      verification: {
        quoteSetRows: [], quoteEvidence: [], study: STUDY_RECORD,
        documents: [{ document: { ...DOC_RECORD, excluded: false, exclusionReason: null, exclusionNote: null, excludedAt: null }, extractedPages: [], extractedTextError: null }],
        fields: [field], evidence: [], decisions: [], annotator: 'tester@example.com',
        annotatorType: 'human_with_ai', schemaVersion: 1, canEditSchema: true, outcomeList,
        armStructure: { version: 1, arms: [{ armKey: 'arm:1', armName: '全体' }] },
        loadPdfView: async () => ({ pdf: null, pdfError: null, textPages: [] }),
        retryPdfView: async () => ({ pdf: null, pdfError: null, textPages: [] }),
      },
    }));
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    try {
      const store = await bootstrapApp(asWindow(stub), deps);
      stub.location.hash = '#/pilot';
      stub.fireHashChange();
      await flush();
      const label = document.querySelector<HTMLInputElement>('#verify-outcome-label')!;
      label.value = 'Sleep';
      label.dispatchEvent(new Event('input'));
      document.querySelector<HTMLButtonElement>('#verify-outcome-add-button')!.click();
      expect(add).toHaveBeenCalledWith(store, deps, expect.objectContaining({ outcomeId: 'sleep', addedVia: 'pilot_verify' }));
      await flush();
    } finally {
      add.mockRestore();
    }
  });

  test('seedState は pilot スライスも部分注入でマージする', async () => {
    const stub = createWindowStub({ pilot: { model: 'gemini-x' } as AppState['pilot'] });
    const state = await seedState(asWindow(stub));
    expect(state.pilot.model).toBe('gemini-x');
    expect(state.pilot.running).toBe(false); // 他フィールドは既定を維持
  });

  test('#/pilot 入場で既定選択が適用され、選択・モデル・実行が配線されている', async () => {
    const stub = createWindowStub(pilotPreloaded());
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = await bootstrapApp(asWindow(stub), deps);

    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();

    // 既定選択（テキスト層ありの先頭 = study-1）
    expect(store?.getState().pilot.selectedStudyIds).toEqual(['study-1']);
    const checkbox = document.querySelector(
      '#pilot-documents input[type="checkbox"]',
    ) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    // 選択解除の配線
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    expect(store?.getState().pilot.selectedStudyIds).toEqual([]);

    // モデル変更の配線（プルダウン → store）
    const model = document.getElementById('pilot-model') as HTMLSelectElement;
    model.value = 'gemini-2.0-flash';
    model.dispatchEvent(new Event('change'));
    expect(store?.getState().pilot.model).toBe('gemini-2.0-flash');

    // 実行の配線（API キー未設定 → インラインエラー）
    const box = document.querySelector(
      '#pilot-documents input[type="checkbox"]',
    ) as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    (document.getElementById('pilot-run') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('pilot-run-error')?.textContent).toContain(
      'Gemini API キーが未設定です',
    );
  });

  test('#/pilot の対象項目チェックリストが配線され、画面再入場のたびに全選択へ戻る（issue #80）', async () => {
    const stub = createWindowStub(pilotPreloaded());
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = await bootstrapApp(asWindow(stub), deps);

    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();

    // 既定は全選択（null）
    expect(store?.getState().pilot.selectedFieldIds).toBeNull();
    const fieldCheckbox = document.querySelector<HTMLInputElement>('.pilot__field-checkbox');
    const pageImages = document.querySelector<HTMLInputElement>('#pilot-page-images')!;
    expect(pageImages.checked).toBe(false);
    pageImages.checked = true;
    pageImages.dispatchEvent(new Event('change'));
    expect(store?.getState().pilot.pageImages).toBe(true);
    expect(fieldCheckbox?.checked).toBe(true);

    // 単一項目の解除が配線されている
    fieldCheckbox!.checked = false;
    fieldCheckbox!.dispatchEvent(new Event('change'));
    expect(store?.getState().pilot.selectedFieldIds).toEqual([]);

    // section 見出しの全選択トグルが配線されている
    document.querySelector<HTMLButtonElement>('.pilot__field-section-toggle')?.click();
    expect(store?.getState().pilot.selectedFieldIds).toBeNull();

    // section 折りたたみが配線されている
    const collapseButton = document.querySelector<HTMLButtonElement>('.pilot__field-collapse');
    expect(collapseButton?.getAttribute('aria-expanded')).toBe('true');
    collapseButton?.click();
    expect(store?.getState().pilot.collapsedFieldSections).toEqual(['methods']);

    // 別ルートへ移動して #/pilot へ戻ると全選択・全展開へリセットされる（A-4）
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();
    expect(store?.getState().pilot.selectedFieldIds).toBeNull();
    expect(store?.getState().pilot.collapsedFieldSections).toEqual([]);
    expect(store?.getState().pilot.pageImages).toBe(false);
  });

  test('#/pilot の検証セクション（study 切替セレクタ / 再試行）が配線されている', async () => {
    const stub = createWindowStub(
      pilotPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        // run は study 単位（studyIds）。study 切替セレクタは studies を study_id で引く（v0.10）
        run: { ...RUN, studyIds: ['study-1', 'study-x'] },
        runFields: [FIELD],
        evidence: [],
        // 一覧に無い study の読込失敗を残した状態（再試行の対象）。loadPilotVerification は
        // study 未発見時に verifyStudyId を変えない
        verifyStudyId: 'study-x',
        verifyError: 'study study-x が見つかりません',
      } as Partial<AppState['pilot']>),
    );
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();

    // study 切替セレクタは run の study を study_label 表示で並べる
    const select = document.getElementById('pilot-verify-study') as HTMLSelectElement;
    expect(select.options.length).toBe(1);
    expect(select.options[0]?.textContent).toBe('Smith 2020');
    expect(select.options[0]?.value).toBe('study-1');
    // 読込失敗の表示
    expect(document.getElementById('pilot-verify-error')?.textContent).toContain('study-x');

    // 再試行の配線（verifyStudyId は study-x のまま → 一覧に無く再度同じエラー）
    (document.getElementById('pilot-verify-retry') as HTMLButtonElement).click();
    await flush();
    expect(store?.getState().pilot.verifyError).toContain('study-x が見つかりません');

    // verifyStudyId が無いときの再試行は何もしない
    const current = store?.getState();
    store?.setState({
      pilot: { ...(current as AppState).pilot, verifyStudyId: null, verifyError: 'まだエラー' },
    });
    (document.getElementById('pilot-verify-retry') as HTMLButtonElement).click();
    await flush();
    expect(store?.getState().pilot.verifyError).toBe('まだエラー');

    // セレクタで実在 study へ切替（onSelectVerifyStudy）→ loadPilotVerification 起動
    const freshSelect = document.getElementById('pilot-verify-study') as HTMLSelectElement;
    freshSelect.value = 'study-1';
    freshSelect.dispatchEvent(new Event('change'));
    await flush();
    expect(store?.getState().pilot.verifyStudyId).toBe('study-1');
  });

  test.each(adjudicateRefreshCases)('#/pilot の判定保存（onDecision）と群構成確定（onArmConfirm）が配線されている（$action → $route）', async ({ route, action }) => {
    const ARM_FIELD = {
      ...FIELD,
      fieldId: 'f-arm-n',
      fieldIndex: 2,
      fieldName: 'arm_n',
      fieldLabel: '群の N',
      entityLevel: 'arm' as const,
    };
    const OUTCOME_FIELD = {
      ...FIELD,
      fieldId: 'f-out-event',
      fieldIndex: 3,
      section: 'outcomes',
      fieldName: 'event_count',
      fieldLabel: 'イベント数',
      entityLevel: 'outcome_result' as const,
    };
    const verification = {
      quoteSetRows: [],
      study: STUDY_RECORD,
      documents: [{ document: DOC_RECORD, extractedPages: [], extractedTextError: null }],
      loadPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      retryPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      fields: [FIELD, ARM_FIELD, OUTCOME_FIELD],
      evidence: [
        {
          quoteTheme: null,
          quoteSeq: null,
          section: null,
          evidenceId: 'ev-1',
          runId: 'run-1',
          studyId: 'study-1',
          documentId: 'doc-1',
          fieldId: 'f-total',
          entityKey: '-',
          value: '120',
          notReported: false,
          quote: null,
          page: null,
          confidence: null,
          anchorStatus: null,
          bboxPage: null,
          bbox: null,
        },
        {
          quoteTheme: null,
          quoteSeq: null,
          section: null,
          evidenceId: 'ev-arm',
          runId: 'run-1',
          studyId: 'study-1',
          documentId: 'doc-1',
          fieldId: 'f-arm-n',
          entityKey: 'arm:1',
          value: '50',
          notReported: false,
          quote: null,
          page: null,
          confidence: null,
          anchorStatus: null,
          bboxPage: null,
          bbox: null,
        },
      ],
      decisions: [],
      annotator: 'tester@example.com',
      schemaVersion: 1,
      armStructure: null,
    };
    const stub = createWindowStub(
      pilotPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        run: { ...RUN, studyIds: ['study-1'] },
        runFields: [FIELD],
        evidence: verification.evidence,
        verifyStudyId: 'study-1',
        verification,
      } as unknown as Partial<AppState['pilot']>),
    );
    // StudyData ヘッダを返す fake（判定保存の upsert が読む。v0.10: 先頭列は study_id）
    const { deps, fetchMock } = createFakeDeps([
      ['study_id', 'annotator', 'annotator_type', 'schema_version', 'run_id', 'updated_at'],
    ]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();

    // 埋め込み検証パネルの承認ボタン → 判定保存
    const accept = document.querySelector('.verify__action--accept') as HTMLButtonElement;
    accept.click();
    await flush();
    await flush();

    const urls = () => fetchMock.mock.calls.map((call) => decodeURIComponent(String(call[0])));
    expect(urls().some((url) => url.includes('Decisions') && url.includes(':append'))).toBe(true);
    expect(store?.getState().pilot.studyValues).toEqual({ sample_size_total: '120' });
    expect(document.querySelector('.verify__chip--accept')).not.toBeNull();

    if (action === 'decision') {
      await expectAdjudicateRefresh(stub, deps, route);
      return;
    }

    // 群構成の確定 → ArmStructures への追記まで配線されている
    const nameInput = document.querySelector('.verify__arm-name') as HTMLInputElement;
    nameInput.value = '介入群';
    nameInput.dispatchEvent(new Event('change'));
    (document.getElementById('verify-arm-confirm') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(urls().some((url) => url.includes('ArmStructures!A1:append'))).toBe(true);

    if (action === 'arms') {
      await expectAdjudicateRefresh(stub, deps, route);
      return;
    }

    // アウトカム追加 → 予約 Decision の追記まで配線されている
    const decisionAppendCount = () =>
      urls().filter((url) => url.includes('Decisions') && url.includes(':append')).length;
    const beforeOutcomeAdd = decisionAppendCount();
    const outcomeTab = [...document.querySelectorAll<HTMLButtonElement>('.verify__tab')].find(
      (button) => button.textContent === 'アウトカム',
    );
    expect(outcomeTab).toBeDefined();
    outcomeTab!.click();
    (document.getElementById('verify-outcome-add-button') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(decisionAppendCount()).toBeGreaterThan(beforeOutcomeAdd);
    await expectAdjudicateRefresh(stub, deps, route);
  });

  test('#/pilot の「AI で再特定」（issue #94）が persistPilotRelocateQuote に配線されている', async () => {
    // createFakeDeps の既定 loadApiKey は null（未設定）を返すため、relocateQuoteService は
    // LLM を呼ばず missingApiKeyMessage で not_found を返す。ctx.pilot.onRelocateQuote →
    // persistPilotRelocateQuote → relocateQuoteService.relocateQuote までの配線を
    // 実 LLM 呼び出し無しで確認できる
    const verification = {
      quoteSetRows: [],
      study: STUDY_RECORD,
      documents: [
        {
          document: DOC_RECORD,
          extractedPages: [{ page: 1, text: 'a total of 120 patients were randomised' }],
          extractedTextError: null,
        },
      ],
      loadPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      retryPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      fields: [FIELD],
      evidence: [
        {
          quoteTheme: null,
          quoteSeq: null,
          section: null,
          evidenceId: 'ev-1',
          runId: 'run-1',
          studyId: 'study-1',
          documentId: 'doc-1',
          fieldId: 'f-total',
          entityKey: '-',
          value: '120',
          notReported: false,
          quote: 'mistyped quote not in the text',
          page: 1,
          confidence: 'high',
          anchorStatus: 'failed',
          bboxPage: null,
          bbox: null,
        },
      ],
      decisions: [],
      annotator: 'tester@example.com',
      schemaVersion: 1,
      armStructure: null,
    };
    const stub = createWindowStub(
      pilotPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        run: { ...RUN, studyIds: ['study-1'] },
        runFields: [FIELD],
        evidence: verification.evidence,
        verifyStudyId: 'study-1',
        verification,
      } as unknown as Partial<AppState['pilot']>),
    );
    const { deps } = createFakeDeps([
      ['study_id', 'annotator', 'annotator_type', 'schema_version', 'run_id', 'updated_at'],
    ]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();

    const relocateButton = document.querySelector<HTMLButtonElement>('.verify__quote-relocate');
    expect(relocateButton).not.toBeNull();
    relocateButton!.click();
    await flush();
    await flush();
    expect(document.querySelector('.verify__quote-relocate-not-found')?.textContent).toBe(
      'AI でも見つかりませんでした。本文内検索をお試しください',
    );
  });

  test('#/pilot のレイアウトモードトグルが onChangeLayoutMode（setPilotLayoutMode）に配線されている', async () => {
    const verification = {
      quoteSetRows: [],
      study: STUDY_RECORD,
      documents: [{ document: DOC_RECORD, extractedPages: [], extractedTextError: null }],
      loadPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      retryPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      fields: [FIELD],
      evidence: [],
      decisions: [],
      annotator: 'tester@example.com',
      schemaVersion: 1,
      armStructure: null,
    };
    const stub = createWindowStub(
      pilotPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        run: { ...RUN, studyIds: ['study-1'] },
        runFields: [FIELD],
        evidence: [],
        verifyStudyId: 'study-1',
        verification,
      } as unknown as Partial<AppState['pilot']>),
    );
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();

    const toggle = document.getElementById('verify-layout-toggle') as HTMLButtonElement;
    expect(toggle.textContent).toBe('リスト表示に切替'); // 既定 focus
    toggle.click();
    await flush();
    expect(store?.getState().pilot.layoutMode).toBe('list');

    // 左右スプリッタのドラッグが onChangePaneLayout（setPilotPaneLayout）に配線されている（issue #193）。
    // 未設定時の開始比率は実測（leftPane 幅 / panesEl 幅）のため、leftPane 側も stub する（issue #193 F1）
    const splitter = document.querySelector('.verify__splitter--vertical') as HTMLElement;
    const panes = document.querySelector('.verify__panes') as HTMLElement;
    const leftPane = document.querySelector('.verify__pane--pdf') as HTMLElement;
    panes.getBoundingClientRect = jest.fn(
      () =>
        ({ width: 1200, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
    );
    leftPane.getBoundingClientRect = jest.fn(
      () =>
        ({ width: 700, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
    );
    splitter.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, bubbles: true }));
    splitter.dispatchEvent(new MouseEvent('pointermove', { clientX: 160, bubbles: true }));
    splitter.dispatchEvent(new MouseEvent('pointerup', { clientX: 160, bubbles: true }));
    await flush();
    expect(store?.getState().pilot.paneLayout.pdfPaneRatio).toBeCloseTo(700 / (1200 - 12) + 60 / (1200 - 12));
  });

  test('#/pilot の保存競合検出バナー（issue #64）の「再読み込み」は埋め込み検証を読み直す', async () => {
    const verification = {
      quoteSetRows: [],
      study: STUDY_RECORD,
      documents: [{ document: DOC_RECORD, extractedPages: [], extractedTextError: null }],
      loadPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      retryPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      fields: [FIELD],
      evidence: [],
      decisions: [],
      annotator: 'tester@example.com',
      schemaVersion: 1,
      armStructure: null,
    };
    const stub = createWindowStub(
      pilotPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        run: { ...RUN, studyIds: ['study-1'] },
        runFields: [FIELD],
        evidence: [],
        verifyStudyId: 'study-1',
        verification,
        conflictMessage: '読み込み後に別の場所で更新されています。再読み込みしてから判定し直してください',
      } as unknown as Partial<AppState['pilot']>),
    );
    const { deps, fetchMock } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();

    expect(document.getElementById('verify-conflict-warning')?.textContent).toContain(
      '読み込み後に別の場所で更新されています',
    );
    const callsBefore = fetchMock.mock.calls.length;
    (document.getElementById('verify-conflict-reload') as HTMLButtonElement).click();
    await flush();
    await flush();
    // onReloadVerification → loadPilotVerification が再度データ束を読みに行く
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  test('#/pilot の保存競合検出バナーの「再読み込み」は verifyStudyId が無ければ何もしない', async () => {
    const verification = {
      quoteSetRows: [],
      study: STUDY_RECORD,
      documents: [{ document: DOC_RECORD, extractedPages: [], extractedTextError: null }],
      loadPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      retryPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      fields: [FIELD],
      evidence: [],
      decisions: [],
      annotator: 'tester@example.com',
      schemaVersion: 1,
      armStructure: null,
    };
    const stub = createWindowStub(
      pilotPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        run: { ...RUN, studyIds: ['study-1'] },
        runFields: [FIELD],
        evidence: [],
        verifyStudyId: null,
        verification,
        conflictMessage: '読み込み後に別の場所で更新されています。再読み込みしてから判定し直してください',
      } as unknown as Partial<AppState['pilot']>),
    );
    const { deps, fetchMock } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();

    const callsBefore = fetchMock.mock.calls.length;
    (document.getElementById('verify-conflict-reload') as HTMLButtonElement).click();
    await flush();
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  test('#/pilot 入場で履歴の最新 run を自動読込する（既存データを最初からにしない）', async () => {
    const historyRun = { ...RUN, runId: 'run-hist', studyIds: [] };
    const stub = createWindowStub(
      pilotPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        history: [historyRun],
        historyInitialized: false,
        run: null,
      } as unknown as Partial<AppState['pilot']>),
    );
    // Evidence ヘッダを返す fake（自動読込は Evidence + SchemaFields を読む）
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Evidence]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();
    await flush();
    await flush();
    expect(store?.getState().pilot.run?.runId).toBe('run-hist');
    expect(store?.getState().pilot.historyInitialized).toBe(true);
  });

  test('#/pilot の履歴項目クリックで過去 run を読み込む（onSelectRun）', async () => {
    const historyRun = { ...RUN, runId: 'run-hist', studyIds: [] };
    const stub = createWindowStub(
      pilotPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        history: [historyRun],
        historyInitialized: true, // 自動読込は抑止し、クリック経路のみ観測する
        run: null,
      } as unknown as Partial<AppState['pilot']>),
    );
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Evidence]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();
    (document.querySelector('.pilot__history-open') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(store?.getState().pilot.run?.runId).toBe('run-hist');
  });

  test('#/pilot の履歴読み込み失敗 → 再読み込みの配線（onReloadHistory）', async () => {
    const stub = createWindowStub(
      pilotPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        history: [],
        historyInitialized: true,
        historyError: 'boom',
      } as unknown as Partial<AppState['pilot']>),
    );
    // ExtractionRuns ヘッダを返す fake（再読み込みは readPilotRuns が読む）
    const { deps } = createFakeDeps([[...SHEET_HEADERS.ExtractionRuns]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/pilot';
    stub.fireHashChange();
    await flush();
    expect(document.getElementById('pilot-history-error')?.textContent).toContain('boom');
    (document.getElementById('pilot-history-reload') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(store?.getState().pilot.historyError).toBeNull();
    expect(store?.getState().pilot.history).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// #/extract（S7）の配線
// ---------------------------------------------------------------------------

describe('bootstrapApp: #/extract', () => {
  beforeEach(() => {
    installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
  });

  const FIELD = {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldId: 'f-total',
    fieldIndex: 1,
    section: 'methods',
    fieldName: 'sample_size_total',
    fieldLabel: '総サンプルサイズ',
    entityLevel: 'study' as const,
    dataType: 'integer' as const,
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: '総 N を抽出',
    example: null,
    aiGenerated: false,
    note: null,
  };

  const DOC_RECORD = {
    documentId: 'doc-1',
    studyId: 'study-1',
    documentRole: 'article' as const,
    driveFileId: 'drive-1',
    sourceFileId: 'src-1',
    filename: 'smith2020.pdf',
    pmid: null,
    doi: null,
    textRef: 'https://drive.google.com/file/d/txt-1/view',
    textStatus: 'ok' as const,
    pageCount: 10,
    charCount: 20000,
    importedAt: '2026-07-02T00:00:00Z',
    importedBy: 'tester@example.com',
    note: null,
  };

  const STUDY_RECORD = {
    studyId: 'study-1',
    reviewSet: null,
    studyLabel: 'Smith 2020',
    registrationId: null,
    createdAt: 't0',
    createdBy: 'tester@example.com',
    note: null,
  };

  function extractPreloaded(extractPatch: Partial<AppState['extract']> = {}): Partial<AppState> {
    return {
      currentProject: PROJECT,
      counts: { schemaVersions: 1, documents: 1, pilotRuns: 1 } as AppState['counts'],
      documents: {
        records: [DOC_RECORD],
        studies: [STUDY_RECORD],
      } as unknown as AppState['documents'],
      schema: {
        versions: [
          {
            schemaVersion: 1,
            parentVersion: null,
            protocolVersion: 1,
            createdByType: 'user_edit',
            createdAt: 't0',
            createdBy: 'tester@example.com',
            note: null,
          },
        ],
        currentFields: [FIELD],
      } as unknown as AppState['schema'],
      extract: extractPatch as AppState['extract'],
    };
  }

  test('seedState は extract スライスも部分注入でマージする', async () => {
    const stub = createWindowStub({ extract: { model: 'gemini-x' } as AppState['extract'] });
    const state = await seedState(asWindow(stub));
    expect(state.extract.model).toBe('gemini-x');
    expect(state.extract.running).toBe(false); // 他フィールドは既定を維持
  });

  test('#/extract 入場で既定選択が適用され、選択・モデル・実行確認 → 実行が配線されている', async () => {
    const stub = createWindowStub(extractPreloaded());
    const { deps, fetchMock } = createFakeDeps([[...SHEET_HEADERS.ExtractionRuns]]);
    deps.loadApiKey = async () => 'api-key';
    const store = await bootstrapApp(asWindow(stub), deps);

    stub.location.hash = '#/extract';
    stub.fireHashChange();
    await flush();

    // ExtractionRuns と予算・全用途の使用量を読んで既定選択する。
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(store?.getState().extract.selectedStudyIds).toEqual(['study-1']);

    // 選択解除 / 再選択の配線
    const checkbox = document.querySelector(
      '#extract-studies input[type="checkbox"]',
    ) as HTMLInputElement;
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    expect(store?.getState().extract.selectedStudyIds).toEqual([]);
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));

    // 全選択/全解除トグルの配線（issue #180）: 未抽出（study-1）が選択済みのため「全解除」表示
    const toggleAll = document.getElementById('extract-studies-toggle') as HTMLButtonElement;
    expect(toggleAll.textContent).toBe('全解除');
    toggleAll.click();
    expect(store?.getState().extract.selectedStudyIds).toEqual([]);
    // 再度クリックして未抽出（study-1）を選び直し、以降のフローへの影響を残さない
    const toggleAllAgain = document.getElementById('extract-studies-toggle') as HTMLButtonElement;
    expect(toggleAllAgain.textContent).toBe('未抽出をすべて選択');
    toggleAllAgain.click();
    expect(store?.getState().extract.selectedStudyIds).toEqual(['study-1']);

    // モデル変更の配線（プルダウン → store）
    const model = document.getElementById('extract-model') as HTMLSelectElement;
    model.value = 'gemini-2.0-flash';
    model.dispatchEvent(new Event('change'));
    expect(store?.getState().extract.model).toBe('gemini-2.0-flash');

    // 実行 → 確認カード → キャンセルの配線
    (document.getElementById('extract-run') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('extract-confirm')).not.toBeNull();
    (document.getElementById('extract-confirm-cancel') as HTMLButtonElement).click();
    expect(document.getElementById('extract-confirm')).toBeNull();

    // 確認 → 実行の配線（fake fetch は Protocol タブを返せない → runError 表示で観測）
    (document.getElementById('extract-run') as HTMLButtonElement).click();
    await flush();
    (document.getElementById('extract-confirm-run') as HTMLButtonElement).click();
    await flush();
    expect(store?.getState().extract.runError).not.toBeNull();
    expect(document.getElementById('extract-run-error')).not.toBeNull();
  });

  test('#/extract の対象項目チェックリストが配線され、画面再入場・対象再読込のたびに全選択へ戻る（issue #80）', async () => {
    const stub = createWindowStub(extractPreloaded());
    const { deps } = createFakeDeps([[...SHEET_HEADERS.ExtractionRuns]]);
    const store = await bootstrapApp(asWindow(stub), deps);

    stub.location.hash = '#/extract';
    stub.fireHashChange();
    await flush();

    // 既定は全選択（null）
    expect(store?.getState().extract.selectedFieldIds).toBeNull();
    const fieldCheckbox = document.querySelector<HTMLInputElement>('.extract__field-checkbox');
    const pageImages = document.querySelector<HTMLInputElement>('#extract-page-images')!;
    expect(pageImages.checked).toBe(false);
    pageImages.checked = true;
    pageImages.dispatchEvent(new Event('change'));
    expect(store?.getState().extract.pageImages).toBe(true);
    expect(fieldCheckbox?.checked).toBe(true);

    // 単一項目の解除が配線されている
    fieldCheckbox!.checked = false;
    fieldCheckbox!.dispatchEvent(new Event('change'));
    expect(store?.getState().extract.selectedFieldIds).toEqual([]);

    // section 見出しの全選択トグルが配線されている
    document.querySelector<HTMLButtonElement>('.extract__field-section-toggle')?.click();
    expect(store?.getState().extract.selectedFieldIds).toBeNull();

    // section 折りたたみが配線されている
    const collapseButton = document.querySelector<HTMLButtonElement>('.extract__field-collapse');
    expect(collapseButton?.getAttribute('aria-expanded')).toBe('true');
    collapseButton?.click();
    expect(store?.getState().extract.collapsedFieldSections).toEqual(['methods']);

    // 対象再読込（#extract-reload は読み込み失敗時のみ表示されるため、選択解除 → onReloadTargets
    // 相当の force 再読込を直接呼ぶのと同じ経路 = 再度 #/extract へ入場することで検証する（A-4）
    fieldCheckbox!.checked = false;
    fieldCheckbox!.dispatchEvent(new Event('change'));
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();
    stub.location.hash = '#/extract';
    stub.fireHashChange();
    await flush();
    expect(store?.getState().extract.selectedFieldIds).toBeNull();
    expect(store?.getState().extract.collapsedFieldSections).toEqual([]);
    expect(store?.getState().extract.pageImages).toBe(false);
  });

  test('#/extract の再試行と再読み込みが配線されている', async () => {
    const stub = createWindowStub(
      extractPreloaded({
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        extractedStudyIds: ['study-1'],
        run: {
          runId: 'run-1',
          runType: 'full',
          schemaVersion: 1,
          studyIds: ['study-1'],
          provider: 'gemini',
          requestedModel: 'gemini-test',
          modelVersion: null,
          inputMode: 'text_only',
          status: 'partial_failure',
          startedAt: 't1',
          finishedAt: 't2',
          tokensIn: null,
          tokensOut: null,
          costEstimate: null,
        },
        studyRows: [
          {
            studyId: 'study-1',
            status: 'failed',
            completedBatches: 1,
            totalBatches: 1,
            detail: 'api_error（500）',
          },
        ],
      } as Partial<AppState['extract']>),
    );
    const { deps, fetchMock } = createFakeDeps([[...SHEET_HEADERS.ExtractionRuns]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/extract';
    stub.fireHashChange();
    await flush();

    // 再試行の配線（API キー未設定 → インラインエラーで観測）
    (document.querySelector('.extract__retry') as HTMLButtonElement).click();
    await flush();
    expect(store?.getState().extract.runError).toContain('Gemini API キーが未設定です');

    // 読み込み失敗 → 再読み込みの配線（documents + ExtractionRuns を強制再取得 +
    // フィールド選択チェックリストも全選択へリセットする。issue #80 A-4）
    const current = store?.getState() as AppState;
    store?.setState({
      extract: { ...current.extract, loadError: 'boom', selectedFieldIds: [] },
    });
    const callsBefore = fetchMock.mock.calls.length;
    (document.getElementById('extract-reload') as HTMLButtonElement).click();
    await flush();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(store?.getState().extract.selectedFieldIds).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// #/verify（S8）の配線
// ---------------------------------------------------------------------------

describe('bootstrapApp: #/verify・#/dashboard', () => {
  test('完了後の人数読込は通常取得で、保存済みでも次の不一致一覧は強制取得する', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps } = createVerifyFakeDeps(BASE_TABS);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();
    jest.mocked(loadAdjudicateTargets).mockClear();
    expect(loadAdjudicateTargets).not.toHaveBeenCalled();
    (document.querySelector('.verify__action--accept') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(loadAdjudicateTargets).toHaveBeenCalledWith(store, deps);
    expect(pendingWrites.getPendingWriteCount()).toBe(0);
    jest.mocked(loadAdjudicateTargets).mockClear();
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();
    await flush();
    expect(loadAdjudicateTargets).toHaveBeenCalledTimes(1);
    expect(loadAdjudicateTargets).toHaveBeenCalledWith(store, deps, { force: true });
  });
  afterEach(async () => {
    const { disposeVerificationPanelCache } = await import(
      '../../../src/app/views/verificationPanel'
    );
    disposeVerificationPanelCache();
  });

  const FIELD_ROW = [
    '1',
    'f-total',
    '1',
    'methods',
    'sample_size_total',
    '総サンプルサイズ',
    'study',
    'integer',
    '',
    '',
    'TRUE',
    '総 N を抽出',
    '',
    'FALSE',
    '',
  ];
  const ARM_FIELD_ROW = [
    '1',
    'f-arm-n',
    '2',
    'outcomes',
    'arm_n',
    '群の N',
    'arm',
    'integer',
    '',
    '',
    'TRUE',
    '群別 N を抽出',
    '',
    'FALSE',
    '',
  ];
  const OUTCOME_FIELD_ROW = [
    '1',
    'f-out-event',
    '3',
    'outcomes',
    'event_count',
    'イベント数',
    'outcome_result',
    'integer',
    '',
    '',
    'TRUE',
    'イベント数を抽出',
    '',
    'FALSE',
    '',
  ];
  const EVIDENCE_ROW = [
    'ev-1',
    'run-1',
    'study-1',
    'f-total',
    'doc-1',
    '-',
    '120',
    'FALSE',
    'a total of 120',
    '1',
    'high',
    'exact',
  ];
  const RUN_ROW = [
    'run-1',
    'pilot',
    '1',
    'study-1',
    'gemini',
    'gemini-test',
    '',
    'text_only',
    'done',
    't1',
    't2',
    '',
    '',
    '',
  ];

  const DOC_RECORD_1 = {
    documentId: 'doc-1',
    studyId: 'study-1',
    documentRole: 'article' as const,
    driveFileId: 'drive-1',
    sourceFileId: 'src-1',
    filename: 'smith2020.pdf',
    pmid: null,
    doi: null,
    textRef: 'ref',
    textStatus: 'ok' as const,
    pageCount: 2,
    charCount: 1000,
    importedAt: 't0',
    importedBy: 'tester@example.com',
    note: null,
  };
  const DOC_RECORD_2 = { ...DOC_RECORD_1, documentId: 'doc-2', studyId: 'study-2' };

  /** タブ名で values をルーティングする Sheets/Drive スタブ */
  function createVerifyFakeDeps(
    tabValues: Record<string, string[][]>,
    options: { failEvidence?: boolean; failStudyData?: boolean } = {},
  ): { deps: AppDeps; fetchMock: jest.Mock } {
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = decodeURIComponent(String(input));
      const method = (init as RequestInit | undefined)?.method ?? 'GET';
      if (options.failEvidence && url.includes('/values/Evidence')) {
        return { ok: false, status: 500, json: async () => ({}), text: async () => 'boom' };
      }
      if (options.failStudyData && url.includes('/values/StudyData')) {
        return { ok: false, status: 500, json: async () => ({}), text: async () => 'boom' };
      }
      let json: unknown = {};
      if (url.includes('fields=sheets.properties.title')) {
        // 存在するタブ = Meta + tabValues のキー（ArmStructures を渡さなければ旧プロジェクト相当）
        json = {
          sheets: ['Meta', ...Object.keys(tabValues)].map((title) => ({ properties: { title } })),
        };
      } else if (method === 'GET' && url.includes('values:batchGet') && url.includes('Decisions!1:1')) {
        json = { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] };
      } else if (method === 'GET' && url.includes('values:batchGet') && url.includes('SchemaVersions')) {
        json = schemaBatch(url, tabValues);
      } else if (method === 'GET' && url.includes('/values/')) {
        const tab = Object.keys(tabValues).find((name) => url.includes(`/values/${name}`));
        json = { values: tab === undefined ? [] : tabValues[tab] };
      }
      return { ok: true, status: 200, json: async () => json, text: async () => '' };
    });
    const { deps } = createFakeDeps([]);
    deps.google = { fetch: fetchMock as unknown as typeof fetch, getAccessToken: async () => 'token' };
    return { deps, fetchMock };
  }

  function verifyPreloaded(documents = [DOC_RECORD_1]): Partial<AppState> {
    return {
      currentProject: PROJECT,
      // #/verify の入場ガードは確定スキーマ + 取り込み済み文献の有無で判定する（Evidence 起点
      // ではなくなった。AI 抽出が全滅した study も検証画面へ入れるようにするため）
      counts: { schemaVersions: 1, documents: documents.length, evidenceRows: 1 } as AppState['counts'],
      documents: { records: documents } as unknown as AppState['documents'],
    };
  }

  const BASE_TABS: Record<string, string[][]> = {
    Evidence: [[...SHEET_HEADERS.Evidence], EVIDENCE_ROW],
    ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns], RUN_ROW],
    Decisions: [[...SHEET_HEADERS.Decisions]],
    SchemaFields: [[...SHEET_HEADERS.SchemaFields], FIELD_ROW],
    StudyData: [['study_id', 'annotator', 'annotator_type', 'schema_version', 'run_id', 'updated_at']],
    // 楽観ロックの期待値取得（issue #64）のため loadVerificationBundle が ResultsData も読む
    ResultsData: [[...SHEET_HEADERS.ResultsData]],
    Studies: [[...SHEET_HEADERS.Studies], STUDY_ROW],
  };

  test('質問送信コールバックが送信サービスへ配線され、入力と開閉を再描画で保持する', async () => {
    disposeAskPaperPanelCache();
    const stub = createWindowStub(verifyPreloaded());
    const { deps } = createVerifyFakeDeps(BASE_TABS);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();
    const details = document.querySelector('#ask-paper') as HTMLDetailsElement;
    details.open = true;
    const input = document.querySelector('#ask-paper-input') as HTMLTextAreaElement;
    input.value = '人数を教えて';
    input.dispatchEvent(new Event('input'));
    input.blur();
    store!.setState({});
    expect((document.querySelector('#ask-paper') as HTMLDetailsElement).open).toBe(true);
    expect((document.querySelector('#ask-paper-input') as HTMLTextAreaElement).value).toBe(
      '人数を教えて',
    );
    (document.querySelector('#ask-paper-send') as HTMLButtonElement).click();
    expect(sendAskPaperQuestion).toHaveBeenCalledWith(
      store,
      deps,
      expect.objectContaining({
        studyId: 'study-1',
        question: '人数を教えて',
        fields: expect.any(Array),
        documents: expect.any(Array),
      }),
    );
  });
  test('#/verify 入場で一覧を読み込み、?study= なしは先頭 study を開く', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps } = createVerifyFakeDeps(BASE_TABS);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();

    const select = document.getElementById('verify-study') as HTMLSelectElement;
    expect(select.options[0]?.textContent).toBe('Smith 2020（判定済み 0 / 1）');
    expect(store?.getState().verify.selectedStudyId).toBe('study-1');
    // ?study= なし入場でも既定 study を URL へ書き戻す（replaceState 経由。共有・リロード可能に）
    expect(stub.history.replaceState).toHaveBeenCalledWith(null, '', '#/verify?study=study-1');
    expect(stub.location.hash).toBe('#/verify?study=study-1');
    // PDF はスタブで開けない → pdfError 側のペインでフォームは使える
    expect(document.querySelector('.verify__panes')).not.toBeNull();
    expect(document.querySelector('.verify__pdf-error')).not.toBeNull();

    // レイアウトモードトグルが onChangeLayoutMode（setVerifyLayoutMode）に配線されている（issue #38）
    const toggle = document.getElementById('verify-layout-toggle') as HTMLButtonElement;
    expect(toggle.textContent).toBe('リスト表示に切替'); // 既定 focus
    toggle.click();
    await flush();
    expect(store?.getState().verify.layoutMode).toBe('list');

    // 左右スプリッタのドラッグが onChangePaneLayout（setVerifyPaneLayout）に配線されている（issue #193）。
    // 未設定時の開始比率は実測（leftPane 幅 / panesEl 幅）のため、leftPane 側も stub する（issue #193 F1）
    const splitter = document.querySelector('.verify__splitter--vertical') as HTMLElement;
    const panes = document.querySelector('.verify__panes') as HTMLElement;
    const leftPane = document.querySelector('.verify__pane--pdf') as HTMLElement;
    panes.getBoundingClientRect = jest.fn(
      () =>
        ({ width: 1200, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
    );
    leftPane.getBoundingClientRect = jest.fn(
      () =>
        ({ width: 700, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
    );
    splitter.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, bubbles: true }));
    splitter.dispatchEvent(new MouseEvent('pointermove', { clientX: 160, bubbles: true }));
    splitter.dispatchEvent(new MouseEvent('pointerup', { clientX: 160, bubbles: true }));
    await flush();
    expect(store?.getState().verify.paneLayout.pdfPaneRatio).toBeCloseTo(700 / (1200 - 12) + 60 / (1200 - 12));

    // 同じ状態での再 hashchange は再読込しない（alreadyShown）
    const decisionsReads = () =>
      (deps.google.fetch as unknown as jest.Mock).mock.calls.filter(([url]) =>
        decodeURIComponent(String(url)).includes('/values/Decisions'),
      ).length;
    const before = decisionsReads();
    stub.fireHashChange();
    await flush();
    expect(decisionsReads()).toBe(before);
  });

  test('保存の競合検出バナー（issue #64）の「再読み込み」は表示中 study を読み直す', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps, fetchMock } = createVerifyFakeDeps(BASE_TABS);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();
    expect(store?.getState().verify.selectedStudyId).toBe('study-1');

    // 検出ロジック自体は verificationService.test.ts で検証済み。ここではバナー表示 →
    // 再読み込みボタンの配線（onReloadVerification → openVerifyStudy）だけを確認する
    store?.setState({
      verify: {
        ...(store.getState() as AppState).verify,
        conflictMessage: '読み込み後に別の場所で更新されています。再読み込みしてから判定し直してください',
      },
    });
    await flush();
    expect(document.getElementById('verify-conflict-warning')?.textContent).toContain(
      '読み込み後に別の場所で更新されています',
    );

    const callsBefore = fetchMock.mock.calls.length;
    (document.getElementById('verify-conflict-reload') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(store?.getState().verify.conflictMessage).toBeNull();
    expect(document.getElementById('verify-conflict-warning')).toBeNull();
  });

  test('保存の競合検出バナーの「再読み込み」は selectedStudyId が無ければ何もしない', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps, fetchMock } = createVerifyFakeDeps(BASE_TABS);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();

    // 通常は起こらない防御的なケース（selectedStudyId が無いのに verification は残っている）を
    // 直接注入して「何もしない」分岐を確認する
    store?.setState({
      verify: {
        ...(store.getState() as AppState).verify,
        selectedStudyId: null,
        conflictMessage: '読み込み後に別の場所で更新されています。再読み込みしてから判定し直してください',
      },
    });
    await flush();

    const callsBefore = fetchMock.mock.calls.length;
    (document.getElementById('verify-conflict-reload') as HTMLButtonElement).click();
    await flush();
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  test('?entity= だけの入場は既定 study を補い ?entity= を保って書き戻す', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps } = createVerifyFakeDeps(BASE_TABS);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify?entity=-';
    stub.fireHashChange();
    await flush();
    await flush();
    expect(store?.getState().verify.selectedStudyId).toBe('study-1');
    // study は既定で補い、セル単位ディープリンクの entity は維持する
    expect(stub.history.replaceState).toHaveBeenCalledWith(
      null,
      '',
      '#/verify?study=study-1&entity=-',
    );
    expect(stub.location.hash).toBe('#/verify?study=study-1&entity=-');
  });

  test('セレクタ切替は hash 書き換え → ?study= の study を開く（直リンクと同経路）', async () => {
    const stub = createWindowStub(verifyPreloaded([DOC_RECORD_1, DOC_RECORD_2]));
    const tabs = {
      ...BASE_TABS,
      Studies: [
        [...SHEET_HEADERS.Studies],
        STUDY_ROW,
        ['study-2', 'Jones 2021', '', 't0', 'tester@example.com', ''],
      ],
      Evidence: [
        [...SHEET_HEADERS.Evidence],
        EVIDENCE_ROW,
        ['ev-2', 'run-1', 'study-2', 'f-total', 'doc-2', '-', '99', 'FALSE', '', '', '', ''],
      ],
    };
    const { deps } = createVerifyFakeDeps(tabs);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();
    expect(store?.getState().verify.selectedStudyId).toBe('study-1');

    const select = document.getElementById('verify-study') as HTMLSelectElement;
    select.value = 'study-2';
    select.dispatchEvent(new Event('change'));
    expect(stub.location.hash).toBe('#/verify?study=study-2');
    stub.fireHashChange();
    await flush();
    await flush();
    expect(store?.getState().verify.selectedStudyId).toBe('study-2');
  });

  test('owner の自分の担当のみ切替は対象を読み直す', async () => {
    const initial = createInitialState();
    const stub = createWindowStub({
      ...verifyPreloaded(),
      reviewSets: {
        ...initial.reviewSets,
        sets: [
          {
            setId: 'group-1',
            studyIds: ['study-1'],
            reviewerEmails: ['other@example.com'],
            seed: null,
            updatedBy: 'owner@example.com',
            updatedAt: 't0',
          },
        ],
      },
    });
    const { deps } = createVerifyFakeDeps({
      ...BASE_TABS,
      Documents: [[...SHEET_HEADERS.Documents], DOC_ROW],
      Studies: [[...SHEET_HEADERS.Studies], [...STUDY_ROW.slice(0, 6), 'group-1']],
    });
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();
    const toggle = document.getElementById('verify-assigned-only') as HTMLInputElement;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    await flush();
    await flush();
    expect(store.getState().verify.assignedOnly).toBe(true);
    expect(store.getState().verify.targets).toEqual([]);
  });

  test.each(['owner', 'reviewer_with_ai', 'reviewer_independent', 'adjudicator'] as const)(
    '担当外の深いリンクは %s の先頭の担当研究へ退避する',
    async (role) => {
      const initial = createInitialState();
      const stub = createWindowStub({
        ...verifyPreloaded([DOC_RECORD_1, { ...DOC_RECORD_2, studyId: 'outside' }]),
        role: { ...initial.role, role, folderAccessGranted: true },
        reviewSets: {
          ...initial.reviewSets,
          sets: [
            {
              setId: 'group-1',
              studyIds: ['study-1'],
              reviewerEmails: ['tester@example.com'],
              seed: null,
              updatedBy: 'tester@example.com',
              updatedAt: 't0',
            },
          ],
        },
        verify: { ...initial.verify, assignedOnly: role === 'owner' },
      });
      const { deps } = createVerifyFakeDeps({
        ...BASE_TABS,
        Studies: [
          [...SHEET_HEADERS.Studies],
          [...STUDY_ROW.slice(0, 6), 'group-1'],
          ['outside', ...STUDY_ROW.slice(1, 6), 'group-2'],
        ],
        Evidence: [
          [...SHEET_HEADERS.Evidence],
          EVIDENCE_ROW,
          ['ev-2', 'run-1', 'outside', 'f-total', 'doc-2', ...EVIDENCE_ROW.slice(5)],
        ],
        SchemaVersions: [
          [...SHEET_HEADERS.SchemaVersions],
          ['1', '', '1', 'user_edit', 't0', 'tester@example.com', ''],
        ],
      });
      const store = await bootstrapApp(asWindow(stub), deps);
      jest.mocked(loadAdjudicateTargets).mockClear();
      stub.location.hash = '#/verify?study=outside&entity=arm:1';
      stub.fireHashChange();
      await flush();
      await flush();
      expect(store?.getState().verify.selectedStudyId).toBe('study-1');
      expect(stub.location.hash).toBe('#/verify?study=study-1&entity=arm%3A1');
      expect(store?.getState().verify.verifyError).toBeNull();
      expect(loadAdjudicateTargets).not.toHaveBeenCalled();
    },
  );

  test('担当セット確認中に URL の研究が変わったら古い同期は研究を開かない', async () => {
    const initial = createInitialState();
    const stub = createWindowStub({
      ...verifyPreloaded([DOC_RECORD_1, DOC_RECORD_2]),
      role: { ...initial.role, role: 'reviewer_with_ai', folderAccessGranted: true },
      reviewSets: {
        ...initial.reviewSets,
        sets: [{
          setId: 'group-1',
          studyIds: ['study-1', 'study-2'],
          reviewerEmails: ['tester@example.com'],
          seed: null,
          updatedBy: 'tester@example.com',
          updatedAt: 't0',
        }],
      },
    });
    const { deps } = createVerifyFakeDeps({
      ...BASE_TABS,
      Studies: [
        [...SHEET_HEADERS.Studies],
        [...STUDY_ROW.slice(0, 6), 'group-1'],
        ['study-2', ...STUDY_ROW.slice(1, 6), 'group-1'],
      ],
      // study-2 も検証対象に入れる（Evidence が無いと先頭の研究へ戻す分岐を通り、判定に届かない）
      Evidence: [
        [...SHEET_HEADERS.Evidence],
        EVIDENCE_ROW,
        ['ev-2', 'run-1', 'study-2', 'f-total', 'doc-2', ...EVIDENCE_ROW.slice(5)],
      ],
      SchemaVersions: [
        [...SHEET_HEADERS.SchemaVersions],
        ['1', '', '1', 'user_edit', 't0', 'tester@example.com', ''],
      ],
    });
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    stub.location.hash = '#/verify?study=study-1';
    stub.fireHashChange();
    await flush();
    await flush();
    const latest = store.getState().verify.verification;
    expect(latest).not.toBeNull();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const reviewSetStudies = reviewSetServices.reviewSetStudies;
    const studiesSpy = jest.spyOn(reviewSetServices, 'reviewSetStudies')
      .mockImplementationOnce(async (...args) => {
        const studies = await reviewSetStudies(...args);
        await gate;
        return studies;
      });
    const openSpy = jest.spyOn(verifyServices, 'openVerifyStudy');
    try {
      stub.location.hash = '#/verify?study=study-2';
      stub.fireHashChange();
      await flush();
      expect(studiesSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).not.toHaveBeenCalled();

      stub.location.hash = '#/verify?study=study-1';
      stub.fireHashChange();
      await flush();
      await flush();
      release();
      await flush();
      await flush();

      expect(openSpy).not.toHaveBeenCalled();
      expect(stub.location.hash).toBe('#/verify?study=study-1');
      expect(store.getState().verify.selectedStudyId).toBe('study-1');
      expect(store.getState().verify.verification).toBe(latest);
      expect(store.getState().verify.verifyLoading).toBe(false);
    } finally {
      release();
      studiesSpy.mockRestore();
      openSpy.mockRestore();
    }
  });

  test.each(['owner', 'reviewer_with_ai', 'reviewer_independent', 'adjudicator'] as const)(
    '起動時は %s の担当セットを素材ローダーより先に読み込む',
    async (role) => {
      const initial = createInitialState();
      const stub = createWindowStub({
        ...verifyPreloaded(),
        role: { ...initial.role, role, folderAccessGranted: true },
        reviewSets: { ...initial.reviewSets },
      });
      const { deps, fetchMock } = createVerifyFakeDeps({
        ...BASE_TABS,
        Meta: [
          [...SHEET_HEADERS.Meta],
          ['p1', 'テスト SR', 'sheet-1', 'folder-1', '1.0', 't0', 'owner@example.com'],
        ],
        Documents: [[...SHEET_HEADERS.Documents], DOC_ROW],
        ReviewSets: [
          [...SHEET_HEADERS.ReviewSets],
          ['group-1', 'tester@example.com', '', 'owner@example.com', 't0', 'study-1'],
          ['group-2', 'tester@example.com', '', 'tampered@example.com', 't0', 'study-1'],
        ],
        Studies: [[...SHEET_HEADERS.Studies], [...STUDY_ROW.slice(0, 6), 'group-1']],
        SchemaVersions: [
          [...SHEET_HEADERS.SchemaVersions],
          ['1', '', '1', 'user_edit', 't0', 'owner@example.com', ''],
        ],
      });
      const store = await bootstrapApp(asWindow(stub), deps);
      await flush();
      expect(store?.getState().reviewSets).toMatchObject({
        sets: [expect.objectContaining({ setId: 'group-1' })],
        ignoredCount: 1,
      });
      stub.location.hash = '#/verify';
      stub.fireHashChange();
      await flush();
      await flush();
      expect(store?.getState().verify.targets).toHaveLength(1);
      const urls = fetchMock.mock.calls.map(([url]) => decodeURIComponent(String(url)));
      const setsIndex = urls.findIndex((url) => url.includes('/values/ReviewSets'));
      expect(setsIndex).toBeGreaterThanOrEqual(0);
      expect(urls.findIndex((url) => url.includes('/values/Decisions'))).toBeGreaterThan(setsIndex);
    },
  );
  test('非 owner は起動時のセット読込失敗を Home と検証に表示して対象を出さない', async () => {
    const initial = createInitialState();
    const stub = createWindowStub({
      ...verifyPreloaded(),
      role: { ...initial.role, role: 'reviewer_with_ai', folderAccessGranted: true },
      reviewSets: { ...initial.reviewSets },
    });
    const { deps, fetchMock } = createVerifyFakeDeps({
      ...BASE_TABS,
      Documents: [[...SHEET_HEADERS.Documents]],
    });
    const store = await bootstrapApp(asWindow(stub), deps);
    await flush();
    expect(store?.getState().home.assignedProgressError).toContain('Meta タブが空');
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    expect(store?.getState().verify.targets).toBeNull();
    expect(store?.getState().verify.loadError).toContain('Meta タブが空');
    expect(
      fetchMock.mock.calls.some(([url]) =>
        decodeURIComponent(String(url)).includes('/values/Evidence'),
      ),
    ).toBe(false);
  });

  test('非 owner の検証再試行はセットを強制読込して担当範囲だけを復元する', async () => {
    const initial = createInitialState();
    const stub = createWindowStub({
      ...verifyPreloaded(),
      role: { ...initial.role, role: 'reviewer_with_ai', folderAccessGranted: true },
      reviewSets: { ...initial.reviewSets, error: 'セット読込失敗' },
    });
    const { deps, fetchMock } = createVerifyFakeDeps({
      ...BASE_TABS,
      Meta: [
        [...SHEET_HEADERS.Meta],
        ['p1', 'テスト SR', 'sheet-1', 'folder-1', '1.0', 't0', 'owner@example.com'],
      ],
      Documents: [[...SHEET_HEADERS.Documents], DOC_ROW],
      ReviewSets: [
        [...SHEET_HEADERS.ReviewSets],
        ['group-1', 'tester@example.com', '42', 'owner@example.com', 't0'],
      ],
      Studies: [[...SHEET_HEADERS.Studies], [...STUDY_ROW.slice(0, 6), 'group-1']],
    });
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    expect(document.getElementById('verify-error')?.textContent).toContain('セット読込失敗');
    (document.getElementById('verify-retry') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(store.getState().reviewSets.error).toBeNull();
    expect(store.getState().verify.targets?.map((target) => target.study.studyId)).toEqual([
      'study-1',
    ]);
    const urls = fetchMock.mock.calls.map(([url]) => decodeURIComponent(String(url)));
    expect(urls.findIndex((url) => url.includes('/values/ReviewSets'))).toBeLessThan(
      urls.findIndex((url) => url.includes('/values/Evidence')),
    );
  });

  test.each([true, false])('文書一覧のキャッシュ有無によらず entity 未指定でも担当外リンクを退避する（%s）', async (cached) => {
    const initial = createInitialState();
    const stub = createWindowStub({
      ...verifyPreloaded(),
      documents: { ...initial.documents },
      verify: { ...initial.verify, assignedOnly: true },
      reviewSets: {
        ...initial.reviewSets,
        sets: [
          {
            setId: 'calibration',
            studyIds: ['study-1'],
            reviewerEmails: [],
            seed: null,
            updatedBy: 'tester@example.com',
            updatedAt: 't0',
          },
        ],
      },
    });
    const { deps } = createVerifyFakeDeps({
      ...BASE_TABS,
      Documents: [[...SHEET_HEADERS.Documents], DOC_ROW],
      Studies: [[...SHEET_HEADERS.Studies], [...STUDY_ROW.slice(0, 6), 'calibration']],
    });
    const store = await bootstrapApp(asWindow(stub), deps);
    if (cached) {
      store!.setState({ documents: { ...store!.getState().documents,
        records: await readDocuments(store!.getState().currentProject!.spreadsheetId, deps.google),
      } });
    } else {
      // 一覧の読込完了とルート同期の間に文書キャッシュが無効化された場合。
      const unsubscribe = store!.subscribe(() => {
        const state = store!.getState();
        if (state.verify.targets !== null) {
          unsubscribe();
          store!.setState({ documents: { ...state.documents, records: null } });
        }
      });
    }
    stub.location.hash = '#/verify?study=outside';
    stub.fireHashChange();
    await flush();
    await flush();
    expect(store?.getState().verify.selectedStudyId).toBe('study-1');
    expect(stub.location.hash).toBe('#/verify?study=study-1');
  });
  test('owner のセット読込失敗時は従来の未知 study エラーを維持する', async () => {
    const initial = createInitialState();
    const stub = createWindowStub({
      ...verifyPreloaded(),
      reviewSets: { ...initial.reviewSets, error: 'セット読込失敗' },
      verify: { ...initial.verify, assignedOnly: true },
    });
    const { deps } = createVerifyFakeDeps(BASE_TABS);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify?study=outside';
    stub.fireHashChange();
    await flush();
    await flush();
    expect(store?.getState().verify.verifyError).toContain('outside が見つかりません');
  });
  test('セットロード中にロールが失効したら進捗ローダーへ進まない', async () => {
    const spy = jest
      .spyOn(reviewSetServices, 'loadReviewSets')
      .mockImplementationOnce(async (store) => {
        store.setState({ role: { ...store.getState().role, error: '失効' } });
      });
    try {
      const stub = createWindowStub(verifyPreloaded());
      const { deps, fetchMock } = createVerifyFakeDeps(BASE_TABS);
      await bootstrapApp(asWindow(stub), deps);
      expect(document.getElementById('app-role-error')).not.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  test('?study= が存在しない study なら #verify-error を出し、選び直せる', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps } = createVerifyFakeDeps(BASE_TABS);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify?study=study-9';
    stub.fireHashChange();
    await flush();
    await flush();
    expect(store?.getState().verify.verifyError).toContain('study-9 が見つかりません');
    expect(document.getElementById('verify-error')?.textContent).toContain('study-9');
    expect(document.getElementById('verify-study')).not.toBeNull();
  });

  test('一覧読み込み失敗は #verify-error + 再試行が force 再読込につながる', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps, fetchMock } = createVerifyFakeDeps(BASE_TABS, { failEvidence: true });
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();
    expect(document.getElementById('verify-error')?.textContent).toContain(
      '検証対象を読み込めませんでした',
    );

    const callsBefore = fetchMock.mock.calls.length;
    (document.getElementById('verify-retry') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(document.getElementById('verify-error')).not.toBeNull(); // 依然失敗のまま
  });

  test('検証データ読込失敗（verifyError）後の同一 hash 再発火は再読込しない', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps, fetchMock } = createVerifyFakeDeps(BASE_TABS, { failStudyData: true });
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify?study=study-1';
    stub.fireHashChange();
    await flush();
    await flush();
    expect(store?.getState().verify.selectedStudyId).toBe('study-1');
    expect(store?.getState().verify.verifyError).toContain('HTTP 500');

    const callsBefore = fetchMock.mock.calls.length;
    stub.fireHashChange(); // alreadyShown（verifyError あり）→ 再読込しない
    await flush();
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  test.each(adjudicateRefreshCases)('判定と群構成確定がサービス層の書き込みまで配線されている（$action → $route）', async ({ route, action }) => {
    const stub = createWindowStub(verifyPreloaded());
    const tabs = {
      ...BASE_TABS,
      SchemaFields: [[...SHEET_HEADERS.SchemaFields], FIELD_ROW, ARM_FIELD_ROW, OUTCOME_FIELD_ROW],
      Evidence: [
        [...SHEET_HEADERS.Evidence],
        EVIDENCE_ROW,
        ['ev-arm', 'run-1', 'study-1', 'f-arm-n', 'doc-1', 'arm:1', '50', 'FALSE', '', '', '', ''],
      ],
    };
    const { deps, fetchMock } = createVerifyFakeDeps(tabs);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();

    const urls = () => fetchMock.mock.calls.map((call) => decodeURIComponent(String(call[0])));

    // 判定（study セルの承認）→ StudyData upsert + Decisions 追記
    (document.querySelector('.verify__action--accept') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(urls().some((url) => url.includes('Decisions') && url.includes(':append'))).toBe(true);

    if (action === 'decision') {
      await expectAdjudicateRefresh(stub, deps, route);
      return;
    }

    // 群構成の確定 → ArmStructures タブ作成（旧プロジェクト）+ 追記
    const nameInput = document.querySelector('.verify__arm-name') as HTMLInputElement;
    nameInput.value = '介入群';
    nameInput.dispatchEvent(new Event('change'));
    (document.getElementById('verify-arm-confirm') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(urls().some((url) => url.includes(':batchUpdate'))).toBe(true);
    expect(urls().some((url) => url.includes('ArmStructures!A1:append'))).toBe(true);

    if (action === 'arms') {
      await expectAdjudicateRefresh(stub, deps, route);
      return;
    }

    // アウトカム追加 → 予約 Decision の追記まで配線されている
    const decisionAppendCount = () =>
      urls().filter((url) => url.includes('Decisions') && url.includes(':append')).length;
    const beforeOutcomeAdd = decisionAppendCount();
    const outcomeTab = [...document.querySelectorAll<HTMLButtonElement>('.verify__tab')].find(
      (button) => button.textContent === 'アウトカム',
    );
    expect(outcomeTab).toBeDefined();
    outcomeTab!.click();
    (document.getElementById('verify-outcome-add-button') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(decisionAppendCount()).toBeGreaterThan(beforeOutcomeAdd);
    await expectAdjudicateRefresh(stub, deps, route);
  });

  test('引用の削除が QuoteSets への追記まで配線されている', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps, fetchMock } = createVerifyFakeDeps({ ...BASE_TABS,
      Evidence: [[...SHEET_HEADERS.Evidence], [...EVIDENCE_ROW.slice(0, 8), 'quote', '1', 'high', 'exact']],
    });
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();
    document.querySelector<HTMLButtonElement>('.verify__quote-remove')!.click();
    await flush();
    await flush();
    expect(fetchMock.mock.calls.some(([url]) => decodeURIComponent(String(url)).includes('QuoteSets!A1:append'))).toBe(true);
    expect(document.querySelector('.verify__quote-empty')).not.toBeNull();
    expect(document.querySelector('.verify__quote-error')).toBeNull();
  });

  test('#/verify の「AI で再特定」（issue #94）が persistVerifyRelocateQuote に配線されている', async () => {
    // createFakeDeps 系の既定 fetch では Drive のテキスト取得も API キーも用意されないため、
    // relocateQuoteService はいずれかの早期 not_found 経路（extracted_texts 空 or API キー未設定）
    // で完了する。ここでは ctx.verify.onRelocateQuote → persistVerifyRelocateQuote →
    // relocateQuoteService.relocateQuote までの配線が実際に呼ばれることだけを確認する
    const stub = createWindowStub(verifyPreloaded());
    const failedEvidenceRow = [
      'ev-1',
      'run-1',
      'study-1',
      'f-total',
      'doc-1',
      '-',
      '120',
      'FALSE',
      'mistyped quote not present in the text',
      '1',
      'high',
      'failed',
    ];
    const tabs = { ...BASE_TABS, Evidence: [[...SHEET_HEADERS.Evidence], failedEvidenceRow] };
    const { deps } = createVerifyFakeDeps(tabs);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify';
    stub.fireHashChange();
    await flush();
    await flush();

    const relocateButton = document.querySelector<HTMLButtonElement>('.verify__quote-relocate');
    expect(relocateButton).not.toBeNull();
    relocateButton!.click();
    await flush();
    await flush();
    expect(document.querySelector('.verify__quote-relocate-not-found')?.textContent).toBe(
      'AI でも見つかりませんでした。本文内検索をお試しください',
    );
  });

  test('?entity= ディープリンクは verify スライスへ写り、該当タブへ切替える', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const tabs = {
      ...BASE_TABS,
      SchemaFields: [[...SHEET_HEADERS.SchemaFields], FIELD_ROW, ARM_FIELD_ROW],
      Evidence: [
        [...SHEET_HEADERS.Evidence],
        EVIDENCE_ROW,
        ['ev-arm', 'run-1', 'study-1', 'f-arm-n', 'doc-1', 'arm:1', '50', 'FALSE', '', '', '', ''],
      ],
      // 群構成は確定済み（未確定だとロック中タブへのディープリンクは無視される）
      ArmStructures: [
        [...SHEET_HEADERS.ArmStructures],
        ['study-1', '1', 'arm:1', '介入群', 'tester@example.com', 'human_with_ai', 't0', ''],
      ],
    };
    const { deps } = createVerifyFakeDeps(tabs);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/verify?study=study-1&entity=arm:1';
    stub.fireHashChange();
    await flush();
    await flush();
    await flush(); // focusEntity は DOM 接続後の microtask で適用される

    expect(store?.getState().verify.deepLinkEntityKey).toBe('arm:1');
    expect(document.querySelector('.verify__tab--active')?.textContent).toBe('群（arm）');
    const focused = document.querySelector('.verify__cell--focused') as HTMLElement;
    expect(focused.querySelector('.verify__cell-label')?.textContent).toBe('群の N');
  });

  test('#/dashboard 入場で集計を読み込み、セルが ?study=&entity= ディープリンクを持つ', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps, fetchMock } = createVerifyFakeDeps(BASE_TABS);
    const store = await bootstrapApp(asWindow(stub), deps);
    let finishDashboard!: () => void;
    const originalLoad = dashboardService.loadDashboard;
    const dashboardLoad = jest.spyOn(dashboardService, 'loadDashboard').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => { finishDashboard = resolve; });
      await originalLoad(...args);
    });
    jest.mocked(loadAdjudicateTargets).mockClear();
    stub.location.hash = '#/dashboard';
    stub.fireHashChange();
    await flush();
    expect(loadAdjudicateTargets).not.toHaveBeenCalled();
    finishDashboard();
    await flush();
    await flush();
    dashboardLoad.mockRestore();

    expect(store?.getState().dashboard.data?.rows).toHaveLength(1);
    expect(document.querySelector('[data-tour="export-data-progress"]')?.id).toBe('dashboard-progress');
    expect(document.querySelector('#dashboard-summary')?.textContent).toContain('検証進捗（自分の判定）');
    const link = document.querySelector('#dashboard-matrix a');
    expect(link?.getAttribute('href')).toBe('#/verify?study=study-1&entity=-');
    expect(loadAdjudicateTargets).toHaveBeenCalledWith(store, deps);

    // 同じ状態での再 hashchange は再読込しない（読込済みガード）
    const callsBefore = fetchMock.mock.calls.length;
    stub.fireHashChange();
    await flush();
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  test.each(['reviewer_with_ai', 'reviewer_independent', 'adjudicator'] as const)(
    '非オーナーはダッシュボードへ遷移しても人数を読み込まない: %s', async (role) => {
      const initial = createInitialState();
      const stub = createWindowStub({ ...verifyPreloaded(),
        role: { ...initial.role, role, folderAccessGranted: true } });
      const { deps } = createVerifyFakeDeps(BASE_TABS);
      await bootstrapApp(asWindow(stub), deps);
      jest.mocked(loadAdjudicateTargets).mockClear();
      stub.location.hash = '#/dashboard';
      stub.fireHashChange();
      await flush();
      expect(loadAdjudicateTargets).not.toHaveBeenCalled();
      expect(document.querySelector('#dashboard-matrix')).toBeNull();
    },
  );

  test('#/dashboard の読み込み失敗は #dashboard-load-error + 再読み込みで force 再取得する', async () => {
    const stub = createWindowStub(verifyPreloaded());
    const { deps, fetchMock } = createVerifyFakeDeps(BASE_TABS, { failEvidence: true });
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/dashboard';
    stub.fireHashChange();
    await flush();
    await flush();
    expect(document.getElementById('dashboard-load-error')?.textContent).toContain(
      '進捗を読み込めませんでした',
    );

    const callsBefore = fetchMock.mock.calls.length;
    (document.getElementById('dashboard-reload') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(document.getElementById('dashboard-load-error')).not.toBeNull(); // 依然失敗のまま
  });
});

// ---------------------------------------------------------------------------
// #/export（S10）の配線
// ---------------------------------------------------------------------------

describe('bootstrapApp: #/export', () => {
  const loadExportDataMock = loadExportData as jest.Mock;
  const selectExportFormatMock = selectExportFormat as jest.Mock;
  const requestExportGenerateMock = requestExportGenerate as jest.Mock;
  const confirmExportGenerateMock = confirmExportGenerate as jest.Mock;
  const cancelExportWarningMock = cancelExportWarning as jest.Mock;
  const downloadExportResultMock = downloadExportResult as jest.Mock;
  const changeMethodsLanguageMock = changeMethodsLanguage as jest.Mock;
  const changeMethodsWorkflowMock = changeMethodsWorkflow as jest.Mock;
  const copyMethodsTextMock = copyMethodsText as jest.Mock;

  beforeEach(() => {
    installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
  });

  function makeBuilt(format: ClassicExportFormat): BuiltExport {
    return {
      format,
      csv: 'csv',
      header: ['study_label'],
      previewRows: [['Smith 2020']],
      rowCount: 1,
      studyCount: 1,
      unverifiedCellCount: format === 'results_long' ? null : 0,
      skippedStudyLabels: [],
      droppedRowCount: 0,
    };
  }

  function exportPreloaded(exportPatch: Partial<AppState['export']> = {}): Partial<AppState> {
    return {
      currentProject: PROJECT,
      counts: {
        documents: 1,
        protocolVersions: 1,
        schemaVersions: 1,
        pilotRuns: 1,
        evidenceRows: 1,
        dataRows: 1, // #/export のガード（ui-flow.md §4）
      },
      export: exportPatch as AppState['export'],
    };
  }

  test('#/export 入場で素材読込を起動し、各操作をサービスへ委譲する', async () => {
    const stub = createWindowStub(
      exportPreloaded({
        built: {
          study_wide: makeBuilt('study_wide'),
          results_long: makeBuilt('results_long'),
          audit: makeBuilt('audit'),
          evidence_quotes: makeBuilt('evidence_quotes'),
        },
        schemaVersion: 2,
        methodsFacts: {
          toolVersion: '1.2.3',
          aiDraft: false,
          draftModelIds: [],
          draftProviders: [],
          modelIds: ['gemini-3.5-flash-001'],
          temperatures: [],
          reasoningEfforts: [],
          modelIdsIncludeRequested: false,
          providers: ['Gemini'],
          includedStudyCount: 3,
          extractedStudyCount: 3,
          partialStudyCount: 0,
          pilotStudyCount: 3,
          revisedAfterPilot: false,
          formRevisionCount: 0,
          scannedDocumentCount: 0,
          pilotRevisionCount: 0,
          chatAssistDecisionCount: 0,
          unverifiedCellCount: 0,
          humanWithAiAnnotatorCount: 2,
          humanIndependentAnnotatorCount: 0,
          hasConsensus: true,
        },
      }),
    );
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/export';
    stub.fireHashChange();
    expect(loadExportDataMock).toHaveBeenCalledWith(store, deps);

    const draft = document.getElementById('export-draft') as HTMLInputElement;
    draft.checked = true;
    draft.dispatchEvent(new Event('change'));
    expect(setExportDraft).toHaveBeenCalledWith(store, true);

    // 形式ラジオ切替 → selectExportFormat
    const radios = document.querySelectorAll<HTMLInputElement>('#export-format input[type=radio]');
    (radios[2] as HTMLInputElement).dispatchEvent(new Event('change'));
    expect(selectExportFormatMock).toHaveBeenCalledWith(store, 'audit');

    // Methods 文案カード（issue #67）: 言語タブ / ワークフロートグル / コピー
    (document.getElementById('methods-lang-ja') as HTMLButtonElement).click();
    expect(changeMethodsLanguageMock).toHaveBeenCalledWith(store, 'ja');
    (document.getElementById('methods-workflow-dual') as HTMLButtonElement).click();
    expect(changeMethodsWorkflowMock).toHaveBeenCalledWith(store, 'dual');
    (document.getElementById('methods-copy') as HTMLButtonElement).click();
    expect(copyMethodsTextMock).toHaveBeenCalledWith(store, deps);

    // 生成 → requestExportGenerate
    (document.getElementById('export-generate') as HTMLButtonElement).click();
    expect(requestExportGenerateMock).toHaveBeenCalledWith(store, deps);

    // 警告ダイアログ → confirm / cancel
    store?.setState({ export: { ...store.getState().export, confirmingWarning: true } });
    (document.getElementById('export-warning-continue') as HTMLButtonElement).click();
    expect(confirmExportGenerateMock).toHaveBeenCalledWith(store, deps);
    (document.getElementById('export-warning-cancel') as HTMLButtonElement).click();
    expect(cancelExportWarningMock).toHaveBeenCalledWith(store);

    // 結果カード → downloadExportResult
    store?.setState({
      export: {
        ...store.getState().export,
        confirmingWarning: false,
        result: {
          format: 'study_wide',
          filename: 'study_wide_20260703-090000.csv',
          fileRef: 'https://drive/file-1',
          rowCount: 1,
          exportedAt: '2026-07-03T09:00:00.000Z',
          csv: 'csv',
        },
      },
    });
    (document.getElementById('export-download') as HTMLButtonElement).click();
    expect(downloadExportResultMock).toHaveBeenCalledWith(store);
  });

  test('#/export の読み込み失敗は再読み込みで force 再取得を委譲する', async () => {
    const stub = createWindowStub(exportPreloaded({ loadError: '権限がありません' }));
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/export';
    stub.fireHashChange();
    expect(document.getElementById('export-load-error')?.textContent).toContain(
      '権限がありません',
    );
    (document.getElementById('export-reload') as HTMLButtonElement).click();
    expect(loadExportDataMock).toHaveBeenCalledWith(store, deps, { force: true });
  });
});

// ---------------------------------------------------------------------------
// `#/adjudicate`（S12。独立二重レビュー機能 §6・§9 PR3）の配線
// ---------------------------------------------------------------------------

describe('bootstrapApp: #/adjudicate', () => {
  const loadAdjudicateTargetsMock = loadAdjudicateTargets as jest.Mock;
  const openAdjudicateStudyMock = openAdjudicateStudy as jest.Mock;
  const backToAdjudicateListMock = backToAdjudicateList as jest.Mock;
  const updateAdjudicateArmDraftRowMock = updateAdjudicateArmDraftRow as jest.Mock;
  const addAdjudicateArmDraftRowMock = addAdjudicateArmDraftRow as jest.Mock;
  const removeAdjudicateArmDraftRowMock = removeAdjudicateArmDraftRow as jest.Mock;
  const confirmAdjudicateArmsMock = confirmAdjudicateArms as jest.Mock;
  const acceptAllMatchingCellsMock = acceptAllMatchingCells as jest.Mock;
  const adjudicateCellChoiceMock = adjudicateCellChoice as jest.Mock;
  const adjudicateCellCustomValueMock = adjudicateCellCustomValue as jest.Mock;
  const adjudicateCellNotReportedMock = adjudicateCellNotReported as jest.Mock;
  const skipAdjudicateCellMock = skipAdjudicateCell as jest.Mock;
  const unskipAdjudicateCellMock = unskipAdjudicateCell as jest.Mock;
  const undoAdjudicateCellMock = undoAdjudicateCell as jest.Mock;
  const setAdjudicateArmMappingMock = setAdjudicateArmMapping as jest.Mock;
  const setAdjudicateMismatchOnlyFilterMock = setAdjudicateMismatchOnlyFilter as jest.Mock;
  const setAdjudicatePairSelectionMock = setAdjudicatePairSelection as jest.Mock;
  const loadAgreementReportMock = loadAgreementReport as jest.Mock;
  const downloadAgreementCsvMock = downloadAgreementCsv as jest.Mock;

  beforeEach(() => {
    installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
  });

  const CELL = {
    cellKey: JSON.stringify(['f-1', '-']),
    field: {
      maxQuotes: null,
      multiSelect: null,
      schemaVersion: 1,
      fieldId: 'f-1',
      fieldIndex: 1,
      section: 'population',
      fieldName: 'sample_size',
      fieldLabel: '総サンプルサイズ',
      entityLevel: 'study' as const,
      dataType: 'text' as const,
      unit: null,
      allowedValues: null,
      required: false,
      extractionInstruction: '',
      example: null,
      aiGenerated: false,
      note: null,
    },
    entityKey: '-',
    valueA: '120',
    valueB: '130',
    schemaVersionA: 1,
    schemaVersionB: 1,
    matches: false,
    bothEmpty: false,
    schemaVersionMismatch: false,
    noteA: null,
    noteB: null,
  };

  function makeWorking(): AdjudicateWorking {
    return {
      askPaperDocuments: [],
      study: { studyId: 'study-1', reviewSet: null, studyLabel: 'Smith 2020', registrationId: null, createdAt: 't0', createdBy: 'o@example.com', note: null },
      documents: [],
      annotatorA: 'a@example.com',
      annotatorB: 'b@example.com',
      fields: [CELL.field],
      schemaVersion: 1,
      armsA: [],
      armsB: [],
      needsArmConfirmation: false,
      armMapping: [],
      armsMatched: true,
      consensusArmStructure: null,
      armDraft: [],
      cells: [CELL],
      consensusDecisions: [],
      evidence: [],
      skippedCellKeys: [],
      rebuildCells: jest.fn(() => []),
    quoteSetRows: [], quoteEvidence: [], quoteAiEvidence: [], annotatorTypeA: 'human_with_ai', annotatorTypeB: 'human_independent',
    quoteArmRemap: () => new Map(), quoteSaving: [], quoteErrors: [],
      loadPdfView: jest.fn().mockResolvedValue({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      retryPdfView: jest.fn().mockResolvedValue({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
      disposePdf: jest.fn().mockResolvedValue(undefined),
    };
  }


  test('最終の根拠の採用を引用保存サービスへ委譲する', async () => {
    const working = makeWorking();
    working.quoteSetRows = [{
      setId: 'b', savedAt: 't0', savedBy: working.annotatorB, annotator: working.annotatorB,
      annotatorType: 'human_independent', studyId: 'study-1', fieldId: CELL.field.fieldId, entityKey: '-',
      schemaVersion: 1, kind: 'quote', seq: 1, quoteId: 'q', source: 'human', evidenceId: null,
      originAnnotator: null, documentId: null, quote: 'quote text', page: null, section: null, theme: null,
      anchorStatus: null, baseRunId: null,
    }];
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED,
      adjudicate: { ...createInitialState().adjudicate, rows: [], working } });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();
    await flush();
    document.querySelector<HTMLInputElement>('.adjudicate__quote-adopt')!.click();
    expect(saveConsensusQuotes).toHaveBeenCalledWith(store, deps, CELL.cellKey,
      [expect.objectContaining({ quoteId: 'q', originAnnotator: working.annotatorB })]);
  });

  test('#/adjudicate 入場で一覧読込を起動する', async () => {
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();
    await flush();
    expect(loadAdjudicateTargetsMock).toHaveBeenCalledWith(store, deps);
  });

  test('?study= 付きで入場すると openAdjudicateStudy を呼ぶ（選択済みと同じなら呼ばない）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: { ...createInitialState().adjudicate, rows: [] },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate?study=study-1';
    stub.fireHashChange();
    await flush();
    expect(openAdjudicateStudyMock).toHaveBeenCalledWith(store, deps, 'study-1');

    // 同じ study が選択済みなら再度は呼ばない
    store?.setState({ adjudicate: { ...store.getState().adjudicate, selectedStudyId: 'study-1' } });
    openAdjudicateStudyMock.mockClear();
    stub.fireHashChange();
    await flush();
    expect(openAdjudicateStudyMock).not.toHaveBeenCalled();
  });

  test('一覧の再試行ボタンは force 再取得を委譲する', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: { ...createInitialState().adjudicate, loadError: '権限がありません' },
    });
    const { deps } = createFakeDeps([]);
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();
    expect(document.getElementById('adjudicate-error')?.textContent).toContain('権限がありません');
    (document.getElementById('adjudicate-retry') as HTMLButtonElement).click();
    await flush();
    expect(loadAdjudicateTargetsMock).toHaveBeenCalledWith(expect.anything(), deps, {
      force: true,
    });
  });

  test.each(['成功', '失敗', 'やめる', '一覧更新'])('途中で開く操作は保存成功時だけ裁定へ進む（%s）', async (action) => {
    const { study, annotatorA, annotatorB } = makeWorking();
    const stub = createWindowStub({
      currentProject: PROJECT, home: COUNTS_LOADED,
      adjudicate: { ...createInitialState().adjudicate, rows: [{
        study, pair: { kind: 'ready', annotatorA, annotatorB }, pairOptions: null, openedAt: null,
        outsideAnnotators: [], annotatorProgress: [], openingCounts: () => ({ usable: 1, rest: 1 }),
        gate: { ready: false,
          progressA: { annotator: annotatorA, decided: 1, total: 2, complete: false },
          progressB: { annotator: annotatorB, decided: 1, total: 2, complete: false } },
      }] },
    });
    const { deps } = createFakeDeps([]);
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();
    await flush();
    const save = jest.mocked(openStudyForDiscussion).mockClear().mockResolvedValue(action === '成功');
    openAdjudicateStudyMock.mockClear();
    const button = document.querySelector<HTMLButtonElement>('.adjudicate__open-early')!;
    if (action === '一覧更新') store.setState({ adjudicate: { ...store.getState().adjudicate, rows: null } });
    button.click();
    if (action !== '一覧更新') {
      const buttons = document.querySelectorAll<HTMLButtonElement>('#open-early button');
      buttons[action === 'やめる' ? 1 : 0]!.click();
    }
    await flush();
    if (action === '成功' || action === '失敗') expect(save).toHaveBeenCalledWith(store, deps, 'study-1', null);
    else expect(save).not.toHaveBeenCalled();
    expect(document.querySelector('#open-early')).toBeNull();
    if (action === '成功') {
      expect(stub.location.hash).toBe('#/adjudicate?study=study-1');
      stub.fireHashChange();
      await flush();
      expect(openAdjudicateStudyMock).toHaveBeenCalledWith(store, deps, 'study-1');
    } else {
      expect(stub.location.hash).toBe('#/adjudicate');
      expect(openAdjudicateStudyMock).not.toHaveBeenCalled();
    }
  });

  test('一覧の「裁定を開始」は ?study= 付きハッシュへ遷移する', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: {
        ...createInitialState().adjudicate,
        rows: [
          {
            annotatorProgress: [],
            outsideAnnotators: [],
            study: {
              studyId: 'study-9',
              reviewSet: null,
              studyLabel: 'S9',
              registrationId: null,
              createdAt: 't0',
              createdBy: 'o@example.com',
              note: null,
            },
            pair: { kind: 'ready', annotatorA: 'a@example.com', annotatorB: 'b@example.com' },
            gate: {
              progressA: { annotator: 'a@example.com', decided: 1, total: 1, complete: true },
              progressB: { annotator: 'b@example.com', decided: 1, total: 1, complete: true },
              ready: true,
            },
            openedAt: null, openingCounts: null,
            pairOptions: null,
          },
        ],
      },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();
    await flush();
    openAdjudicateStudyMock.mockClear();
    (document.querySelector('.adjudicate__open-button') as HTMLButtonElement).click();
    expect(stub.location.hash).toBe('#/adjudicate?study=study-9');
    expect(openAdjudicateStudyMock).not.toHaveBeenCalled();

    // 直リンクで選択済みの論文でも、同じハッシュの開始ボタンは直接開く。
    store!.setState({ adjudicate: { ...store!.getState().adjudicate, selectedStudyId: 'study-9' } });
    (document.querySelector('.adjudicate__open-button') as HTMLButtonElement).click();
    expect(openAdjudicateStudyMock).toHaveBeenCalledTimes(1);
    expect(openAdjudicateStudyMock).toHaveBeenCalledWith(store, deps, 'study-9');
  });

  test('裁定中画面の各操作をサービスへ委譲する', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: {
        ...createInitialState().adjudicate,
        rows: [],
        working: makeWorking(),
      },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();

    (document.getElementById('adjudicate-back') as HTMLButtonElement).click();
    expect(backToAdjudicateListMock).toHaveBeenCalledWith(store);
    expect(stub.location.hash).toBe('#/adjudicate');

    (document.getElementById('adjudicate-accept-all') as HTMLButtonElement).click();
    expect(acceptAllMatchingCellsMock).toHaveBeenCalledWith(store, deps);

    (document.querySelector('.adjudicate__action--choose-a') as HTMLButtonElement).click();
    expect(adjudicateCellChoiceMock).toHaveBeenCalledWith(store, deps, CELL.cellKey, 'A');
    (document.querySelector('.adjudicate__action--choose-b') as HTMLButtonElement).click();
    expect(adjudicateCellChoiceMock).toHaveBeenCalledWith(store, deps, CELL.cellKey, 'B');

    const customInput = document.querySelector('.adjudicate__custom-input') as HTMLInputElement;
    customInput.value = '第 3 の値';
    (document.querySelector('.adjudicate__action--custom') as HTMLButtonElement).click();
    expect(adjudicateCellCustomValueMock).toHaveBeenCalledWith(store, deps, CELL.cellKey, '第 3 の値');

    (document.querySelector('.adjudicate__action--not-reported') as HTMLButtonElement).click();
    expect(adjudicateCellNotReportedMock).toHaveBeenCalledWith(store, deps, CELL.cellKey);

    (document.querySelector('.adjudicate__action--skip') as HTMLButtonElement).click();
    expect(skipAdjudicateCellMock).toHaveBeenCalledWith(store, CELL.cellKey);

    const filterCheckbox = document.getElementById('adjudicate-filter-mismatch') as HTMLInputElement;
    filterCheckbox.checked = false;
    filterCheckbox.dispatchEvent(new Event('change'));
    expect(setAdjudicateMismatchOnlyFilterMock).toHaveBeenCalledWith(store, false);
  });

  test('裁定済み・スキップ済みセルの取り消し操作をサービスへ委譲する', async () => {
    const workingWithDecision: AdjudicateWorking = {
      ...makeWorking(),
      consensusDecisions: [
        {
          decidedAt: 't1',
          decidedBy: 'judge@example.com',
          studyId: 'study-1',
          fieldId: 'f-1',
          entityKey: '-',
          annotator: 'consensus',
          annotatorType: 'consensus',
          schemaVersion: 1,
          action: 'edit',
          value: '120',
          note: null,
        },
      ],
    };
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: {
        ...createInitialState().adjudicate,
        rows: [],
        working: workingWithDecision,
      },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();

    (document.querySelector('.adjudicate__action--undo') as HTMLButtonElement).click();
    expect(undoAdjudicateCellMock).toHaveBeenCalledWith(store, deps, CELL.cellKey);
  });

  test('スキップ済みセルの「スキップを取り消す」操作をサービスへ委譲する', async () => {
    const workingSkipped: AdjudicateWorking = { ...makeWorking(), skippedCellKeys: [CELL.cellKey] };
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: { ...createInitialState().adjudicate, rows: [], working: workingSkipped },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();

    (document.querySelector('.adjudicate__action--unskip') as HTMLButtonElement).click();
    expect(unskipAdjudicateCellMock).toHaveBeenCalledWith(store, CELL.cellKey);
  });

  test('レビュアー間一致度カードの「一致度を計算」をサービスへ委譲する', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: { ...createInitialState().adjudicate, rows: [] },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();

    (document.getElementById('agreement-load') as HTMLButtonElement).click();
    expect(loadAgreementReportMock).toHaveBeenCalledWith(store, deps);
  });

  test('レビュアー間一致度カードの CSV ボタンをサービスへ委譲する', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: {
        ...createInitialState().adjudicate,
        rows: [],
        agreement: {
          withAiStudyCount: 0,
          studyCount: 1,
          openedStudyCount: 0, afterOpeningCount: 0,
          incompleteStudyCount: 0,
          fields: [
            {
              fieldId: 'f-1',
              fieldName: 'sample_size',
              fieldLabel: '総サンプルサイズ',
              withAiPairCount: 0,
              pairCount: 1,
              agreementCount: 1,
              agreementRate: 1,
              kappa: null,
            },
          ],
          overall: { withAiPairCount: 0, pairCount: 1, agreementCount: 1, agreementRate: 1, kappa: null },
          disagreements: [],
        },
      },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();

    (document.getElementById('agreement-csv-summary') as HTMLButtonElement).click();
    expect(downloadAgreementCsvMock).toHaveBeenCalledWith(store, deps, 'summary');
    (document.getElementById('agreement-csv-disagreements') as HTMLButtonElement).click();
    expect(downloadAgreementCsvMock).toHaveBeenCalledWith(store, deps, 'disagreements');
  });

  test('群構成の編集・確定操作をサービスへ委譲する', async () => {
    const workingNeedsArm: AdjudicateWorking = {
      ...makeWorking(),
      needsArmConfirmation: true,
      armsMatched: false,
      armsA: [{ armKey: 'arm:1', armName: '介入群' }],
      armsB: [{ armKey: 'arm:1', armName: '対照群' }],
      armDraft: [{ armKey: 'arm:1', armName: '介入群' }],
    };
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: {
        ...createInitialState().adjudicate,
        rows: [],
        working: workingNeedsArm,
      },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();

    const input = document.querySelector('.adjudicate__arm-draft-input') as HTMLInputElement;
    input.value = '新名称';
    input.dispatchEvent(new Event('change'));
    expect(updateAdjudicateArmDraftRowMock).toHaveBeenCalledWith(store, 0, '新名称');

    (document.getElementById('adjudicate-arm-add') as HTMLButtonElement).click();
    expect(addAdjudicateArmDraftRowMock).toHaveBeenCalledWith(store);

    (document.querySelector('.adjudicate__arm-draft-remove') as HTMLButtonElement).click();
    expect(removeAdjudicateArmDraftRowMock).toHaveBeenCalledWith(store, 0);

    (document.getElementById('adjudicate-arm-confirm') as HTMLButtonElement).click();
    expect(confirmAdjudicateArmsMock).toHaveBeenCalledWith(store, deps, workingNeedsArm.armDraft);
  });

  test('arm 並べ替えマッピングの変更をサービスへ委譲する（issue #63）', async () => {
    const workingNeedsArm: AdjudicateWorking = {
      ...makeWorking(),
      needsArmConfirmation: true,
      armMapping: ['arm:1'],
      armsMatched: false,
      armsA: [{ armKey: 'arm:1', armName: '介入群' }],
      armsB: [{ armKey: 'arm:1', armName: '対照群' }],
      armDraft: [{ armKey: 'arm:1', armName: '介入群' }],
    };
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: {
        ...createInitialState().adjudicate,
        rows: [],
        working: workingNeedsArm,
      },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();

    const select = document.querySelector('.adjudicate__arm-map-select') as HTMLSelectElement;
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(setAdjudicateArmMappingMock).toHaveBeenCalledWith(store, 0, null);
  });

  test('3 名以上のペア選択をサービスへ委譲する（issue #63）', async () => {
    const gate = {
      progressA: { annotator: 'a@example.com', decided: 1, total: 1, complete: true },
      progressB: { annotator: 'b@example.com', decided: 1, total: 1, complete: true },
      ready: true,
    };
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      adjudicate: {
        ...createInitialState().adjudicate,
        rows: [
          {
            annotatorProgress: [],
            outsideAnnotators: [],
            study: {
              studyId: 'study-9',
              reviewSet: null,
              studyLabel: 'S9',
              registrationId: null,
              createdAt: 't0',
              createdBy: 'o@example.com',
              note: null,
            },
            pair: {
              kind: 'selectable',
              annotators: ['a@example.com', 'b@example.com', 'c@example.com'],
            },
            gate: null,
            openedAt: null, openingCounts: null,
            pairOptions: [{ annotatorA: 'a@example.com', annotatorB: 'b@example.com', gate }],
          },
        ],
      },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/adjudicate';
    stub.fireHashChange();

    const select = document.querySelector('.adjudicate__pair-select') as HTMLSelectElement;
    select.value = '0';
    select.dispatchEvent(new Event('change'));
    expect(setAdjudicatePairSelectionMock).toHaveBeenCalledWith(store, 'study-9', {
      annotatorA: 'a@example.com',
      annotatorB: 'b@example.com',
    });
  });
});

// ---------------------------------------------------------------------------
// 独立二重レビュー機能（ロール解決 + reviewer シェル制限 + オンボーディング）
// docs/design-independent-dual-review.md §1・§3・§3.1・§7
// ---------------------------------------------------------------------------

describe('bootstrapApp: 独立二重レビュー機能', () => {
  beforeEach(() => {
    installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
  });

  test('unregistered ロール: 全画面ブロックを表示し、ナビは出さない', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      role: {
        role: 'unregistered',
        resolving: false,
        error: null,
        accessDenied: false,
        folderAccessGranted: false,
        folderAccessChecking: false,
        folderAccessError: null,
        folderAccessMissingCount: null,
      },
    });
    const { deps } = createFakeDeps([]);
    await bootstrapApp(asWindow(stub), deps);

    expect(document.getElementById('app-role-blocked')).not.toBeNull();
    expect(document.getElementById('app-role-blocked')?.textContent).toContain(
      'このプロジェクトのレビュアーとして登録されていません',
    );
    expect(document.getElementById('app-context')?.textContent).toBe('アクセスできません');
    expect(document.querySelectorAll('#app-nav a')).toHaveLength(0);
  });

  test('reviewer_with_ai ロール: ナビは Home / 検証のみ + フォルダアクセス付与ボタンが配線されている', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      counts: { evidenceRows: 1 } as AppState['counts'],
      role: {
        role: 'reviewer_with_ai',
        resolving: false,
        error: null,
        accessDenied: false,
        folderAccessGranted: false,
        folderAccessChecking: false,
        folderAccessError: null,
        folderAccessMissingCount: null,
      },
    });
    const { deps } = createFakeDeps([]); // picker.getAccessToken は 'picker offline' で reject する既定
    await bootstrapApp(asWindow(stub), deps);

    // サイドバー: Home と検証だけ（文献取り込み等は非表示）
    const links = Array.from(document.querySelectorAll('#app-nav a')).map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toEqual(['#/home', '#/verify']);

    // 縮退版 Home（進捗カウントは出さない）+ ファイルアクセス付与ボタンの配線
    // （issue #139: ボタンはまず Documents タブを読む。fake sheets は空応答のため
    //   ヘッダ検証エラーのトーストが出る = grantFolderAccess まで配線されている証明）
    expect(document.querySelector('.home__summary')).toBeNull();
    (document.getElementById('home-grant-folder-access') as HTMLButtonElement).click();
    await flush();
    expect(toastTexts()).toContain(
      'ファイルへのアクセスを確認できませんでした: Documents タブにヘッダ行がありません（プロジェクト初期化が不完全です）',
    );
  });

  test('reviewer_with_ai ロール + 不足分あり: 「読めないファイルをスキップして続行」ボタンが onSkipMissingFiles へ配線されている（issue #141）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      counts: { evidenceRows: 1 } as AppState['counts'],
      role: {
        role: 'reviewer_with_ai',
        resolving: false,
        error: null,
        accessDenied: false,
        folderAccessGranted: false,
        folderAccessChecking: false,
        folderAccessError: null,
        folderAccessMissingCount: 2,
      },
    });
    const { deps } = createFakeDeps([]);
    await bootstrapApp(asWindow(stub), deps);

    // fake sheets は空応答のため Documents 読み出しでヘッダ検証エラーになる
    // = skipMissingFileAccess まで配線されている証明（grantFolderAccess と同じ手法）
    (document.getElementById('home-skip-missing-files') as HTMLButtonElement).click();
    await flush();
    expect(toastTexts()).toContain(
      'ファイルへのアクセスを確認できませんでした: Documents タブにヘッダ行がありません（プロジェクト初期化が不完全です）',
    );
  });

  test('reviewer_independent ロールで #/verify 以外へ直接遷移するとトースト + #/home へ戻される', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      role: {
        role: 'reviewer_independent',
        resolving: false,
        error: null,
        accessDenied: false,
        folderAccessGranted: true,
        folderAccessChecking: false,
        folderAccessError: null,
        folderAccessMissingCount: null,
      },
    });
    const { deps } = createFakeDeps([]);
    const stubWindow = asWindow(stub);
    await bootstrapApp(stubWindow, deps);
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    expect(toastTexts()).toContain('このプロジェクトではレビュアー権限のため利用できません');
    expect(stub.location.hash).toBe('#/home');
  });

  test('owner のレビュアー管理カード（追加 / モード変更確認 / 解除 / 再読み込み）が配線されている', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      reviewers: {
        ...createInitialState().reviewers,
        assignments: [
          {
            email: 'r1@example.com',
            role: 'reviewer',
            reviewMode: 'with_ai',
            assignedBy: 'tester@example.com',
            assignedAt: 't0',
          },
        ],
        loading: false,
        loadError: null,
        saving: false,
        saveError: null,
        confirmingChange: null,
        blockedChange: { email: 'r1@example.com' },
      } as AppState['reviewers'],
    });
    const { deps, fetchMock } = createTabRoutingDeps({
      Reviewers: [[...SHEET_HEADERS.Reviewers]],
      Decisions: [[...SHEET_HEADERS.Decisions]],
      StudyData: [[...SHEET_HEADERS.StudyData]],
      ResultsData: [[...SHEET_HEADERS.ResultsData]],
    });
    await bootstrapApp(asWindow(stub), deps);

    expect(document.getElementById('reviewer-mode-blocked')).not.toBeNull();
    (document.getElementById('reviewer-mode-blocked-dismiss') as HTMLButtonElement).click();
    expect(document.getElementById('reviewer-mode-blocked')).toBeNull();

    // 新規追加（onAddReviewer）
    const email = document.getElementById('reviewer-email') as HTMLInputElement;
    email.value = 'r2@example.com';
    (document.getElementById('reviewer-add-form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flush();
    expect(toastTexts()).toContain(
      'r2@example.com を登録し、シートとフォルダを共有して、参加手順をメールで送りました',
    );
    expect(document.querySelectorAll('#home-reviewers-list tbody tr')).toHaveLength(2);

    // 依頼文コピー（onCopyInvite → copyReviewInvite → navigator.clipboard）
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    (document.querySelector('.reviewers__invite') as HTMLButtonElement).click();
    await flush();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(toastTexts()).toContain('レビュー依頼文をコピーしました');

    // 再共有ボタンからサービスへ配線され、完了すると再び操作できる。
    (document.querySelector('.reviewers__reshare') as HTMLButtonElement).click();
    await flush();
    expect(toastTexts()).toContain('r1@example.com にシートとフォルダを共有し直しました');
    expect((document.querySelector('.reviewers__reshare') as HTMLButtonElement).disabled).toBe(false);

    // 既存 reviewer の review_mode だけを変える送信はモード変更確認ダイアログへ（onAddReviewer → confirmingChange）
    const email2 = document.getElementById('reviewer-email') as HTMLInputElement;
    email2.value = 'r1@example.com';
    const mode = document.getElementById('reviewer-mode') as HTMLSelectElement;
    mode.value = 'independent';
    (document.getElementById('reviewer-add-form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flush();
    expect(document.getElementById('reviewer-mode-confirm')).not.toBeNull();

    // キャンセル（onCancelReviewerChange）
    (document.getElementById('reviewer-mode-confirm-cancel') as HTMLButtonElement).click();
    expect(document.getElementById('reviewer-mode-confirm')).toBeNull();

    // 再送信 → 確認 → 続行（onConfirmReviewerChange）
    const email3 = document.getElementById('reviewer-email') as HTMLInputElement;
    email3.value = 'r1@example.com';
    const mode3 = document.getElementById('reviewer-mode') as HTMLSelectElement;
    mode3.value = 'independent';
    (document.getElementById('reviewer-add-form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    await flush();
    (document.getElementById('reviewer-mode-confirm-ok') as HTMLButtonElement).click();
    await flush();
    expect(toastTexts()).toContain(
      'r1@example.com を登録し、シートとフォルダを共有して、参加手順をメールで送りました',
    );

    // 解除（onRevokeReviewer）
    const revokeButtons = document.querySelectorAll('.reviewers__revoke');
    (revokeButtons[0] as HTMLButtonElement).click();
    await flush();
    expect(toastTexts()).toContain('r1@example.com の登録を解除しました');
    // fetchMock は上記一連の POST（タブ作成 + 追記）を記録している
    expect(fetchMock).toHaveBeenCalled();
  });

  test('owner のレビュアー一覧読込失敗（起動時の自動読込）は #home-reviewers-reload の force 再取得で復帰する（onReloadReviewers）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      home: COUNTS_LOADED,
      // 既定（E2E seam）は「読込済み（0 件）」扱いで自動読込を抑止するため、ここでは明示的に
      // 未読込（null）へ戻して起動時の自動読込（loadReviewers）を実際に走らせる
      reviewers: {
        ...createInitialState().reviewers,
        assignments: null,
        loading: false,
        loadError: null,
        saving: false,
        saveError: null,
        confirmingChange: null,
        blockedChange: null,
      } as AppState['reviewers'],
    });
    let call = 0;
    const fetchMock = jest.fn(async () => {
      call += 1;
      if (call === 1) {
        return { ok: false, status: 500, json: async () => ({}), text: async () => 'boom' };
      }
      return { ok: true, status: 200, json: async () => ({ sheets: [] }), text: async () => '' };
    });
    const deps: AppDeps = {
      ...createFakeDeps([]).deps,
      google: { fetch: fetchMock as unknown as typeof fetch, getAccessToken: async () => 'token' },
    };
    await bootstrapApp(asWindow(stub), deps);
    await flush();
    expect(document.getElementById('home-reviewers-error')?.textContent).toContain(
      'Google API failed: HTTP 500',
    );
    (document.getElementById('home-reviewers-reload') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('home-reviewers-error')).toBeNull();
    expect(document.getElementById('home-reviewers-empty')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ロール解決の初期化順序とフェイルクローズ（盲検ガード。design §1・§3）
// - 初期ルーティングはロール確定後に行う（ロール確定前にルートローダを発火させない）
// - ロール解決失敗はフェイルクローズ（エラー画面 + 再試行のみ。owner へフォールバックしない）
// - ロールがセッション中に変わったら現在ルートを再ガードして退避する
// ---------------------------------------------------------------------------

describe('bootstrapApp: ロール解決の初期化順序とフェイルクローズ（盲検ガード）', () => {
  const loadExportDataMock = loadExportData as jest.Mock;
  let chromeMock: ChromeMock;

  beforeEach(() => {
    chromeMock = installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
  });

  /**
   * ロール解決（Meta / Reviewers 読み出し）を実弾で通す Sheets fetch スタブ。
   * failuresBeforeSuccess で先頭 n 回の fetch を HTTP 500 にし、gate で全 fetch を保留できる
   */
  function createRoleDeps(options: {
    email: string;
    reviewersRows?: string[][];
    failuresBeforeSuccess?: number;
    /** 先頭 n 回の fetch を 404 にする（drive.file アクセス拒否 → SheetsAccessDeniedError 経路） */
    accessDeniedBeforeSuccess?: number;
    gate?: Promise<void>;
    /** 指定時のみ Documents タブへヘッダ行付きの応答を返す（未指定は従来どおり values: [] で
     * 「ヘッダ行がありません」エラーになる。issue #141: 起動時の差分検知 checkMissingFileAccess の
     * 実弾テストで Documents 読み出しを成功させるために使う） */
    documentsRows?: string[][];
  }): { deps: AppDeps; fetchMock: jest.Mock } {
    let failures = options.failuresBeforeSuccess ?? 0;
    let denials = options.accessDeniedBeforeSuccess ?? 0;
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      if (options.gate) {
        await options.gate;
      }
      const url = decodeURIComponent(String(input));
      if (failures > 0) {
        failures -= 1;
        return { ok: false, status: 500, json: async () => ({}), text: async () => 'boom' };
      }
      if (denials > 0) {
        denials -= 1;
        return { ok: false, status: 404, json: async () => ({}), text: async () => 'not found' };
      }
      let json: unknown = { values: [] };
      if (url.includes('fields=sheets.properties.title')) {
        json = {
          sheets: ['Meta', 'Documents', 'SchemaFields', 'Reviewers'].map((title) => ({
            properties: { title },
          })),
        };
      } else if (url.includes('/values/Meta')) {
        // schema_version は CURRENT_SCHEMA_VERSION（'1.0'）と一致させる（loadProjectMeta の検証）
        json = {
          values: [
            [...SHEET_HEADERS.Meta],
            ['p1', 'テスト SR', 'sheet-1', 'folder-1', '1.0', 't0', 'owner@example.com'],
          ],
        };
      } else if (url.includes('/values/Reviewers')) {
        json = { values: [[...SHEET_HEADERS.Reviewers], ...(options.reviewersRows ?? [])] };
      } else if (options.documentsRows !== undefined && url.includes('/values/Documents')) {
        json = { values: [[...SHEET_HEADERS.Documents], ...options.documentsRows] };
      } else if (url.includes('/values:batchGet')) {
        json = { valueRanges: [] };
      }
      return { ok: true, status: 200, json: async () => json, text: async () => '' };
    });
    const { deps } = createFakeDeps([]);
    deps.google = { fetch: fetchMock as unknown as typeof fetch, getAccessToken: async () => 'token' };
    deps.profile = { getProfileUserInfo: async () => ({ email: options.email, id: 'uid' }) };
    return { deps, fetchMock };
  }

  /** fetch 履歴に batchGet（進捗カウント読込）が含まれるか */
  function calledBatchGet(fetchMock: jest.Mock): boolean {
    return fetchMock.mock.calls.some((call) => String(call[0]).includes('batchGet'));
  }

  test('ロール確定前は初期ルーティングを行わず、reviewer の #/export 直リンクは #/home へ退避する', async () => {
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = PROJECT;
    const stub = createWindowStub();
    stub.location.hash = '#/export';
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { deps, fetchMock } = createRoleDeps({
      email: 'reviewer@example.com',
      reviewersRows: [['reviewer@example.com', 'reviewer', 'with_ai', 'owner@example.com', 't0']],
      gate,
    });

    const boot = bootstrapApp(asWindow(stub), deps);
    await flush();
    // ロール確定前（盲検のフェイルクローズ）: プレースホルダ + ナビ非表示 + #/export のローダ未発火
    expect(document.getElementById('app-role-resolving')).not.toBeNull();
    expect(document.querySelectorAll('#app-nav a')).toHaveLength(0);
    expect(loadExportDataMock).not.toHaveBeenCalled();

    release();
    await boot;
    await flush();
    // reviewer_with_ai と解決 → #/export は不許可 → トーストで #/home へ退避し、ローダは最後まで発火しない
    expect(toastTexts()).toContain('このプロジェクトではレビュアー権限のため利用できません');
    expect(stub.location.hash).toBe('#/home');
    expect(loadExportDataMock).not.toHaveBeenCalled();
    expect(document.getElementById('app-role-resolving')).toBeNull();
    expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
    expect(document.querySelectorAll('#app-nav a')).toHaveLength(2);
    // reviewer には進捗カウント（batchGet）も読ませない（滑り込みの防止）
    expect(calledBatchGet(fetchMock)).toBe(false);
  });

  test('ロール解決失敗はフェイルクローズ（エラー画面 + ナビ非表示 + ローダ不発火）。再試行で復帰する', async () => {
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = PROJECT;
    const stub = createWindowStub();
    const { deps, fetchMock } = createRoleDeps({
      email: 'owner@example.com',
      failuresBeforeSuccess: 1,
    });
    await bootstrapApp(asWindow(stub), deps);
    await flush();

    // 一時的な読込エラーで owner UI を開放しない（フェイルクローズ）
    expect(document.getElementById('app-role-error')?.textContent).toContain(
      'ロールを確認できませんでした',
    );
    expect(document.getElementById('app-context')?.textContent).toBe('ロールを確認できませんでした');
    expect(document.querySelectorAll('#app-nav a')).toHaveLength(0);
    expect(calledBatchGet(fetchMock)).toBe(false);
    // アクセス拒否以外のエラーでは許可導線を出さない（issue #131）
    expect(document.getElementById('app-role-grant')).toBeNull();

    // 再試行 → owner と解決 → 通常の Home + ナビ 10 項目 + 進捗カウント読込
    (document.getElementById('app-role-retry') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(document.getElementById('app-role-error')).toBeNull();
    expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
    expect(document.querySelectorAll('#app-nav a')).toHaveLength(10);
    expect(calledBatchGet(fetchMock)).toBe(true);
  });

  test('再試行も失敗したらエラー画面のまま（フェイルクローズ維持）、その後の再試行で復帰する', async () => {
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = PROJECT;
    const stub = createWindowStub();
    const { deps, fetchMock } = createRoleDeps({
      email: 'owner@example.com',
      failuresBeforeSuccess: 2,
    });
    await bootstrapApp(asWindow(stub), deps);
    await flush();
    expect(document.getElementById('app-role-error')).not.toBeNull();

    // 1 回目の再試行も失敗 → エラー画面を維持し、ルートローダは発火しない
    (document.getElementById('app-role-retry') as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById('app-role-error')).not.toBeNull();
    expect(calledBatchGet(fetchMock)).toBe(false);

    // 2 回目の再試行で復帰
    (document.getElementById('app-role-retry') as HTMLButtonElement).click();
    await flush();
    await flush();
    expect(document.getElementById('app-role-error')).toBeNull();
    expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
  });

  test('アクセス拒否ならロールエラーに「Google で許可する」を表示し、許可 → 再解決で復帰する（issue #131）', async () => {
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = PROJECT;
    const stub = createWindowStub();
    const { deps } = createRoleDeps({
      email: 'owner@example.com',
      accessDeniedBeforeSuccess: 1,
    });
    // Picker fake: タブが開いたらフラグメントの nonce を拾い、対象シートの picked を返す
    let listener:
      | ((
          message: unknown,
          sender: { tabId: number | null; url: string | null },
          sendResponse: (response: unknown) => void,
        ) => void)
      | null = null;
    deps.picker = {
      getAccessToken: async () => 'token',
      extensionId: 'ext',
      pickerPageUrl: 'https://example.com/picker.html',
      createTab: jest.fn(async (url: string) => {
        const nonce = new URLSearchParams(url.split('#')[1] ?? '').get('nonce');
        // リスナー登録（createTab の await 継続）より後に届かせる
        setTimeout(() => {
          listener?.(
            {
              source: 'sr-data-extraction-picker',
              kind: 'picked',
              nonce,
              files: [{ id: 'sheet-1', name: 'テスト SR' }],
            },
            { tabId: 9, url: 'https://example.com/picker.html#x' },
            jest.fn(),
          );
        }, 0);
        return 9;
      }),
      removeTab: jest.fn(async () => undefined),
      addExternalMessageListener: (l) => {
        listener = l;
        return () => undefined;
      },
      addTabRemovedListener: jest.fn(() => () => undefined),
    };
    await bootstrapApp(asWindow(stub), deps);
    await flush();

    const grant = document.getElementById('app-role-grant') as HTMLButtonElement;
    expect(grant).not.toBeNull();
    expect(document.getElementById('app-role-error')?.textContent).toContain(
      '権限がまだありません',
    );
    // 再試行ボタンも従来どおり残す
    expect(document.getElementById('app-role-retry')).not.toBeNull();

    grant.click();
    // Picker タブが開いている間は二重起動を防ぐ
    expect(grant.disabled).toBe(true);
    await flush();
    await flush();
    expect(document.getElementById('app-role-error')).toBeNull();
    expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
  });

  test('許可導線を Picker キャンセルで閉じたらエラー画面を維持し、ボタンは押し直せる（issue #131）', async () => {
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = PROJECT;
    const stub = createWindowStub();
    const { deps, fetchMock } = createRoleDeps({
      email: 'owner@example.com',
      accessDeniedBeforeSuccess: 1,
    });
    let listener:
      | ((
          message: unknown,
          sender: { tabId: number | null; url: string | null },
          sendResponse: (response: unknown) => void,
        ) => void)
      | null = null;
    deps.picker = {
      getAccessToken: async () => 'token',
      extensionId: 'ext',
      pickerPageUrl: 'https://example.com/picker.html',
      createTab: jest.fn(async (url: string) => {
        const nonce = new URLSearchParams(url.split('#')[1] ?? '').get('nonce');
        setTimeout(() => {
          listener?.(
            { source: 'sr-data-extraction-picker', kind: 'cancelled', nonce },
            { tabId: 9, url: 'https://example.com/picker.html#x' },
            jest.fn(),
          );
        }, 0);
        return 9;
      }),
      removeTab: jest.fn(async () => undefined),
      addExternalMessageListener: (l) => {
        listener = l;
        return () => undefined;
      },
      addTabRemovedListener: jest.fn(() => () => undefined),
    };
    await bootstrapApp(asWindow(stub), deps);
    await flush();
    (document.getElementById('app-role-grant') as HTMLButtonElement).click();
    await flush();
    await flush();
    // キャンセル → ブロック維持 + 再描画で新しいボタンは enabled + ルートローダは発火しない
    expect(document.getElementById('app-role-error')).not.toBeNull();
    expect((document.getElementById('app-role-grant') as HTMLButtonElement).disabled).toBe(false);
    expect(calledBatchGet(fetchMock)).toBe(false);
  });

  test('ロールがセッション中に変わったら現在ルートを再ガードし、不許可なら #/home へ退避する（防御の多重化）', async () => {
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { dataRows: 1 } as AppState['counts'],
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/export';
    stub.fireHashChange();
    expect(document.getElementById('app-context')?.textContent).toBe(
      'エクスポート 画面を表示しています',
    );

    // ロールが reviewer へ変わる → 現在ルート（#/export）が不許可になり #/home へ退避する
    const current = store?.getState();
    store?.setState({
      role: { ...(current as AppState).role, role: 'reviewer_with_ai', folderAccessGranted: true },
    });
    expect(toastTexts()).toContain('このプロジェクトではレビュアー権限のため利用できません');
    expect(stub.location.hash).toBe('#/home');
    // 退避後の再描画はレビュアー向けの縮退版 Home
    expect(document.getElementById('app-content')?.textContent).toContain('プロジェクト概要');
    expect(document.querySelectorAll('#app-nav a')).toHaveLength(2);
  });

  test('起動時の差分検知（checkMissingFileAccess）が loadRole 完了後に走る（issue #141）', async () => {
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = PROJECT;
    // 付与済み（boolean ゲート）+ 付与済みレコードが既にある reviewer を模す
    chromeMock.storage.local.data['sr-data-extraction:folder-access-granted:sheet-1:reviewer@example.com'] =
      true;
    chromeMock.storage.local.data['sr-data-extraction:file-access-record:sheet-1:reviewer@example.com'] = {
      granted: [],
      skipped: [],
    };
    const stub = createWindowStub();
    const { deps } = createRoleDeps({
      email: 'reviewer@example.com',
      reviewersRows: [['reviewer@example.com', 'reviewer', 'with_ai', 'owner@example.com', 't0']],
      documentsRows: [], // ヘッダ行のみ（Documents 0 件）→ candidates 0 件 → missingCount=0
    });
    const store = await bootstrapApp(asWindow(stub), deps);
    await flush();

    const state = store?.getState();
    expect(state?.role.role).toBe('reviewer_with_ai');
    expect(state?.role.folderAccessGranted).toBe(true);
    // loadRole 単体では folderAccessMissingCount を計算しない。起動シーケンスから
    // fire-and-forget で呼ばれる checkMissingFileAccess が計算して 0 を立てる
    expect(state?.role.folderAccessMissingCount).toBe(0);
  });
});

describe('bootstrapApp: API 失敗診断ログの配線（issue #249）', () => {
  let chromeMock: ChromeMock;

  beforeEach(() => {
    chromeMock = installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
  });

  afterEach(() => {
    // モジュール状態（lib/diagnostics/apiErrorLog.ts の config）を他テストへ持ち越さない
    configureApiErrorLog(null);
  });

  test('プロジェクト選択済みで起動すると記録先（spreadsheetId / loggedBy / google）が設定される', async () => {
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = PROJECT; // spreadsheetId: 'sheet-1'
    const stub = createWindowStub();
    const { deps, fetchMock } = createFakeDeps([]); // profile は tester@example.com を返す
    await bootstrapApp(asWindow(stub), deps);
    await flush();

    fetchMock.mockClear();
    recordApiErrorLog({
      context: 'pdf_load',
      error: new Error('boom'),
      newUuid: () => 'log-boot',
      now: () => 't1',
    });
    // 設定済みなら recordApiErrorLog 内部の自動フラッシュが、bootstrapApp に渡した
    // deps.google（＝この fetchMock）を使って ApiErrorLog タブへ書き込みを試みる
    await flush();
    const apiErrorLogCall = fetchMock.mock.calls.find(([input]) =>
      decodeURIComponent(String(input)).includes('ApiErrorLog'),
    );
    expect(apiErrorLogCall).toBeDefined();
  });

  test('chrome.runtime.getManifest が無い環境では appVersion は空文字で設定する', async () => {
    // getManifest 自体が存在しない環境（jest / 一部 E2E）を模す（exportService.test.ts と同じ手法）
    (chromeMock.runtime as unknown as Record<string, unknown>).getManifest = undefined;
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = PROJECT;
    const stub = createWindowStub();
    const { deps, fetchMock } = createFakeDeps([]);
    await bootstrapApp(asWindow(stub), deps);
    await flush();

    fetchMock.mockClear();
    recordApiErrorLog({
      context: 'pdf_load',
      error: new Error('boom'),
      newUuid: () => 'log-boot-3',
      now: () => 't1',
    });
    await flush();
    const appendCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        decodeURIComponent(String(input)).includes('ApiErrorLog') &&
        decodeURIComponent(String(input)).includes(':append') &&
        ((init as RequestInit | undefined)?.method ?? 'GET') === 'POST',
    );
    expect(appendCall).toBeDefined();
    const body = JSON.parse(String((appendCall?.[1] as RequestInit | undefined)?.body)) as {
      values: unknown[][];
    };
    expect(body.values[0]?.[10]).toBe(''); // app_version 列（appendRows は '' を空セルのまま送る）
  });

  test('サインイン中のメールが取れない場合は loggedBy を空文字にする', async () => {
    chromeMock.storage.local.data[CURRENT_PROJECT_STORAGE_KEY] = PROJECT;
    const stub = createWindowStub();
    const { deps, fetchMock } = createFakeDeps([]);
    deps.profile = { getProfileUserInfo: async () => ({ email: '', id: '' }) };
    await bootstrapApp(asWindow(stub), deps);
    await flush();

    fetchMock.mockClear();
    recordApiErrorLog({
      context: 'pdf_load',
      error: new Error('boom'),
      newUuid: () => 'log-boot-4',
      now: () => 't1',
    });
    await flush();
    const appendCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        decodeURIComponent(String(input)).includes('ApiErrorLog') &&
        decodeURIComponent(String(input)).includes(':append') &&
        ((init as RequestInit | undefined)?.method ?? 'GET') === 'POST',
    );
    expect(appendCall).toBeDefined();
    const body = JSON.parse(String((appendCall?.[1] as RequestInit | undefined)?.body)) as {
      values: unknown[][];
    };
    expect(body.values[0]?.[2]).toBe(''); // logged_by 列
  });

  test('プロジェクト未選択で起動すると記録先を設定しない（診断ログはローカルへ積むだけで API を呼ばない）', async () => {
    const stub = createWindowStub();
    const { deps, fetchMock } = createFakeDeps([]);
    await bootstrapApp(asWindow(stub), deps);
    await flush();

    fetchMock.mockClear();
    recordApiErrorLog({
      context: 'pdf_load',
      error: new Error('boom'),
      newUuid: () => 'log-boot-2',
      now: () => 't1',
    });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});


describe('費用・予算・使用量出力の起動配線', () => {
  beforeEach(() => {
    installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
  });
  test('比較はボタン操作で計算し、CSV の種類をサービスへ渡す', async () => {
    const calculate = jest.spyOn(dashboardService, 'loadAiHumanComparison').mockResolvedValue();
    const download = jest.spyOn(dashboardService, 'downloadAiHumanComparisonCsv').mockImplementation(() => undefined);
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    store!.setState({ role: { ...store!.getState().role, role: 'owner' } });
    stub.location.hash = '#/dashboard';
    stub.fireHashChange();
    await flush();
    expect(calculate).not.toHaveBeenCalled();
    (document.getElementById('dashboard-ai-compare-calculate') as HTMLButtonElement).click();
    expect(calculate).toHaveBeenCalledWith(store, deps);
    store!.setState({ dashboard: { ...store!.getState().dashboard,
      comparison: { loading: false, error: null, data: { cells: [], unextractedStudyIds: [], noFinalStudyIds: [] } } } });
    for (const kind of ['summary', 'cells']) {
      (document.getElementById(`dashboard-ai-compare-${kind}-csv`) as HTMLButtonElement).click();
      expect(download).toHaveBeenCalledWith(store, deps, kind);
    }
    calculate.mockRestore();
    download.mockRestore();
  });
  test('部分注入でも usage の既定値を維持する', async () => {
    const stub = createWindowStub({ dashboard: {
      usage: { budgetError: '注入' },
    } as AppState['dashboard'] });
    const state = await seedState(asWindow(stub));
    expect(state.dashboard.usage.budgetError).toBe('注入');
    expect(state.dashboard.usage.loading).toBe(false);
    expect(state.dashboard.usage.budgetDraft).toBeNull();
  });

  test('dashboard 入場・全体再読込・費用再読込・予算保存を配線する', async () => {
    const dashboard = createInitialState().dashboard;
    dashboard.usage.summary = aggregateUsage({ logs: [], runs: [] });
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED, dashboard });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/dashboard';
    stub.fireHashChange();
    await flush();
    expect(loadUsage).toHaveBeenCalledWith(store, deps);
    (document.getElementById('dashboard-usage-reload') as HTMLButtonElement).click();
    expect(loadUsage).toHaveBeenCalledWith(store, deps, { force: true });
    store!.setState({ dashboard: { ...store!.getState().dashboard, loadError: '失敗' } });
    (document.getElementById('dashboard-reload') as HTMLButtonElement).click();
    expect(loadUsage).toHaveBeenCalledWith(store, deps, { force: true });
    (document.getElementById('dashboard-budget-save') as HTMLButtonElement).click();
    expect(store!.getState().dashboard.usage.budgetError).toBe(
      '0 より大きい有限の金額を入力してください',
    );
    store!.setState({ counts: { ...store!.getState().counts, dataRows: 1 } });
    expect(document.getElementById('dashboard-budget-error')?.textContent).toContain(
      '0 より大きい有限の金額',
    );
    const input = document.getElementById('dashboard-budget-input') as HTMLInputElement;
    input.value = '12';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(store!.getState().dashboard.usage.budgetError).toBeNull();
    (document.getElementById('dashboard-budget-save') as HTMLButtonElement).click();
    expect(saveBudget).toHaveBeenCalledWith(store, deps, 12);
  });

  test('予算入力後に進捗が再描画されても入力値を保存できる', async () => {
    const dashboard = createInitialState().dashboard;
    dashboard.usage.summary = aggregateUsage({ logs: [], runs: [] });
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED, dashboard });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/dashboard';
    stub.fireHashChange();
    await flush();
    const input = document.getElementById('dashboard-budget-input') as HTMLInputElement;
    input.focus();
    input.value = '10.25';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    store!.setState({ dashboard: { ...store!.getState().dashboard, loadError: '進捗読込失敗' } });
    const restored = document.getElementById('dashboard-budget-input') as HTMLInputElement;
    expect(restored.value).toBe('10.25');
    expect(document.activeElement).toBe(restored);
    (document.getElementById('dashboard-budget-save') as HTMLButtonElement).click();
    expect(saveBudget).toHaveBeenCalledWith(store, deps, 10.25);
  });

  test('予算の入力途中の小数点・キャレット・選択範囲を毎回の再描画で保持する', async () => {
    const dashboard = createInitialState().dashboard;
    dashboard.usage.summary = aggregateUsage({ logs: [], runs: [] });
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED, dashboard });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/dashboard';
    stub.fireHashChange();
    await flush();
    for (const value of ['1', '10', '10.', '10.25']) {
      const input = document.getElementById('dashboard-budget-input') as HTMLInputElement;
      input.focus();
      input.value = value;
      input.setSelectionRange(value.length, value.length);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const restored = document.getElementById('dashboard-budget-input') as HTMLInputElement;
      expect(restored.value).toBe(value);
      expect(restored.selectionStart).toBe(value.length);
      expect(restored.selectionEnd).toBe(value.length);
      expect(document.activeElement).toBe(restored);
      expect(store!.getState().dashboard.usage.budgetDraft).toBe(value);
    }
    const input = document.getElementById('dashboard-budget-input') as HTMLInputElement;
    input.setSelectionRange(1, 4, 'backward');
    store!.setState({ dashboard: { ...store!.getState().dashboard, loadError: '進捗読込失敗' } });
    const restored = document.getElementById('dashboard-budget-input') as HTMLInputElement;
    expect(restored.selectionStart).toBe(1);
    expect(restored.selectionEnd).toBe(4);
    expect(restored.selectionDirection).toBe('backward');
    (document.getElementById('dashboard-budget-save') as HTMLButtonElement).click();
    expect(saveBudget).toHaveBeenCalledWith(store, deps, 10.25);
  });

  test('使用量の生成とダウンロードを配線する', async () => {
    const state = createInitialState();
    state.export.usage = { generating: false, error: null,
      result: { filename: 'usage.csv', fileRef: 'https://drive.test/csv', csv: 'csv' } };
    const stub = createWindowStub({ currentProject: PROJECT, home: COUNTS_LOADED,
      counts: { ...state.counts, dataRows: 1, schemaVersions: 1 }, export: state.export });
    const { deps } = createFakeDeps([[...SHEET_HEADERS.Documents]]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/export';
    stub.fireHashChange();
    await flush();
    (document.getElementById('export-usage-generate') as HTMLButtonElement).click();
    expect(generateUsageExport).toHaveBeenCalledWith(store, deps);
    (document.getElementById('export-usage-download') as HTMLButtonElement).click();
    expect(downloadUsageExport).toHaveBeenCalledWith(store);
  });
});
test.each(['#/verify', '#/adjudicate'] as const)(
  '画面入場でアカウント別の質問済みIDを復元する: %s',
  async (route) => {
    const chromeMock = installChromeMock();
    document.body.innerHTML = APP_TEMPLATE;
    chromeMock.storage.local.data[
      askPaperUsedStudiesStorageKey(PROJECT.spreadsheetId, 'tester@example.com')
    ] = ['asked-before-reload'];
    const stub = createWindowStub({
      currentProject: PROJECT,
      counts: { ...createInitialState().counts, schemaVersions: 1, documents: 1 },
      home: COUNTS_LOADED,
      role: { ...createInitialState().role, role: 'owner' },
    });
    const { deps } = createFakeDeps([]);
    const store = await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = route;
    stub.fireHashChange();
    await flush();
    await flush();
    expect(store?.getState().askPaper.usedStudyIds).toContain('asked-before-reload');
    expect(store?.getState().askPaper.conversations).toEqual({});
  },
);
// 担当セットの操作が DOM からサービスへ渡ることを確認する。
describe('bootstrapApp: 担当セットの配線', () => {
  function fixture(): Partial<AppState> {
    const state = createInitialState();
    state.currentProject = PROJECT;
    state.home.countsLoaded = true;
    state.counts.documents = 2;
    state.role.role = 'owner';
    state.documents.studies = ['study-1', 'study-2'].map((studyId, index) => ({
      studyId,
      studyLabel: studyId,
      registrationId: null,
      createdAt: 't0',
      createdBy: 'tester@example.com',
      note: null,
      reviewSet: index === 0 ? 'group-1' : null,
    }));
    state.documents.records = state.documents.studies.map((study) => ({
      documentId: study.studyId,
      studyId: study.studyId,
      documentRole: 'article',
      driveFileId: 'pdf',
      sourceFileId: null,
      filename: '論文.pdf',
      pmid: null,
      doi: null,
      textRef: null,
      textStatus: 'ok',
      pageCount: null,
      charCount: null,
      importedAt: 't0',
      importedBy: 'tester@example.com',
      note: null,
      excluded: false,
      exclusionReason: null,
      exclusionNote: null,
      excludedAt: null,
    }));
    state.reviewSets.sets = [
      {
        setId: 'group-1',
        studyIds: ['study-1'],
        reviewerEmails: ['tester@example.com'],
        seed: '42',
        updatedBy: 'tester@example.com',
        updatedAt: 't0',
      },
    ];
    return state;
  }
  test('分割・確認・キャンセル・担当者保存・手動割当・再読込を委譲する', async () => {
    const split = jest.spyOn(reviewSetServices, 'splitReviewSets').mockResolvedValue();
    const confirm = jest.spyOn(reviewSetServices, 'confirmResplit').mockResolvedValue();
    const cancel = jest
      .spyOn(reviewSetServices, 'cancelResplit')
      .mockImplementation(() => undefined);
    const save = jest.spyOn(reviewSetServices, 'saveReviewSetEmails').mockResolvedValue();
    const assign = jest.spyOn(reviewSetServices, 'assignStudyReviewSet').mockResolvedValue();
    const load = jest.spyOn(reviewSetServices, 'loadReviewSets').mockResolvedValue();
    try {
      const stub = createWindowStub(fixture());
      const { deps, fetchMock } = createTabRoutingDeps({
        Documents: [[...SHEET_HEADERS.Documents], DOC_ROW],
        Studies: [[...SHEET_HEADERS.Studies], STUDY_ROW],
        ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns]],
      });
      const store = (await bootstrapApp(asWindow(stub), deps))!;
      (document.getElementById('review-sets-calibration') as HTMLInputElement).value = '1';
      document
        .getElementById('review-sets-split-form')!
        .dispatchEvent(new Event('submit', { cancelable: true }));
      expect(split).toHaveBeenCalledWith(store, deps, { calibrationCount: 1, groupCount: 1 });
      (document.querySelector('.review-sets__emails') as HTMLInputElement).value =
        'a@example.com,b@example.com';
      (document.querySelector('.review-sets__save') as HTMLButtonElement).click();
      expect(save).toHaveBeenCalledWith(store, deps, 'group-1', ['a@example.com', 'b@example.com']);
      const select = document.querySelector('.review-sets__assign') as HTMLSelectElement;
      select.value = 'group-1';
      select.dispatchEvent(new Event('change'));
      expect(assign).toHaveBeenCalledWith(store, deps, 'study-2', 'group-1');
      store.setState({
        reviewSets: {
          ...store.getState().reviewSets,
          confirmingResplit: { calibrationCount: 1, groupCount: 1 },
        },
      });
      (document.getElementById('review-sets-resplit-ok') as HTMLButtonElement).click();
      (document.getElementById('review-sets-resplit-cancel') as HTMLButtonElement).click();
      expect(confirm).toHaveBeenCalledWith(store, deps);
      expect(cancel).toHaveBeenCalledWith(store);
      store.setState({ reviewSets: { ...store.getState().reviewSets, error: '読込失敗' } });
      (document.getElementById('review-sets-reload') as HTMLButtonElement).click();
      await flush();
      expect(load).toHaveBeenCalledWith(store, deps, { force: true });
      expect(
        fetchMock.mock.calls.some(([url]) =>
          decodeURIComponent(String(url)).includes('/values/Documents'),
        ),
      ).toBe(true);
    } finally {
      [split, confirm, cancel, save, assign, load].forEach((spy) => spy.mockRestore());
    }
  });
  test('reviewer の進捗再試行はセットを強制再読込してから進捗を計算する', async () => {
    const initial = fixture();
    initial.role = {
      ...createInitialState().role,
      role: 'reviewer_with_ai',
      folderAccessGranted: true,
    };
    initial.home = {
      ...createInitialState().home,
      countsLoaded: true,
      assignedProgressError: '担当読込失敗',
    };
    const load = jest.spyOn(reviewSetServices, 'loadReviewSets').mockResolvedValue();
    try {
      const stub = createWindowStub(initial);
      const { deps } = createTabRoutingDeps({
        SchemaVersions: [[...SHEET_HEADERS.SchemaVersions]],
        Decisions: [[...SHEET_HEADERS.Decisions]],
        ArmStructures: [[...SHEET_HEADERS.ArmStructures]],
        Evidence: [[...SHEET_HEADERS.Evidence]],
        ExtractionRuns: [[...SHEET_HEADERS.ExtractionRuns]],
      });
      const store = (await bootstrapApp(asWindow(stub), deps))!;
      await flush();
      store.setState({ home: { ...store.getState().home, assignedProgressError: '担当読込失敗' } });
      (document.getElementById('home-assigned-progress-reload') as HTMLButtonElement).click();
      await flush();
      expect(load).toHaveBeenCalledWith(store, deps, { force: true });
      expect(store.getState().home.assignedProgressError).toBeNull();
    } finally {
      load.mockRestore();
    }
  });
  test('異なる担当セットを統合する選択値をダイアログへ保存する', async () => {
    const state = fixture();
    state.documents = {
      ...state.documents!,
      mergeDialog: {
        studyIds: ['study-1', 'study-2'],
        label: '統合研究',
        registrationId: '',
        hasExtractedData: false,
      },
    };
    const stub = createWindowStub(state);
    const { deps } = createFakeDeps([]);
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    stub.location.hash = '#/documents';
    stub.fireHashChange();
    await flush();
    const select = document.getElementById('merge-review-set') as HTMLSelectElement;
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(store.getState().documents.mergeDialog?.reviewSet).toBeNull();
  });
});

test('移行のカードの編集と確定をサービスへ配線する', async () => {
  installChromeMock();
  document.body.innerHTML = APP_TEMPLATE;
  const state = createInitialState();
  state.currentProject = PROJECT;
  state.role.role = 'owner';
  state.home.countsLoaded = true;
  state.counts.protocolVersions = 1;
  state.protocol.records = [];
  state.documents.records = [];
  state.schema.versions = [];
  state.schema.currentFields = [matrixField()];
  state.schema.outcomeMigration = { rows: [{ id: 'pain', newId: null, label: '痛み', selected: true, target: null, studies: 1, judgedCells: 0 }], evidence: [], decisions: [], confirmingExclusions: false };
  const stub = createWindowStub(state);
  const { deps } = createFakeDeps([]);
  const edit = jest.spyOn(schemaServices, 'updateOutcomeMigration').mockImplementation(() => undefined);
  const confirm = jest.spyOn(schemaServices, 'confirmOutcomeMigration').mockResolvedValue(undefined);
  try {
    await bootstrapApp(asWindow(stub), deps);
    stub.location.hash = '#/schema?outcomes';
    stub.fireHashChange();
    await flush();
    document.querySelector<HTMLInputElement>('#schema-outcome-migration input[type="checkbox"]')!.dispatchEvent(new Event('change'));
    Array.from(document.querySelectorAll<HTMLButtonElement>('#schema-outcome-migration button')).find((button) => button.textContent === 'この内容で一覧を作る')!.click();
    expect(edit).toHaveBeenCalled();
    expect(confirm).toHaveBeenCalled();
  } finally {
    edit.mockRestore();
    confirm.mockRestore();
  }
});

test('アウトカム一覧のクエリと編集操作をサービスへ配線する', async () => {
  installChromeMock();
  document.body.innerHTML = APP_TEMPLATE;
  const state = createInitialState();
  state.currentProject = PROJECT;
  state.role.role = 'owner';
  state.home.countsLoaded = true;
  state.protocol.records = [];
  state.documents.records = [];
  state.counts = { ...state.counts, documents: 1, schemaVersions: 1, protocolVersions: 1 };
  state.schema.versions = [];
  state.schema.currentFields = [matrixField()];
  const outcome = {
    schemaVersion: 1, aliases: [], outcomeIndex: 1, outcomeId: 'mortality', outcomeLabel: '全死亡',
    description: null, typicalTimepoints: null, addedVia: 'schema_editor' as const, note: null,
  };
  state.schema.allOutcomes = [outcome, { ...outcome, outcomeId: 'pain' }];
  state.schema.currentOutcomes = [outcome];
  state.schema.currentOutcomesSourceVersion = 1;
  state.schema.editorRows = [{ ...matrixField(), multiSelect: false, exclusiveValues: null, freeTextValues: null }];
  state.schema.editorOutcomes = [{ ...outcome, idLocked: true, idEdited: false }, { ...outcome, outcomeId: 'new', idLocked: false, idEdited: false }];
  const stub = createWindowStub(state);
  const { deps } = createFakeDeps([]);
  const names = ['addEditorOutcome', 'setEditorOutcomesPerRequest', 'updateEditorOutcome', 'moveEditorOutcome', 'restoreEditorOutcome', 'confirmRemoveEditorOutcome', 'cancelRemoveEditorOutcome'] as const;
  const spies = names.map((name) => jest.spyOn(schemaServices, name).mockImplementation(() => undefined));
  const removeSpy = jest.spyOn(schemaServices, 'requestRemoveEditorOutcome').mockResolvedValue(undefined);
  try {
    const store = (await bootstrapApp(asWindow(stub), deps))!;
    stub.location.hash = '#/schema?outcomes';
    stub.fireHashChange();
    await flush();
    document.querySelector<HTMLInputElement>('#schema-outcomes-chunked')!.click();
    document.querySelector<HTMLButtonElement>('#schema-outcome-add')!.click();
    const label = document.querySelector<HTMLInputElement>('.schema__outcome-label')!;
    label.value = '名称';
    label.dispatchEvent(new Event('change'));
    Array.from(document.querySelectorAll<HTMLButtonElement>('#schema-outcomes button')).find((button) => button.textContent === '下へ')!.click();
    Array.from(document.querySelectorAll<HTMLButtonElement>('#schema-outcomes button')).find((button) => button.textContent === '戻す')!.click();
    document.querySelector<HTMLButtonElement>('.schema__outcome-remove')!.click();
    store.setState({ schema: { ...store.getState().schema, outcomeRemoval: { index: 0, loading: false, error: null, counts: { cells: 1, studies: 1 } } } });
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.schema__outcome-remove-confirm button'));
    buttons[0]!.click();
    buttons[1]!.click();
    for (const spy of spies) {
      expect(spy).toHaveBeenCalled();
    }
    expect(removeSpy).toHaveBeenCalled();
  } finally {
    for (const spy of spies) {
      spy.mockRestore();
    }
    removeSpy.mockRestore();
  }
});
