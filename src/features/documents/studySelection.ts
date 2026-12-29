// 抽出（S6 パイロット / S7 一括）の対象選択モデル（v0.10 study / document）。
// study（試験）を選択単位、document（PDF）をその配下として、サービス層（既定選択・対象解決）と
// ビュー層（選択リスト表示）で共有する。並びは Studies の作成順、study 内は role 固定順 → 取り込み順。
import { DOCUMENT_ROLE_ORDER, type DocumentRecord } from '../../domain/document';
import type { StudyRecord } from '../../domain/study';
import { isRespecifyLeftover, isRespecifySource } from './respecifyPages';
import { resolveActiveStudies } from './studyRepository';

/** 選択リスト 1 行 = 1 study（配下文書つき） */
export interface StudySelectionItem {
  study: StudyRecord;
  /** 配下文書（role 固定順 → 取り込み順）。0 件はありえない（アクティブ study の定義） */
  documents: DocumentRecord[];
  /** text_only で抽出可能な文書（テキスト層あり）を 1 件以上含むか。false は選択不可 */
  hasTextLayer: boolean;
}

/** study 内の文書を role 固定順（DOCUMENT_ROLE_ORDER）→ 取り込み順（入力配列順）で並べる */
function orderDocuments(docs: readonly { doc: DocumentRecord; order: number }[]): DocumentRecord[] {
  const roleRank = new Map(DOCUMENT_ROLE_ORDER.map((role, index) => [role, index]));
  return [...docs]
    .sort((a, b) => {
      const rankA = roleRank.get(a.doc.documentRole) ?? DOCUMENT_ROLE_ORDER.length;
      const rankB = roleRank.get(b.doc.documentRole) ?? DOCUMENT_ROLE_ORDER.length;
      return rankA !== rankB ? rankA - rankB : a.order - b.order;
    })
    .map((entry) => entry.doc);
}

/**
 * アクティブ study（Documents から参照されている study）の選択モデルを作成順で返す。
 * 参照 0 の study 行は除外する（§3.2）
 */
export function buildStudySelection(
  studies: readonly StudyRecord[],
  records: readonly DocumentRecord[],
): StudySelectionItem[] {
  const byStudy = new Map<string, { doc: DocumentRecord; order: number }[]>();
  const visible = records.filter((doc) => !isRespecifySource(doc) && !isRespecifyLeftover(doc));
  visible.forEach((doc, order) => {
    const group = byStudy.get(doc.studyId);
    if (group === undefined) {
      byStudy.set(doc.studyId, [{ doc, order }]);
    } else {
      group.push({ doc, order });
    }
  });
  return resolveActiveStudies(studies, visible).map((study) => {
    // アクティブ study は必ず 1 件以上の文書から参照されている（resolveActiveStudies の定義）
    const entries = byStudy.get(study.studyId) as { doc: DocumentRecord; order: number }[];
    const documents = orderDocuments(entries);
    return {
      study,
      documents,
      hasTextLayer: documents.some((doc) => doc.textStatus !== 'no_text_layer'),
    };
  });
}

/** 選択された study_id の配下文書をまとめて返す（対象の抽出 targets 用。作成順 → study 内 role 順） */
export function documentsForStudies(
  selection: readonly StudySelectionItem[],
  studyIds: readonly string[],
): DocumentRecord[] {
  const wanted = new Set(studyIds);
  return selection
    .filter((item) => wanted.has(item.study.studyId))
    .flatMap((item) => item.documents);
}

/**
 * 除外文書（excluded=true）を除いた抽出候補の study 選択モデルを返す（issue #181）。
 * 全文書が除外された study は候補から外れ、一部除外の study は残り文書で候補になる。
 * buildStudySelection はページ指定の差し替え元と途中の行以外の除外文書も返す。
 */
export function buildExtractionCandidates(
  studies: readonly StudyRecord[],
  records: readonly DocumentRecord[],
): StudySelectionItem[] {
  return buildStudySelection(
    studies,
    records.filter((doc) => !doc.excluded),
  );
}

/**
 * 選択 study_id 群を現在の抽出候補（buildExtractionCandidates の結果）との積集合に絞る。
 * S6/S7 表示後に S3 で study/document を除外すると selectedStudyIds に除外済み ID が
 * 残ったままになるため、検証・件数表示・進捗トラッカー・実行対象のすべてでこの関数を通した
 * 値を使う（issue #181 PR レビュー対応）。selectedStudyIds の並び順を維持する。
 */
export function effectiveStudyIds(
  candidates: readonly StudySelectionItem[],
  selectedStudyIds: readonly string[],
): string[] {
  const candidateIds = new Set(candidates.map((item) => item.study.studyId));
  return selectedStudyIds.filter((studyId) => candidateIds.has(studyId));
}

/**
 * 全選択トグル（issue #180）の対象となる「未抽出」study_id を選択リストの並び順で返す。
 * 抽出済み（extractedStudyIds に含まれる）study は対象外。
 */
export function selectableUnextractedStudyIds(
  selection: readonly StudySelectionItem[],
  extractedStudyIds: readonly string[],
): string[] {
  const extracted = new Set(extractedStudyIds);
  return selection
    .map((item) => item.study.studyId)
    .filter((studyId) => !extracted.has(studyId));
}

/** 未抽出 study がすべて選択済みか（トグルのラベル切替に使う。未抽出 0 件なら true） */
export function areAllUnextractedStudiesSelected(
  unextractedStudyIds: readonly string[],
  selectedStudyIds: readonly string[],
): boolean {
  const selected = new Set(selectedStudyIds);
  return unextractedStudyIds.every((studyId) => selected.has(studyId));
}
