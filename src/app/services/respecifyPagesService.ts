import type { DocumentRecord } from '../../domain/document';
import {
  appendDocuments, ensureDocumentExclusionColumns, readDocuments, updateDocuments,
} from '../../features/documents/documentRepository';
import { defaultStudyLabel, extractAndSaveText, sliceAndCheckPdf } from '../../features/documents/importDocuments';
import { pageFilename, pageRangeNote } from '../../features/documents/pageRange';
import {
  isRespecifyLeftover, originalPageRange, respecifyLeftoverNote, RESPECIFY_SOURCE, resolveRespecifiedPages,
} from '../../features/documents/respecifyPages';
import {
  appendStudies, ensureStudyReviewSetColumn, readStudies, resolveActiveStudies,
} from '../../features/documents/studyRepository';
import { readRunStudyCoverage } from '../../features/extraction/runRepository';
import { inheritReviewSet, isReviewSetsActive } from '../../features/review/reviewSets';
import { ensureChildFolder, getFileBinary, listFolderPdfs, uploadBinaryFile } from '../../lib/google/drive';
import { getCurrentUserEmail } from '../../lib/google/identity';
import { t } from '../../lib/i18n';
import { nowIso8601 } from '../../utils/iso8601';
import { generateUuid } from '../../utils/uuid';
import type { RespecifyPagesAction, Store } from '../store';
import { invalidateDashboard } from './dashboardService';
import { showToast } from '../ui/toast';
import {
  findDocument, isDocumentsBusy, loadDocuments, patchDocuments, toMessage, waitForDocumentSaves, type DocumentsServiceDeps,
} from './documentsService';
import { loadReviewSets, replaceReviewSetStudies, requireReviewSets } from './reviewSetService';
import { discardSchemaDependentCaches } from './schemaService';

const pageErrors = {
  format: 'documents.pageFormat',
  bounds: 'documents.pageBounds',
  none: 'documents.respecifyNone',
  all: 'documents.respecifyAll',
} as const;

const stale = Symbol('stale');

export async function respecifyPages(
  store: Store,
  deps: DocumentsServiceDeps,
  action: RespecifyPagesAction,
): Promise<void> {
  const { documents, currentProject: project } = store.getState();
  if (!project || documents.respecifying) return;
  if (typeof action === 'object' && 'open' in action) {
    if (isDocumentsBusy(documents)) return;
    const doc = findDocument(store, action.open);
    if (!doc || doc.excluded || doc.pageCount === null || doc.pageCount < 2) return;
    patchDocuments(store, {
      mergeDialog: null, mergeError: null, exclusionDialog: null,
      respecifyDialog: {
        documentId: doc.documentId, filename: doc.filename, total: doc.pageCount,
        mode: 'keep', input: '', error: null,
      },
    });
    try {
      const coverage = await readRunStudyCoverage(project.spreadsheetId, deps.google);
      if (store.getState().currentProject?.projectId === project.projectId) {
        patchDocuments(store, { extractedStudyIds: [...coverage.extracted] });
      }
    } catch {
      // 警告用の補助情報なので、取得できなくても前回値のまま操作を続ける。
    }
    return;
  }
  const dialog = documents.respecifyDialog;
  if (!dialog) return;
  if (action === 'cancel') {
    patchDocuments(store, { respecifyDialog: undefined });
    return;
  }
  if (action !== 'confirm') {
    patchDocuments(store, { respecifyDialog: { ...dialog, ...action.patch, error: null } });
    return;
  }
  if (isDocumentsBusy(documents)) return;
  const { documentId, total } = dialog;
  const kept = resolveRespecifiedPages(dialog.input, total, dialog.mode);
  const fail = (error: string): void =>
    patchDocuments(store, { respecifying: false, respecifyDialog: { ...dialog, error } });
  if (typeof kept === 'string') {
    fail(t(pageErrors[kept], { n: total }));
    return;
  }

  patchDocuments(store, { respecifying: true, respecifyDialog: { ...dialog, error: null } });
  const { spreadsheetId, driveFolderId, projectId } = project;
  const { google, newUuid = generateUuid, now = nowIso8601 } = deps;
  let reload = false;
  let writing = false;
  let switched = false;
  let label = '';
  // 書き込み開始後は元のシートへの更新を完了し、画面への反映だけを止める。
  function checkProject(): void {
    if (store.getState().currentProject?.projectId !== projectId) {
      switched = true;
      if (!writing) throw stale;
    }
  }
  function checked<T>(value: T): T {
    checkProject();
    return value;
  }
  const current = (): boolean => !switched && store.getState().currentProject?.projectId === projectId;
  const target = (doc: DocumentRecord): boolean => doc.documentId === documentId && !doc.excluded;
  try {
    checked(await waitForDocumentSaves(store));
    const source = findDocument(store, documentId);
    if (!source) throw stale;
    const data = checked(await getFileBinary(source.driveFileId, google));
    const { pdfData, rangeMd5 } = checked(await sliceAndCheckPdf(data, kept, deps, checkProject));
    const latest = checked(await readDocuments(spreadsheetId, google));
    const original = latest.find(target);
    if (!original) throw stale;
    reload = true;
    if (store.getState().reviewSets.error !== null) {
      checked(await loadReviewSets(store, deps, { force: true }));
    }
    checked(await requireReviewSets(store, deps));
    const { role, reviewSets } = store.getState();
    if (role.role !== null && reviewSets.sets === null) {
      throw new Error(reviewSets.error ?? t('reviewSets.notLoaded'));
    }
    const sets = reviewSets.sets ?? [];
    reload = false;
    // 担当セットを初めて読むと studies が空に戻る。この後で止まっても一覧が欠けないよう読み直す。
    if (store.getState().documents.studies === null) checked(await loadDocuments(store, deps, { force: true }));

    const folder = checked(await ensureChildFolder('documents', driveFolderId, google));
    const files = checked(await listFolderPdfs(folder.id, google));
    const ids = new Set(files.filter((file) => file.md5Checksum === rangeMd5).map((file) => file.id));
    const pages = originalPageRange(kept, original);
    const note = pageRangeNote(pages);
    const name = pageFilename(original.filename, pages, original.note);
    // 同じページでも切り出しごとに PDF の作成時刻や ID が変わる。
    const duplicate = latest.find((row) => !isRespecifyLeftover(row) && (
      ids.has(row.driveFileId) ||
      (row.documentId !== documentId && row.studyId === original.studyId &&
        row.sourceFileId === original.sourceFileId && row.note === note && row.filename === name)
    ));
    if (duplicate) {
      fail(t(duplicate.excluded ? 'documents.respecifyDuplicateExcluded' : 'documents.respecifyDuplicate',
        { filename: duplicate.filename }));
      return;
    }
    const leftoverNote = respecifyLeftoverNote(documentId);
    const leftover = latest.find((row) => isRespecifyLeftover(row) && row.exclusionNote === leftoverNote &&
      row.studyId === original.studyId && row.note === note && files.some((file) => file.id === row.driveFileId));
    let pdf: Pick<DocumentRecord, 'documentId' | 'driveFileId' | 'textRef' | 'textStatus' | 'pageCount' | 'charCount'>;
    if (leftover) {
      pdf = leftover;
    } else {
      const uploaded = checked(await uploadBinaryFile({ name, data: pdfData, parentId: folder.id }, google));
      const id = newUuid();
      const texts = checked(await ensureChildFolder('extracted_texts', driveFolderId, google));
      const { textRef, textStatus, pageCount, charCount } =
        checked(await extractAndSaveText(pdfData, id, texts.id, deps, checkProject));
      pdf = { documentId: id, driveFileId: uploaded.id, textRef, textStatus, pageCount, charCount };
    }

    reload = true;
    const createdBy = checked(await getCurrentUserEmail(deps.profile)) ?? '';
    const records = checked(await readDocuments(spreadsheetId, google));
    const studies = checked(await readStudies(spreadsheetId, google));
    const doc = records.find(target);
    if (!doc) throw stale;
    const study = studies.find((row) => row.studyId === doc.studyId);
    if (!study) throw stale;
    if (leftover && !records.some((row) => row.documentId === leftover.documentId && isRespecifyLeftover(row))) {
      throw stale;
    }
    const studyId = newUuid();
    const createdAt = now();
    const reviewSet = inheritReviewSet([study], undefined, sets);
    const range = originalPageRange(kept, doc);
    const replacement: DocumentRecord = {
      ...doc,
      documentId: pdf.documentId, driveFileId: pdf.driveFileId,
      textRef: pdf.textRef, textStatus: pdf.textStatus, pageCount: pdf.pageCount, charCount: pdf.charCount,
      filename: pageFilename(doc.filename, range, doc.note), note: pageRangeNote(range),
      importedAt: createdAt, importedBy: createdBy,
      studyId, excluded: false, exclusionReason: null, exclusionNote: null, excludedAt: null,
    };
    label = study.studyLabel === defaultStudyLabel(doc.filename)
      ? defaultStudyLabel(replacement.filename) : study.studyLabel;
    const newStudy = { ...study, studyId, studyLabel: label, createdAt, createdBy, reviewSet };
    const exclusion = { excluded: true, exclusionReason: 'other' as const, excludedAt: createdAt };
    const updated = records
      .filter((row) => row.studyId === study.studyId && row.documentId !== replacement.documentId)
      .map((row) => row.documentId === documentId
        ? { ...row, studyId, ...exclusion, exclusionNote: RESPECIFY_SOURCE }
        : { ...row, studyId });
    updated.push(replacement);

    writing = true;
    checked(await ensureDocumentExclusionColumns(spreadsheetId, google));
    if (reviewSet !== null) checked(await ensureStudyReviewSetColumn(spreadsheetId, google));
    checked(await appendStudies(spreadsheetId, [newStudy], google));
    if (!leftover) {
      checked(await appendDocuments(spreadsheetId, [{
        ...replacement, studyId: study.studyId, ...exclusion, exclusionNote: leftoverNote,
      }], google));
    }
    checked(await updateDocuments(spreadsheetId, updated, google));
    if (current()) {
      discardSchemaDependentCaches(store);
      invalidateDashboard(store);
    }
    if (isReviewSetsActive(resolveActiveStudies(studies, records), sets)) {
      checked(await replaceReviewSetStudies(store, deps, [study.studyId], studyId, reviewSet, createdBy, project));
    }
    if (!current()) return;
    const byId = new Map(updated.map((row) => [row.documentId, row]));
    const next = records.map((row) => byId.get(row.documentId) ?? row);
    if (!leftover) next.push(replacement);
    const state = store.getState();
    store.setState({
      documents: {
        ...state.documents, records: next, studies: [...studies, newStudy], loadError: null,
        respecifying: false, respecifyDialog: undefined,
        selectedStudyIds: state.documents.selectedStudyIds.filter((id) => id !== study.studyId),
        tiabImport: { ...state.documents.tiabImport, plan: null },
      },
      counts: { ...state.counts, documents: next.length },
    });
    showToast(t('documents.toastRespecified', { n: kept.count }));
  } catch (error) {
    if (!current()) return;
    if (reload || error === stale) {
      await loadDocuments(store, deps, { force: true });
      if (!current()) return;
    }
    const fresh = store.getState().documents;
    const reason = toMessage(error);
    let message: string;
    if (error === stale) {
      message = t('documents.respecifyStale');
      patchDocuments(store, { respecifying: false, respecifyDialog: undefined });
    } else if (!writing) {
      message = t('documents.respecifyFailed', { reason });
      fail(message);
    } else {
      patchDocuments(store, { tiabImport: { ...fresh.tiabImport, plan: null } });
      if (fresh.loadError !== null) {
        message = t('documents.respecifyReloadFailed', { reason });
        fail(message);
      } else if (findDocument(store, documentId)?.excluded) {
        invalidateDashboard(store);
        message = t('documents.respecifyCheckNeeded', { label, reason });
        patchDocuments(store, { respecifying: false, respecifyDialog: undefined });
      } else {
        message = t('documents.respecifyWriteFailed', { reason });
        fail(message);
      }
    }
    showToast(message);
  }
}
