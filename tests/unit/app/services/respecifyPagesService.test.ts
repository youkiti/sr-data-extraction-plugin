import { createInitialState, createStore, type RespecifyPagesAction, type Store } from '../../../../src/app/store';
import {
  openExcludeDocument, openExcludeStudy, openMergeCandidate, patchDocuments, restoreDocument,
  saveDocumentRole, saveRegistrationId, saveStudyLabel, type DocumentsServiceDeps,
} from '../../../../src/app/services/documentsService';
import { respecifyPages } from '../../../../src/app/services/respecifyPagesService';
import { showToast } from '../../../../src/app/ui/toast';
import type { DocumentRecord } from '../../../../src/domain/document';
import {
  appendDocuments, ensureDocumentExclusionColumns, readDocuments, updateDocument, updateDocuments,
} from '../../../../src/features/documents/documentRepository';
import { extractTextLayer } from '../../../../src/features/documents/extractTextLayer';
import {
  appendStudies, ensureStudyReviewSetColumn, readStudies, updateStudy,
} from '../../../../src/features/documents/studyRepository';
import { readRunStudyCoverage } from '../../../../src/features/extraction/runRepository';
import { appendReviewSetRows, readReviewSetRows } from '../../../../src/features/project/reviewSetRepository';
import { loadProjectMeta } from '../../../../src/features/project/selectProject';
import { loadTiabHandoff } from '../../../../src/features/project/tiabHandoffStore';
import {
  ensureChildFolder, getFileBinary, listFolderPdfs, uploadBinaryFile, uploadTextFile,
} from '../../../../src/lib/google/drive';
import { getCurrentUserEmail } from '../../../../src/lib/google/identity';
import { t } from '../../../../src/lib/i18n';
import { md5Hex } from '../../../../src/utils/md5';
import { reviewSet, study } from '../../features/review/reviewSetFixtures';

jest.mock('../../../../src/app/ui/toast');
jest.mock('../../../../src/features/documents/documentRepository');
jest.mock('../../../../src/features/documents/extractTextLayer');
jest.mock('../../../../src/features/documents/studyRepository', () => ({
  ...jest.requireActual('../../../../src/features/documents/studyRepository'),
  readStudies: jest.fn(), updateStudy: jest.fn(), appendStudies: jest.fn(), ensureStudyReviewSetColumn: jest.fn(),
}));
jest.mock('../../../../src/features/project/reviewSetRepository', () => ({
  ...jest.requireActual('../../../../src/features/project/reviewSetRepository'),
  readReviewSetRows: jest.fn(), appendReviewSetRows: jest.fn(),
}));
jest.mock('../../../../src/features/project/selectProject', () => ({ loadProjectMeta: jest.fn() }));
jest.mock('../../../../src/features/extraction/runRepository');
jest.mock('../../../../src/features/project/tiabHandoffStore');
jest.mock('../../../../src/lib/storage/chromeStorage');
jest.mock('../../../../src/lib/google/drive');
jest.mock('../../../../src/lib/google/identity');

const project = { projectId: 'p', spreadsheetId: 'sheet', driveFolderId: 'folder', name: '研究' };
const doc: DocumentRecord = {
  documentId: 'd', studyId: 's1', documentRole: 'supplement', driveFileId: 'copy', sourceFileId: 'source',
  filename: 'a (p. 3-6).pdf', note: 'pdf_pages=3-6/21', pmid: '123', doi: 'doi',
  textRef: null, textStatus: 'ok', pageCount: 4, charCount: 100, importedBy: 'owner', importedAt: 'then',
  excluded: false, exclusionReason: null, exclusionNote: null, excludedAt: null,
};
const old = study({ registrationId: 'NCT12345678', note: '引き継ぐ' });
const other = study({ studyId: 'other' });
const bytes = new ArrayBuffer(4);
const duplicate = { ...doc, documentId: 'existing', driveFileId: 'match', filename: 'existing.pdf' };
const pending = {
  ...duplicate, note: 'pdf_pages=3-4/21',
  excluded: true, exclusionNote: 'ページを指定し直す処理の途中（元の文書: d）',
};
const match = { id: 'match', name: 'existing.pdf', md5Checksum: md5Hex(bytes) };
let store: Store;
let deps: DocumentsServiceDeps;
const state = () => store.getState().documents;
const act = (action: RespecifyPagesAction) => respecifyPages(store, deps, action);
const confirm = () => act('confirm');

function switchProject(): void {
  store.setState({
    ...createInitialState(),
    currentProject: { ...project, projectId: 'other', spreadsheetId: 'other-sheet' },
  });
}

function assign(id = 's1'): void {
  const sets = [reviewSet({ studyIds: [id] })];
  store.setState({ reviewSets: { ...store.getState().reviewSets, sets } });
  jest.mocked(readReviewSetRows).mockResolvedValue(sets);
}

beforeEach(async () => {
  jest.resetAllMocks();
  const initial = createInitialState();
  initial.currentProject = project;
  initial.documents.records = [doc];
  initial.documents.studies = [old, other];
  initial.documents.selectedStudyIds = ['s1', 'other'];
  initial.documents.tiabImport.plan = {
    phase: 'fulltext', totalReferences: 1, includeCount: 1, orIncludeCount: 1,
    adjudicationExcluded: [], notCandidateExcluded: [], items: [], studyUpdates: [], documentUpdates: [doc],
  };
  store = createStore(initial);
  let next = 0;
  deps = {
    google: { fetch: jest.fn(), getAccessToken: jest.fn() },
    profile: { getProfileUserInfo: jest.fn() },
    picker: {
      extensionId: 'ext', pickerPageUrl: 'url', getAccessToken: jest.fn(), createTab: jest.fn(),
      removeTab: jest.fn(), addExternalMessageListener: jest.fn(), addTabRemovedListener: jest.fn(),
    },
    extractPdfPages: jest.fn().mockResolvedValue(bytes),
    loadPdf: jest.fn().mockResolvedValue({ numPages: 2, destroy: jest.fn() }),
    newUuid: () => 'id' + ++next, now: () => 'now',
  };
  jest.mocked(getFileBinary).mockResolvedValue(bytes);
  jest.mocked(readDocuments).mockResolvedValue([doc]);
  jest.mocked(readStudies).mockResolvedValue([old]);
  jest.mocked(ensureChildFolder).mockImplementation(async (name) => ({ id: name, webViewLink: name }));
  jest.mocked(listFolderPdfs).mockResolvedValue([]);
  jest.mocked(uploadBinaryFile).mockResolvedValue({ id: 'pdf', webViewLink: 'pdf' });
  jest.mocked(extractTextLayer).mockResolvedValue({
    pageCount: 2, textStatus: 'ok', charCount: 50, pages: [], serializedText: 'abc',
  });
  jest.mocked(uploadTextFile).mockResolvedValue({ id: 'txt', webViewLink: 'text' });
  jest.mocked(getCurrentUserEmail).mockResolvedValue('owner@example.com');
  jest.mocked(loadProjectMeta).mockResolvedValue({
    ...project, projectTitle: '研究', schemaVersion: '1.0', createdAt: 'then', createdBy: 'owner@example.com',
  });
  jest.mocked(readRunStudyCoverage).mockResolvedValue({
    extracted: new Set(), interrupted: new Set(), latestCompletedRunByStudy: new Map(),
  });
  jest.mocked(loadTiabHandoff).mockResolvedValue(null);
  await act({ open: 'd' });
  await act({ patch: { input: '3-4', mode: 'drop' } });
});

test('最新の行から同じ試験の全文書を付け替え、担当セットを引き継ぐ', async () => {
  assign();
  const latest = { ...doc, pmid: '456', documentRole: 'protocol' as const };
  const sibling = { ...doc, documentId: 'sibling', excluded: true, exclusionNote: '既存' };
  const unrelated = { ...doc, documentId: 'unrelated', studyId: 'other' };
  jest.mocked(readDocuments).mockResolvedValueOnce([doc]).mockResolvedValue([latest, sibling, unrelated]);
  jest.mocked(readStudies).mockResolvedValue([{ ...old, studyLabel: '最新' }, other]);
  store.setState({ dashboard: { ...store.getState().dashboard, loadError: '前回' } });
  await confirm();
  expect(store.getState().dashboard.loadError).toBeNull();
  const order = [
    getFileBinary, deps.extractPdfPages, deps.loadPdf, readDocuments, ensureChildFolder, listFolderPdfs,
    uploadBinaryFile, extractTextLayer, uploadTextFile, getCurrentUserEmail, readStudies,
    ensureDocumentExclusionColumns, ensureStudyReviewSetColumn, appendStudies, appendDocuments,
    updateDocuments, appendReviewSetRows,
  ].map((fn) => (fn as jest.Mock).mock.invocationCallOrder[0]!);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(getFileBinary).toHaveBeenCalledWith('copy', deps.google);
  expect(deps.extractPdfPages).toHaveBeenCalledWith(bytes, [[0, 1]]);
  expect(uploadTextFile).toHaveBeenCalledWith({ name: 'id1.txt', content: 'abc', parentId: 'extracted_texts' }, deps.google);
  expect(readDocuments).toHaveBeenCalledTimes(2);
  expect(jest.mocked(readDocuments).mock.invocationCallOrder[1]).toBeGreaterThan(jest.mocked(getCurrentUserEmail).mock.invocationCallOrder[0]!);
  expect(appendStudies).toHaveBeenCalledWith('sheet', [{
    ...old, studyLabel: '最新', studyId: 'id2', createdAt: 'now', createdBy: 'owner@example.com', reviewSet: 'group-1',
  }], deps.google);
  const replacement = {
    ...latest, studyId: 'id2', documentId: 'id1', driveFileId: 'pdf', filename: 'a (p. 3-4).pdf',
    note: 'pdf_pages=3-4/21', importedBy: 'owner@example.com', importedAt: 'now',
    textRef: 'text', charCount: 50, pageCount: 2,
  };
  const exclusion = { excluded: true, exclusionReason: 'other', excludedAt: 'now' };
  expect(appendDocuments).toHaveBeenCalledWith('sheet', [{
    ...replacement, studyId: 's1', ...exclusion, exclusionNote: 'ページを指定し直す処理の途中（元の文書: d）',
  }], deps.google);
  const source = { ...latest, studyId: 'id2', ...exclusion, exclusionNote: 'ページを指定し直したため' };
  const moved = { ...sibling, studyId: 'id2' };
  expect(updateDocuments).toHaveBeenCalledTimes(1);
  expect(updateDocuments).toHaveBeenCalledWith('sheet', [source, moved, replacement], deps.google);
  expect(appendReviewSetRows).toHaveBeenCalledWith('sheet', [expect.objectContaining({ studyIds: ['id2'] })], deps.google);
  expect(state().records).toEqual([source, moved, unrelated, replacement]);
  expect(state().studies).toHaveLength(3);
  expect(store.getState().counts.documents).toBe(4);
  expect(state().selectedStudyIds).toEqual(['other']);
  expect(state().tiabImport.plan).toBeNull();
  expect(state().respecifyDialog).toBeUndefined();
  expect(state().respecifying).toBe(false);
  expect(showToast).toHaveBeenCalledWith(t('documents.toastRespecified', { n: 2 }));
});

test.each([
  ['a (p. 3-6)', 'a (p. 3-4)'],
  ['Smith 2020', 'Smith 2020'],
  ['b (p. 3-6)', 'b (p. 3-6)'],
  ['a (p. 3-6) 改', 'a (p. 3-6) 改'],
])('試験名「%s」が元の自動の名前と完全に一致するときだけ新しいファイル名に合わせる', async (studyLabel, expected) => {
  jest.mocked(readStudies).mockResolvedValue([{ ...old, studyLabel }]);
  await confirm();
  const added = { studyId: 'id2', studyLabel: expected };
  expect(appendStudies).toHaveBeenCalledWith('sheet', [expect.objectContaining(added)], deps.google);
  expect(state().studies?.at(-1)).toMatchObject(added);
  expect(state().studies?.find((row) => row.studyId === 's1')?.studyLabel).toBe(studyLabel);
});

test('ページ指定なしで取り込んだ文書の自動の名前にページ範囲を付ける', async () => {
  const paper = { ...doc, filename: 'paper.PDF', note: null };
  const original = { ...old, studyLabel: 'paper' };
  patchDocuments(store, { records: [paper], studies: [original] });
  jest.mocked(readDocuments).mockResolvedValue([paper]);
  jest.mocked(readStudies).mockResolvedValue([original]);
  await confirm();
  expect(state().studies?.at(-1)?.studyLabel).toBe('paper (p. 1-2)');
});

test('画面では自動の名前でも書き込み直前に読み直した試験名が編集済みなら引き継ぐ', async () => {
  patchDocuments(store, { studies: [{ ...old, studyLabel: 'a (p. 3-6)' }] });
  jest.mocked(readStudies).mockResolvedValue([{ ...old, studyLabel: 'Smith 2020' }]);
  await confirm();
  expect(state().studies?.at(-1)?.studyLabel).toBe('Smith 2020');
});

test.each([true, false])('未割当のまま作り直す（別の試験で使用中 %s）', async (active) => {
  if (active) {
    assign('other');
    jest.mocked(readStudies).mockResolvedValue([old, other]);
    jest.mocked(readDocuments).mockResolvedValue([doc, { ...doc, documentId: 'b', studyId: 'other' }]);
  }
  delete deps.now;
  delete deps.newUuid;
  jest.mocked(getCurrentUserEmail).mockResolvedValue(null);
  await confirm();
  expect(state().studies?.at(-1)).toMatchObject({ reviewSet: null, createdBy: '' });
  expect(ensureStudyReviewSetColumn).not.toHaveBeenCalled();
  expect(appendReviewSetRows).toHaveBeenCalledTimes(active ? 1 : 0);
});

test.each([
  ['keep', '', 'documents.pageFormat'], ['keep', '5', 'documents.pageBounds'],
  ['keep', '1-4', 'documents.respecifyAll'], ['drop', '1-4', 'documents.respecifyNone'],
] as const)('入力エラー %s %s は書き込まない', async (mode, input, key) => {
  await act({ patch: { mode, input } });
  await confirm();
  expect(state().respecifyDialog?.error).toBe(t(key, { n: 4 }));
  await act({ patch: { input: '1' } });
  expect(state().respecifyDialog?.error).toBeNull();
  expect(getFileBinary).not.toHaveBeenCalled();
});

test.each([true, false])('途中の行と重複しても通常の行を優先する（除外 %s）', async (excluded) => {
  jest.mocked(readDocuments).mockResolvedValue([doc, pending, { ...duplicate, documentId: 'normal', excluded }]);
  jest.mocked(listFolderPdfs).mockResolvedValue([match]);
  await confirm();
  expect(state().respecifyDialog?.error).toBe(t(excluded
    ? 'documents.respecifyDuplicateExcluded' : 'documents.respecifyDuplicate', { filename: duplicate.filename }));
  expect(uploadBinaryFile).not.toHaveBeenCalled();
  expect(appendStudies).not.toHaveBeenCalled();
});

test('途中の行だけなら保存済みの PDF とテキストを再利用し、元の文書の属性に戻す', async () => {
  jest.mocked(readDocuments).mockResolvedValue([doc, { ...pending, pmid: null, sourceFileId: null }]);
  jest.mocked(listFolderPdfs).mockResolvedValue([match]);
  await confirm();
  expect(uploadBinaryFile).not.toHaveBeenCalled();
  expect(extractTextLayer).not.toHaveBeenCalled();
  expect(appendDocuments).not.toHaveBeenCalled();
  expect(state().records).toHaveLength(2);
  expect(state().records?.[1]).toMatchObject({
    documentId: 'existing', studyId: 'id1', pmid: '123', sourceFileId: 'source', note: 'pdf_pages=3-4/21',
    excluded: false, exclusionNote: null, exclusionReason: null, excludedAt: null,
  });
});

test.each(['切り出し', 'ページ数', 'アップロード', '抽出', 'テキスト保存', '担当セット読込', '一覧再取得'])(
  '%s の失敗は入力を残し、再試行できる', async (stage) => {
    const error = new Error('失敗');
    switch (stage) {
      case '切り出し': jest.mocked(deps.extractPdfPages).mockRejectedValueOnce(error); break;
      case 'ページ数':
        jest.mocked(deps.loadPdf).mockResolvedValueOnce({ numPages: 1, getPage: jest.fn(), destroy: jest.fn() });
        break;
      case 'アップロード': jest.mocked(uploadBinaryFile).mockRejectedValueOnce(error); break;
      case '抽出': jest.mocked(extractTextLayer).mockRejectedValueOnce(error); break;
      case 'テキスト保存': jest.mocked(uploadTextFile).mockRejectedValueOnce(error); break;
      case '担当セット読込':
        store.setState({ role: { ...store.getState().role, role: 'reviewer_with_ai' } });
        jest.mocked(readReviewSetRows).mockRejectedValueOnce(error);
        break;
      case '一覧再取得': jest.mocked(readStudies).mockRejectedValueOnce(error); break;
    }
    await confirm();
    expect(state().respecifying).toBe(false);
    expect(state().respecifyDialog?.input).toBe('3-4');
    expect(state().respecifyDialog?.error).toBe(t('documents.respecifyFailed', {
      reason: stage === 'ページ数' ? t('documents.pageMismatch') : '失敗',
    }));
    expect(showToast).toHaveBeenCalledWith(state().respecifyDialog?.error);
    expect(appendStudies).not.toHaveBeenCalled();
    expect(readRunStudyCoverage).toHaveBeenCalledTimes(['担当セット読込', '一覧再取得'].includes(stage) ? 2 : 1);
    store.setState({ reviewSets: { ...store.getState().reviewSets, sets: [], error: null } });
    await confirm();
    expect(updateDocuments).toHaveBeenCalledTimes(1);
    expect(state().respecifyDialog).toBeUndefined();
  },
);

test.each(['Studies', 'Documents', '一括更新'])('%s の失敗は再読込後にやり直す', async (stage) => {
  jest.mocked(readStudies).mockResolvedValue([{ ...old, studyLabel: 'a (p. 3-6)' }]);
  const error = new Error('通信失敗');
  if (stage === 'Studies') jest.mocked(appendStudies).mockRejectedValueOnce(error);
  if (stage === 'Documents') jest.mocked(appendDocuments).mockRejectedValueOnce(error);
  if (stage === '一括更新') {
    jest.mocked(updateDocuments).mockImplementationOnce(async () => {
      jest.mocked(deps.extractPdfPages).mockResolvedValueOnce(new ArrayBuffer(8));
      jest.mocked(readDocuments).mockResolvedValue([doc, pending]);
      jest.mocked(listFolderPdfs).mockResolvedValue([match]);
      throw error;
    });
  }
  await confirm();
  expect(readRunStudyCoverage).toHaveBeenCalledTimes(2);
  expect(state().respecifyDialog?.error).toBe(t('documents.respecifyWriteFailed', { reason: error.message }));
  expect(state().respecifying).toBe(false);
  expect(state().tiabImport.plan).toBeNull();
  await confirm();
  expect(state().respecifyDialog).toBeUndefined();
  expect(state().records?.[0]?.excluded).toBe(true);
  expect(state().studies?.at(-1)?.studyLabel).toBe('a (p. 3-4)');
  expect(uploadBinaryFile).toHaveBeenCalledTimes(stage === '一括更新' ? 1 : 2);
  if (stage === '一括更新') {
    expect(appendDocuments).toHaveBeenCalledTimes(1);
    expect(state().records?.[1]?.documentId).toBe('existing');
  }
});

test.each([
  ['a (p. 3-6)', 'a (p. 3-4)'],
  [old.studyLabel, old.studyLabel],
])('担当セットの更新だけ失敗したときは再作成を勧めず割り当ての確認を案内する（%s）', async (studyLabel, label) => {
  assign();
  jest.mocked(readStudies).mockResolvedValue([{ ...old, studyLabel }]);
  store.setState({ verify: { ...store.getState().verify, selectedStudyId: 's1' } });
  jest.mocked(appendReviewSetRows).mockImplementationOnce(async () => {
    expect(store.getState().verify.selectedStudyId).toBeNull();
    jest.mocked(readDocuments).mockResolvedValue([{ ...doc, excluded: true }]);
    throw new Error('失敗');
  });
  await confirm();
  expect(store.getState().verify.selectedStudyId).toBeNull();
  expect(state().respecifyDialog).toBeUndefined();
  expect(state().tiabImport.plan).toBeNull();
  expect(showToast).toHaveBeenCalledWith(t('documents.respecifyCheckNeeded', { reason: '失敗', label }));
});

test('再読込中も操作を止め、失敗時は結果の確認を案内する', async () => {
  jest.mocked(ensureDocumentExclusionColumns).mockRejectedValueOnce(new Error('書込'));
  jest.mocked(readRunStudyCoverage).mockImplementationOnce(async () => {
    expect(state().respecifying).toBe(true);
    throw new Error('読込');
  });
  await confirm();
  expect(state().loadError).toBe('読込');
  expect(state().respecifyDialog?.error).toBe(t('documents.respecifyReloadFailed', { reason: '書込' }));
  expect(state().respecifying).toBe(false);
  expect(state().tiabImport.plan).toBeNull();
});

test.each(['画面', '初回', '直前', '試験なし', '途中の行が解除済み'])('%s で変更を検出したら一覧を読み直す', async (stage) => {
  if (stage === '画面') patchDocuments(store, { records: [] });
  if (stage === '初回') jest.mocked(readDocuments).mockResolvedValueOnce([]);
  if (stage === '直前') jest.mocked(readDocuments).mockResolvedValueOnce([doc]).mockResolvedValue([{ ...doc, excluded: true }]);
  if (stage === '試験なし') jest.mocked(readStudies).mockResolvedValueOnce([]);
  if (stage === '途中の行が解除済み') {
    jest.mocked(readDocuments).mockResolvedValueOnce([doc, pending]).mockResolvedValue([doc, duplicate]);
    jest.mocked(listFolderPdfs).mockResolvedValue([match]);
  }
  await confirm();
  expect(ensureDocumentExclusionColumns).not.toHaveBeenCalled();
  expect(readRunStudyCoverage).toHaveBeenCalledTimes(2);
  expect(showToast).toHaveBeenCalledWith(t('documents.respecifyStale'));
  expect(state().respecifyDialog).toBeUndefined();
});

test('確認欄は互いに閉じ、除外済み・ページ不足・不明・未選択なら開かない', async () => {
  openMergeCandidate(store, ['s1', 'other']);
  expect(state().respecifyDialog).toBeUndefined();
  await act({ open: 'd' });
  expect(state().mergeDialog).toBeNull();
  openExcludeStudy(store, 's1');
  expect(state().respecifyDialog).toBeUndefined();
  await act({ open: 'd' });
  expect(state().exclusionDialog).toBeNull();
  openExcludeDocument(store, 'd');
  expect(state().respecifyDialog).toBeUndefined();
  await act({ open: 'd' });
  await act('cancel');
  await confirm();
  for (const records of [[], [{ ...doc, excluded: true }], [{ ...doc, pageCount: 1 }], [{ ...doc, pageCount: null }]]) {
    patchDocuments(store, { records });
    await act({ open: 'd' });
    expect(state().respecifyDialog).toBeUndefined();
  }
  store.setState({ currentProject: null });
  await act({ open: 'd' });
  expect(state().respecifyDialog).toBeUndefined();
});

test.each(['importing', 'merging', 'excluding', 'loading', 'applying'] as const)('%s 中は開始できない', async (key) => {
  patchDocuments(store, key === 'loading' || key === 'applying'
    ? { tiabImport: { ...state().tiabImport, [key]: true } } : { [key]: true });
  await confirm();
  expect(getFileBinary).not.toHaveBeenCalled();
  await act('cancel');
  await act({ open: 'd' });
  expect(state().respecifyDialog).toBeUndefined();
});

test('処理中は入力変更、キャンセル、二重実行を無視する', async () => {
  const done = confirm();
  await act({ patch: { input: '1' } });
  await act('cancel');
  await confirm();
  expect(state().respecifyDialog?.input).toBe('3-4');
  await done;
  expect(updateDocuments).toHaveBeenCalledTimes(1);
});

test.each(['切り出し中', '抽出中', '書込前', '書込中', '再読込中'])('%s のプロジェクト変更は別の画面とシートに影響しない', async (stage) => {
  assign();
  if (stage === '切り出し中') jest.mocked(deps.extractPdfPages).mockImplementationOnce(async () => {
    switchProject();
    return bytes;
  });
  if (stage === '抽出中') jest.mocked(extractTextLayer).mockImplementationOnce(async () => {
    switchProject();
    return { pageCount: 2, textStatus: 'ok', charCount: 50, pages: [], serializedText: 'abc' };
  });
  if (stage === '書込前') jest.mocked(readStudies).mockImplementationOnce(async () => {
    switchProject();
    return [old];
  });
  if (stage === '書込中') jest.mocked(appendStudies).mockImplementationOnce(async () => switchProject());
  if (stage === '再読込中') {
    jest.mocked(updateDocuments).mockRejectedValueOnce(new Error('失敗'));
    jest.mocked(readRunStudyCoverage).mockImplementationOnce(async () => {
      switchProject();
      throw new Error('失敗');
    });
  }
  await confirm();
  expect(store.getState().currentProject?.projectId).toBe('other');
  expect(state()).toEqual(createInitialState().documents);
  expect(store.getState().reviewSets).toEqual(createInitialState().reviewSets);
  expect(showToast).not.toHaveBeenCalled();
  if (stage === '切り出し中' || stage === '抽出中') expect(uploadTextFile).not.toHaveBeenCalled();
  if (['切り出し中', '抽出中', '書込前'].includes(stage)) {
    expect(ensureDocumentExclusionColumns).not.toHaveBeenCalled();
  } else if (stage === '書込中') {
    expect(appendDocuments).toHaveBeenCalledWith('sheet', expect.any(Array), deps.google);
    expect(updateDocuments).toHaveBeenCalledWith('sheet', expect.any(Array), deps.google);
    expect(appendReviewSetRows).toHaveBeenCalledWith('sheet', expect.any(Array), deps.google);
  }
});

test.each([
  { exclusionNote: 'ページを指定し直す処理の途中（元の文書: different）' },
  { note: 'pdf_pages=5-6/21' },
  { studyId: 'other' },
  { driveFileId: 'missing' },
])('途中の行の条件が違えば再利用しない %j', async (change) => {
  jest.mocked(readDocuments).mockResolvedValue([doc, { ...pending, ...change }]);
  jest.mocked(listFolderPdfs).mockResolvedValue([match]);
  await confirm();
  expect(uploadBinaryFile).toHaveBeenCalledTimes(1);
  expect(appendDocuments).toHaveBeenCalledTimes(1);
});

test.each([true, false])('MD5 が違っても同じ試験・原本・ページ・名前の行を優先する（除外 %s）', async (excluded) => {
  const normal = {
    ...duplicate, documentId: 'normal', driveFileId: 'normal-pdf', note: pending.note,
    filename: 'a (p. 3-4).pdf', excluded,
  };
  jest.mocked(readDocuments).mockResolvedValue([doc, pending, normal]);
  jest.mocked(listFolderPdfs).mockResolvedValue([match, { id: 'normal-pdf', name: normal.filename, md5Checksum: 'other' }]);
  await confirm();
  expect(state().respecifyDialog?.error).toBe(t(excluded
    ? 'documents.respecifyDuplicateExcluded' : 'documents.respecifyDuplicate', { filename: normal.filename }));
  expect(uploadBinaryFile).not.toHaveBeenCalled();
  expect(updateDocuments).not.toHaveBeenCalled();
});

test('オーナーでも担当セットを読めなければ書き込まず、次の確定で読み直す', async () => {
  store.setState({ role: { ...store.getState().role, role: 'owner' } });
  jest.mocked(readReviewSetRows).mockRejectedValueOnce(new Error('読込失敗')).mockResolvedValue([]);
  await confirm();
  expect(state().respecifyDialog).toMatchObject({
    input: '3-4', error: t('documents.respecifyFailed', { reason: '読込失敗' }),
  });
  expect(ensureChildFolder).not.toHaveBeenCalled();
  expect(appendStudies).not.toHaveBeenCalled();
  await confirm();
  expect(readReviewSetRows).toHaveBeenCalledTimes(2);
  expect(updateDocuments).toHaveBeenCalledTimes(1);
});

test('担当セットを初めて読んだ後に止まっても、試験の一覧を保つ', async () => {
  store.setState({ role: { ...store.getState().role, role: 'owner' } });
  jest.mocked(readReviewSetRows).mockResolvedValue([]);
  jest.mocked(uploadBinaryFile).mockRejectedValueOnce(new Error('失敗'));
  await confirm();
  expect(state().respecifyDialog?.error).toBe(t('documents.respecifyFailed', { reason: '失敗' }));
  expect(state().studies).toEqual([old]);
});

test('担当セットの読み込み中で結果もエラーもなければ書き込まない', async () => {
  store.setState({
    role: { ...store.getState().role, role: 'owner' },
    reviewSets: { ...store.getState().reviewSets, loading: true },
  });
  await confirm();
  expect(state().respecifyDialog?.error).toBe(t('documents.respecifyFailed', { reason: t('reviewSets.notLoaded') }));
  expect(uploadBinaryFile).not.toHaveBeenCalled();
});

test.each(['成功', '失敗', '切替'])('確認欄をすぐに開き、抽出済みの警告を更新する（%s）', async (stage) => {
  await act('cancel');
  patchDocuments(store, { extractedStudyIds: ['old'] });
  const read = jest.mocked(readRunStudyCoverage).mockClear();
  if (stage === '失敗') read.mockRejectedValueOnce(new Error('通信失敗'));
  else read.mockResolvedValueOnce({
    extracted: new Set(['s1']), interrupted: new Set(), latestCompletedRunByStudy: new Map(),
  });
  const opening = act({ open: 'd' });
  expect(state().respecifyDialog?.documentId).toBe('d');
  expect(state().extractedStudyIds).toEqual(['old']);
  if (stage === '切替') switchProject();
  await opening;
  expect(read).toHaveBeenCalledTimes(1);
  expect(state().extractedStudyIds).toEqual(stage === '成功' ? ['s1'] : stage === '失敗' ? ['old'] : []);
  expect(showToast).not.toHaveBeenCalled();
});

test.each(['役割', '試験名', '登録番号', '除外解除'])('%s の保存が終わるまで確定後の読み込みを待つ', async (field) => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const saving = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  let saved: Promise<void>;
  if (field === '役割') {
    jest.mocked(updateDocument).mockReturnValueOnce(saving);
    saved = saveDocumentRole(store, deps, 'd', 'article');
  } else if (field === '除外解除') {
    patchDocuments(store, { records: [doc, pending] });
    jest.mocked(updateDocuments).mockReturnValueOnce(saving);
    saved = restoreDocument(store, deps, 'existing');
  } else {
    jest.mocked(updateStudy).mockReturnValueOnce(saving);
    saved = field === '試験名' ? saveStudyLabel(store, deps, 's1', '変更') : saveRegistrationId(store, deps, 's1', '変更');
  }
  const done = confirm();
  await new Promise<void>((resume) => setTimeout(resume, 0));
  expect(state().respecifying).toBe(true);
  expect(getFileBinary).not.toHaveBeenCalled();
  if (field === '登録番号') reject(new Error('保存失敗'));
  else resolve();
  await Promise.all([saved, done]);
  expect(getFileBinary).toHaveBeenCalledTimes(1);
  expect(state().respecifyDialog).toBeUndefined();
});
