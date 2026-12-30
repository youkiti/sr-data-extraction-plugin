import { getSchemaFieldsByVersion, listSchemaVersions } from '../../../../src/features/schema/schemaRepository';
import { buildDiscussionOpening } from '../../../../src/features/adjudication/discussionOpening';
import { readReviewSetProgressMaterials } from '../../../../src/app/services/reviewSetService';
import { decision, reviewSet } from '../../features/review/reviewSetFixtures';
import { invalidateDashboard, loadDashboard } from '../../../../src/app/services/dashboardService';
import type { VerificationDeps } from '../../../../src/app/services/verificationService';
import {
  readVerifyTargetMaterials,
  type VerifyTargetMaterial,
} from '../../../../src/app/services/verifyService';
import { createInitialState, createStore, type Store } from '../../../../src/app/store';
import type { DocumentRecord } from '../../../../src/domain/document';
import type { Evidence } from '../../../../src/domain/evidence';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { StudyRecord } from '../../../../src/domain/study';

jest.mock('../../../../src/features/schema/schemaRepository', () => ({
  listSchemaVersions: jest.fn(), getSchemaFieldsByVersion: jest.fn(),
}));

jest.mock('../../../../src/app/services/reviewSetService', () => ({
  ...jest.requireActual('../../../../src/app/services/reviewSetService'),
  readReviewSetProgressMaterials: jest.fn(),
}));

jest.mock('../../../../src/app/services/verifyService', () => ({
  readVerifyTargetMaterials: jest.fn(),
}));

const readMaterialsMock = readVerifyTargetMaterials as jest.MockedFunction<
  typeof readVerifyTargetMaterials
>;

function makeDocument(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  // フェーズ 1 は 1 文書 = 1 study。文書ごとに一意な study_id を自動採番する
  const documentId = overrides.documentId ?? 'doc-1';
  return {
    documentId,
    studyId: `study-${documentId}`,
    documentRole: 'article',
    driveFileId: 'drive-1',
    sourceFileId: 'src-1',
    filename: 'smith2020.pdf',
    pmid: null,
    doi: null,
    textRef: 'ref',
    textStatus: 'ok',
    pageCount: 2,
    charCount: 1000,
    importedAt: 't0',
    importedBy: 'me@example.com',
    note: null,
    excluded: false,
    exclusionReason: null,
    exclusionNote: null,
    excludedAt: null,
    ...overrides,
  };
}

function makeStudy(overrides: Partial<StudyRecord> = {}): StudyRecord {
  return {
    studyId: 'study-doc-1',
    reviewSet: null,
    studyLabel: 'Smith 2020',
    registrationId: null,
    createdAt: 't0',
    createdBy: 'me@example.com',
    note: null,
    ...overrides,
  };
}

function makeField(overrides: Partial<SchemaField> = {}): SchemaField {
  return {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldId: 'f-total',
    fieldIndex: 1,
    section: 'methods',
    fieldName: 'sample_size_total',
    fieldLabel: '総サンプルサイズ',
    entityLevel: 'study',
    dataType: 'integer',
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: '総 N を抽出',
    example: null,
    aiGenerated: false,
    note: null,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    quoteTheme: null,
    quoteSeq: null,
    section: null,
    evidenceId: 'ev-1',
    runId: 'run-1',
    studyId: 'study-doc-1',
    documentId: 'doc-1',
    fieldId: 'f-total',
    entityKey: '-',
    value: '120',
    notReported: false,
    quote: 'a total of 120',
    page: 1,
    confidence: 'high',
    anchorStatus: 'exact',
    bboxPage: null,
    bbox: null,
    relocatedFrom: null,
    ...overrides,
  };
}

function makeMaterial(): VerifyTargetMaterial {
  return {
    target: {
      study: makeStudy(),
      documents: [makeDocument()],
      evidence: [makeEvidence()],
      fields: [makeField()],
      schemaVersion: 1,
      progress: { decided: 0, total: 1, byTab: [{ tab: 'study', decided: 0, total: 1 }] },
      armWarnings: [],
      quoteEvidence: [],
      aiExtractionStatus: 'extracted',
    },
    ownDecisions: [],
    armStructure: null,
  };
}

/** readVerifyTargetMaterials の既定モック応答（materials 1 件 + 空の runStartedAt） */
function makeMaterialsResult(materials: VerifyTargetMaterial[]) {
  return { materials, runStartedAt: new Map<string, string | null>() };
}

function makeDeps(): VerificationDeps {
  return {
    google: { fetch: jest.fn(), getAccessToken: jest.fn() },
    profile: { getProfileUserInfo: jest.fn() } as unknown as VerificationDeps['profile'],
    loadPdf: jest.fn(),
  };
}

function makeStore(patch: {
  withProject?: boolean;
  dashboard?: Partial<ReturnType<typeof createInitialState>['dashboard']>;
} = {}): Store {
  const state = createInitialState();
  state.reviewSets.sets = [];
  if (patch.withProject !== false) {
    state.currentProject = {
      projectId: 'p1',
      spreadsheetId: 'sheet-1',
      driveFolderId: 'folder-1',
      name: 'テスト SR',
    };
  }
  state.dashboard = { ...state.dashboard, ...(patch.dashboard ?? {}) };
  return createStore(state);
}

beforeEach(() => {
  readMaterialsMock.mockReset();
  readMaterialsMock.mockResolvedValue(makeMaterialsResult([makeMaterial()]));
});

describe('invalidateDashboard', () => {
  test('data / loadError をリセットする（PR #190: 抽出完了時に呼ぶ）。loading は触らない', () => {
    const store = makeStore({
      dashboard: {
        loading: true,
        loadError: '前回の読込エラー',
        data: {
          sections: ['methods'],
          rows: [],
          totals: {
            progress: { decided: 0, total: 0 },
            anchor: { numerator: 0, denominator: 0 },
            notReported: { numerator: 0, denominator: 0 },
          },
        },
      },
    });
    invalidateDashboard(store);
    const { dashboard } = store.getState();
    expect(dashboard.data).toBeNull();
    expect(dashboard.loadError).toBeNull();
    // loading は触らない
    expect(dashboard.loading).toBe(true);
  });
});

describe('loadDashboard', () => {
  test('検証素材を読み込み、マトリクスへ畳み込んで data に置く', async () => {
    const store = makeStore();
    await loadDashboard(store, makeDeps());
    const { dashboard } = store.getState();
    expect(readMaterialsMock).toHaveBeenCalledWith(store, expect.anything(), 'sheet-1', {
      assignedOnly: false,
    });
    expect(dashboard.loading).toBe(false);
    expect(dashboard.data?.sections).toEqual(['methods']);
    expect(dashboard.data?.rows[0]).toMatchObject({
      studyId: 'study-doc-1',
      studyLabel: 'Smith 2020',
      progress: { decided: 0, total: 1 },
    });
  });

  test('AI 抽出結果なし（Evidence 0 件）の study の手入力も進捗に含める', async () => {
    const material = makeMaterial();
    material.target.aiExtractionStatus = 'no_result';
    material.target.evidence = [];
    material.ownDecisions = [
      {
        decidedAt: 't-now',
        decidedBy: 'me@example.com',
        studyId: 'study-doc-1',
        fieldId: 'f-total',
        entityKey: '-',
        annotator: 'me@example.com',
        annotatorType: 'human_with_ai',
        schemaVersion: 1,
        action: 'accept',
        value: '120',
        note: null,
      },
    ];
    readMaterialsMock.mockResolvedValue(makeMaterialsResult([material]));
    const store = makeStore();
    await loadDashboard(store, makeDeps());
    const { dashboard } = store.getState();
    expect(dashboard.data?.rows[0]?.progress).toEqual({ decided: 1, total: 1 });
  });

  describe('要相談の一覧の範囲（issue #424）', () => {
    const decision = (annotator: string, action: 'accept' | 'flag_consult') => ({
      decidedAt: action === 'accept' ? 't1' : 't2', decidedBy: annotator, studyId: 'study-doc-1', fieldId: 'f-total',
      entityKey: '-', annotator, annotatorType: 'human_with_ai' as const, schemaVersion: 1, action, value: '120', note: null,
    });
    function materialWithFlags(): VerifyTargetMaterial {
      const material = makeMaterial();
      material.ownDecisions = [decision('me@example.com', 'accept'), decision('me@example.com', 'flag_consult')];
      material.studyDecisions = [...material.ownDecisions, decision('a@example.com', 'accept'), decision('a@example.com', 'flag_consult')];
      return material;
    }
    test.each(['途中', '完了', '相談開始', '担当ペア'])('全除外でも %s の状態に応じて他人の値とメモを扱う', async (mode) => {
      const store = makeStore();
      const material = materialWithFlags();
      material.target.documents = [makeDocument({ excluded: true })];
      const studyId = material.target.study.studyId;
      const me = 'me@example.com';
      const other = 'a@example.com';
      const openedAt = '2026-12-30T01:00:00.000Z';
      material.studyDecisions = [
        ...material.ownDecisions, { ...decision(other, 'flag_consult'), value: '秘密', note: '秘密のメモ' },
        ...(mode === '途中' || mode === '相談開始' ? [] : [decision(other, 'accept')]),
      ];
      if (mode === '相談開始') material.studyDecisions.push(buildDiscussionOpening({
        studyId, decidedAt: openedAt, openedAt, decidedBy: me, schemaVersion: 2,
      }));
      if (mode === '担当ペア') {
        material.studyDecisions.push({ ...decision('third', 'accept'), fieldId: 'old' });
        store.setState({ reviewSets: { ...store.getState().reviewSets,
          sets: [reviewSet({ studyIds: [studyId], reviewerEmails: [me, other] })] } });
        jest.mocked(readReviewSetProgressMaterials).mockResolvedValueOnce({
          activeStudies: [], studies: [], fields: [], decisions: [], armStructures: new Map(),
          aiEvidenceByStudy: new Map(), outcomeList: null,
        });
      }
      readMaterialsMock.mockResolvedValue({ ...makeMaterialsResult([material]), annotator: me,
        agreementSource: { studies: [makeStudy()], documents: material.target.documents,
          decisions: material.studyDecisions, armRows: [], evidenceByStudy: new Map(), outcomeList: null } });
      jest.mocked(listSchemaVersions).mockResolvedValueOnce([{ schemaVersion: 2, parentVersion: 1,
        protocolVersion: 1, createdByType: 'user_edit', createdAt: 't1', createdBy: 'owner', note: null }]);
      jest.mocked(getSchemaFieldsByVersion).mockResolvedValueOnce([makeField()]);
      await loadDashboard(store, makeDeps());
      const consults = store.getState().dashboard.data?.rows[0]?.consults;
      expect(consults?.[1]).toMatchObject({ own: true, hidden: false, value: '120' });
      if (mode === '途中') {
        expect(consults?.[0]).toMatchObject({ hidden: true, value: null, flag: { note: null, value: null } });
        expect(JSON.stringify(store.getState().dashboard)).not.toContain('秘密');
      } else {
        expect(consults?.[0]).toMatchObject({ hidden: false, flag: { note: '秘密のメモ' } });
      }
    });

    const annotatorsOf = (store: Store) =>
      store.getState().dashboard.data?.rows[0]?.consults?.map((cell) => [cell.flag.annotator, cell.own]);

    test.each(['owner', 'adjudicator'] as const)('%s には全レビュアーの印を出し、自分の印を見分ける', async (role) => {
      readMaterialsMock.mockResolvedValue({ ...makeMaterialsResult([materialWithFlags()]), annotator: 'me@example.com' });
      const store = makeStore();
      store.setState({ role: { ...store.getState().role, role } });
      await loadDashboard(store, makeDeps());
      expect(annotatorsOf(store)).toEqual([['a@example.com', false], ['me@example.com', true]]);
    });

    test('レビュアーには自分の印だけを出す', async () => {
      readMaterialsMock.mockResolvedValue({ ...makeMaterialsResult([materialWithFlags()]), annotator: 'me@example.com' });
      const store = makeStore();
      store.setState({ role: { ...store.getState().role, role: 'reviewer_with_ai' } });
      await loadDashboard(store, makeDeps());
      expect(annotatorsOf(store)).toEqual([['me@example.com', true]]);
    });

    test('全判定の素材が無ければ自分の印だけ、メールアドレスが分からなければ自分の印として扱わない', async () => {
      const withoutAll = materialWithFlags();
      delete withoutAll.studyDecisions;
      readMaterialsMock.mockResolvedValue(makeMaterialsResult([withoutAll]));
      const store = makeStore();
      await loadDashboard(store, makeDeps());
      expect(annotatorsOf(store)).toEqual([['me@example.com', true]]);
      readMaterialsMock.mockResolvedValue(makeMaterialsResult([materialWithFlags()]));
      await loadDashboard(store, makeDeps(), { force: true });
      expect(annotatorsOf(store)).toEqual([['a@example.com', false], ['me@example.com', false]]);
    });
  });

  test('表示中の抽出より前の判定も進捗に含める', async () => {
    const material = makeMaterial(); // evidence の runId は既定 'run-1'
    material.ownDecisions = [
      {
        decidedAt: '2026-07-19T00:00:00Z', // 表示 run の started_at より前
        decidedBy: 'me@example.com',
        studyId: 'study-doc-1',
        fieldId: 'f-total',
        entityKey: '-',
        annotator: 'me@example.com',
        annotatorType: 'human_with_ai',
        schemaVersion: 1,
        action: 'accept',
        value: '120',
        note: null,
      },
    ];
    readMaterialsMock.mockResolvedValue({
      materials: [material],
      runStartedAt: new Map([['run-1', '2026-07-20T00:00:00Z']]),
    });
    const store = makeStore();
    await loadDashboard(store, makeDeps());
    const { dashboard } = store.getState();
    expect(dashboard.data?.rows[0]?.progress).toEqual({ decided: 1, total: 1 });
  });

  test('プロジェクト未選択・読込中・読込済みはスキップし、force で再読込する', async () => {
    await loadDashboard(makeStore({ withProject: false }), makeDeps());
    expect(readMaterialsMock).not.toHaveBeenCalled();

    await loadDashboard(makeStore({ dashboard: { loading: true } }), makeDeps());
    expect(readMaterialsMock).not.toHaveBeenCalled();

    const loaded = makeStore({
      dashboard: {
        data: {
          sections: [],
          rows: [],
          totals: {
            progress: { decided: 0, total: 0 },
            anchor: { numerator: 0, denominator: 0 },
            notReported: { numerator: 0, denominator: 0 },
          },
        },
      },
    });
    await loadDashboard(loaded, makeDeps());
    expect(readMaterialsMock).not.toHaveBeenCalled();
    await loadDashboard(loaded, makeDeps(), { force: true });
    expect(readMaterialsMock).toHaveBeenCalledTimes(1);
    expect(loaded.getState().dashboard.data?.rows).toHaveLength(1);
  });

  test('読み込み失敗は loadError（Error 以外は文字列化）', async () => {
    const store = makeStore();
    readMaterialsMock.mockRejectedValue(new Error('権限がありません'));
    await loadDashboard(store, makeDeps());
    expect(store.getState().dashboard.loadError).toBe('権限がありません');
    expect(store.getState().dashboard.loading).toBe(false);

    const store2 = makeStore();
    readMaterialsMock.mockRejectedValue('壊れた応答');
    await loadDashboard(store2, makeDeps());
    expect(store2.getState().dashboard.loadError).toBe('壊れた応答');
  });
});

test.each(['owner', 'adjudicator', 'reviewer_with_ai'] as const)(
  '%s の一致集計は権限を確認して最新スキーマで作り、再読込と無効化を反映する', async (role) => {
    const store = makeStore();
    store.setState({ role: { ...store.getState().role, role } });
    const material = makeMaterial();
    material.target.documents = [makeDocument({ excluded: true })];
    const agreementSource = {
      studies: [makeStudy()], documents: [makeDocument()], armRows: [], outcomeList: null,
      decisions: [decision({ studyId: 'study-doc-1', fieldId: 'f-total' })], evidenceByStudy: new Map(),
    };
    readMaterialsMock.mockResolvedValue({ ...makeMaterialsResult([material]), agreementSource });
    jest.mocked(listSchemaVersions).mockReset().mockResolvedValue([{
      schemaVersion: 2, parentVersion: 1, protocolVersion: 1, createdByType: 'user_edit',
      createdAt: 't1', createdBy: 'owner', note: null,
    }]);
    jest.mocked(getSchemaFieldsByVersion).mockReset().mockResolvedValue([makeField()]);
    await loadDashboard(store, makeDeps());
    expect(store.getState().dashboard.data?.rows[0]?.excluded).toBe(true);
    if (role === 'reviewer_with_ai') {
      expect(listSchemaVersions).not.toHaveBeenCalled();
      expect(store.getState().dashboard.agreement).toBeNull();
      return;
    }
    expect(getSchemaFieldsByVersion).toHaveBeenCalledWith('sheet-1', 2, expect.anything());
    expect(store.getState().dashboard.agreement?.rows).toHaveLength(1);
    jest.mocked(listSchemaVersions).mockResolvedValue([]);
    readMaterialsMock.mockResolvedValue({ ...makeMaterialsResult([]), agreementSource, annotator: 'owner' });
    await loadDashboard(store, makeDeps(), { force: true });
    expect(store.getState().dashboard.agreement?.rows).toEqual([]);
    expect(getSchemaFieldsByVersion).toHaveBeenCalledTimes(1);
    invalidateDashboard(store);
    expect(store.getState().dashboard.agreement).toBeNull();
  },
);
