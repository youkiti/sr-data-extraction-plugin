// flow 図（mermaid）の描画プレビュー（issue #109。ui-states.md §3 `#/verify`
// 「flow 図（mermaid）プレビュー」/ requirements.md §4.2）。
// 初回利用時に本体とフロー図を同じ遅延チャンクから読む。
// strict は画像ノードの HTTPS URL を許す。論文や AI 出力に由来する文字列から
// 外部通信が起きないよう stricter を使い、明示的に呼び出したときだけ描画する。

import { t } from '../../lib/i18n';

/**
 * 描画プレビュー対象の予約 field_name（robFields.ts と同じ「予約名規約」方式）。
 * 現状は QUADAS-3 テンプレートの flow 図のみ（robTemplates.ts の QUADAS3_FLOW_DIAGRAM_ROW）
 */
export const MERMAID_PREVIEW_FIELD_NAMES: readonly string[] = ['quadas3_flow_diagram'];

/** 値を mermaid ソースとして扱う（= セルカードに描画プレビューを出す）項目か */
export function isMermaidPreviewField(fieldName: string): boolean {
  return MERMAID_PREVIEW_FIELD_NAMES.includes(fieldName);
}

type MermaidApi = (typeof import('@mermaid-js/mermaid-base'))['default'];

let mermaidLoad: Promise<MermaidApi> | null = null;

/** 読み込み・初期化・登録の Promise を共有し、失敗した場合は次回やり直す。 */
function loadMermaid(): Promise<MermaidApi> {
  if (mermaidLoad === null) {
    mermaidLoad = Promise.all([
      import(/* webpackChunkName: "mermaid" */ '@mermaid-js/mermaid-base'),
      import(/* webpackChunkName: "mermaid" */ '@mermaid-js/diagram-flowchart'),
    ]).then(async ([{ default: mermaid }, { flowchart }]) => {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'stricter', layout: 'dagre' });
      await mermaid.registerPlugins([flowchart]);
      return mermaid;
    });
    mermaidLoad.catch(() => {
      mermaidLoad = null;
    });
  }
  return mermaidLoad;
}

/** 構文チェックの結果（valid でないときだけ理由を持つ） */
export type MermaidParseResult = { valid: true } | { valid: false; error: string };

/** 描画の結果（ok でないときだけ理由を持つ） */
export type MermaidRenderResult = { ok: true } | { ok: false; error: string };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 未登録の図種と、図種を判別できない入力を区別し、開発者向けの登録案内を省く。 */
function mermaidErrorReason(error: unknown): string {
  const reason = reasonOf(error);
  if (error instanceof Error && 'code' in error && error.code === 'UNSUPPORTED_DIAGRAM') {
    return reason.startsWith('Diagram type "')
      ? t('verify.mermaidUnsupportedType')
      : reason.replace(/\r?\nTo use a plugin's diagram, register it with registerPlugins\.$/, '');
  }
  return reason;
}

/**
 * 構文チェック（`mermaid.parse`）。編集保存前チェック（警告表示のみ・保存はブロックしない。
 * ui-states.md §3）に使うため、構文エラー・ロード失敗のいずれでも throw せず結果で返す
 */
export async function parseMermaid(source: string): Promise<MermaidParseResult> {
  try {
    const mermaid = await loadMermaid();
    await mermaid.parse(source);
    return { valid: true };
  } catch (error) {
    return { valid: false, error: mermaidErrorReason(error) };
  }
}

// mermaid.render に渡す一意 id の連番（同一画面で複数回プレビューしても衝突させない）
let renderSeq = 0;

/**
 * mermaid ソースを SVG として container へ描画する。構文エラー・ロード失敗は throw せず
 * ok: false + 理由で返す（呼び出し側がエラーメッセージ表示へフォールバックする）
 */
export async function renderMermaid(
  source: string,
  container: HTMLElement,
): Promise<MermaidRenderResult> {
  // 数式ラベルは描画前に判定して未対応の理由を表示する。
  if (/\$\$.*?\$\$/.test(source)) {
    return { ok: false, error: t('verify.mermaidUnsupportedMath') };
  }
  try {
    const mermaid = await loadMermaid();
    renderSeq += 1;
    const { svg } = await mermaid.render(`sr-mermaid-preview-${renderSeq}`, source);
    container.innerHTML = svg;
    return { ok: true };
  } catch (error) {
    return { ok: false, error: mermaidErrorReason(error) };
  }
}
