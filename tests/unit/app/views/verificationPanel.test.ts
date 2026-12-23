import * as verificationFormModule from '../../../../src/app/views/verificationForm';
import * as pdfViewerModule from '../../../../src/app/ui/pdfViewer';
import { aiCellQuotes, buildQuoteSetRows } from '../../../../src/features/verification/cellQuotes';
import { makeCitation, makeAskPage } from '../askPaperFixtures';
import {
  createVerificationPanel,
  showVerificationCitation,
  disposeVerificationPanelCache,
  firstCellKeyOfUnit,
  locateCellInUnit,
  renderCachedVerificationPanel,
  stepUnitPosition,
  type RelocateQuoteOutcome,
  type VerificationPanelOptions,
} from '../../../../src/app/views/verificationPanel';
import type { Decision } from '../../../../src/domain/decision';
import type { DocumentRecord } from '../../../../src/domain/document';
import type { Evidence } from '../../../../src/domain/evidence';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { StudyRecord } from '../../../../src/domain/study';
import type { TextLayerPage } from '../../../../src/domain/textLayer';
import { cellKeyOf, emptyCellState } from '../../../../src/features/verification/cellState';
import { setUiLanguage } from '../../../../src/lib/i18n';
import type { VerificationCell } from '../../../../src/features/verification/cells';
import type { FocusUnit } from '../../../../src/features/verification/focusUnits';
import * as highlightsModule from '../../../../src/features/verification/highlights';
import { quoteKeyOf } from '../../../../src/features/verification/evidenceBundles';
import type { SchemaOutcome } from '../../../../src/domain/schemaOutcome';

describe('計算セルの確認と入力引用', () => {
  function calculatedRows(kind = 'match'): Evidence[] {
    const derivation = { derivationId: 'calc', formula: kind === 'error' ? 'v1/0+v2' : 'v1+v2',
      inputs: [{ id: 'v1', label: 'A', value: '10' }, { id: 'v2', label: 'B', value: '2' }] };
    return derivation.inputs.map((_, index) => makeEvidence({
      evidenceId: `derived-${index}`, value: kind === 'mismatch' ? '13' : '12',
      derivation, quoteSeq: index + 1, derivationBroken: kind === 'broken',
      anchorStatus: index === 1 && kind === 'failed' ? 'failed' : kind === 'image' ? null : 'exact',
      quote: kind === 'image' ? 'scan quote' : '12 participants in total',
    }));
  }

  test.each(['list', 'focus'] as const)('%s: すべての計算警告で二度目の承認と監査マーカーが必要', async (layoutMode) => {
    for (const kind of ['mismatch', 'error', 'failed', 'broken', 'incomplete', 'image', 'match']) {
      const rows = calculatedRows(kind);
      const { panel, onDecision } = await createPanel({
        fields: [makeField()], evidence: kind === 'incomplete' ? rows.slice(0, 1) : rows,
      }, { layoutMode, onQuoteSetSave: jest.fn() });
      const accept = () => panel.root.querySelector<HTMLButtonElement>('.verify__action--accept')!.click();
      expect(panel.root.querySelector('.verify__badge--calculated')?.textContent).toBe('計算値');
      expect(panel.root.querySelector('.verify__quote-remove, .verify__quote-reset, .verify__quote-theme-input')).toBeNull();
      accept();
      if (kind !== 'match') {
        expect(onDecision).not.toHaveBeenCalled();
        expect(panel.root.querySelector('.verify__unanchored-warning')?.textContent)
          .toContain(kind === 'image' ? '照合できていません' : '計算値に警告');
        accept();
      }
      expect(onDecision).toHaveBeenCalledTimes(1);
      expect(onDecision.mock.calls[0]![0].note).toBe(kind === 'match' ? null
        : kind === 'image' ? '[unanchored-accept]' : '[derivation-warning-accept]');
      panel.dispose();
    }
  });

  test('人が引用を空にしていても AI の計算入力の警告と監査証跡を使う', async () => {
    const rows = calculatedRows('failed');
    const { panel, onDecision } = await createPanel({ fields: [makeField()], evidence: rows,
      quoteSetRows: [{ ...editedQuotes(rows)[0]!, kind: 'empty' }] }, { onQuoteSetSave: jest.fn() });
    panel.root.querySelector<HTMLButtonElement>('.verify__action--accept')!.click();
    expect(onDecision).not.toHaveBeenCalled();
    expect(panel.root.querySelectorAll('.verify__quotes-item')).toHaveLength(2);
    panel.root.querySelector<HTMLButtonElement>('.verify__action--accept')!.click();
    expect(onDecision.mock.calls[0]![0]).toMatchObject({ note: '[derivation-warning-accept]',
      seenEvidenceIds: rows.map((row) => row.evidenceId) });
    panel.dispose();
  });

  test('計算セルを PDF 選択文字列の追加先にしない', async () => {
    const { panel } = await createPanel({ fields: [makeField()], evidence: calculatedRows() }, { onQuoteSetSave: jest.fn() });
    const layer = panel.root.querySelector('.pdf-viewer__text-layer')!;
    const span = document.createElement('span');
    span.textContent = '12 participants in total';
    layer.replaceChildren(span);
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(panel.root.querySelector('.verify__quote-add')).toBeNull();
    panel.dispose();
  });

  test('画像入力は矩形を追加せず引用のページへ移動する', async () => {
    const rows = calculatedRows('image').map((row) => ({ ...row, page: 2 }));
    const { panel } = await createPanel({ fields: [makeField()], evidence: [...rows,
      makeEvidence({ fieldId: 'unlisted', derivation: rows[0]!.derivation, quoteSeq: 1, anchorStatus: null, page: 2 }),
    ],
      document: makeDocumentRecord({ textStatus: 'no_text_layer' }), textPages: [] });
    panel.root.querySelector<HTMLButtonElement>('.verify__quote-jump')!.click();
    expect(panel.root.querySelector('.pdf-viewer__page-indicator')?.textContent).toContain('2 / 2');
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(0);
    panel.dispose();
  });

  test('計算値を承認して別タブへ移ってもフォーカス表示を維持する', async () => {
    const { panel } = await createPanel({
      fields: [makeField(), makeField({ fieldId: 'f-arm-n', entityLevel: 'arm' })],
      evidence: [...calculatedRows(), makeEvidence({ fieldId: 'f-arm-n', entityKey: 'arm:1' })],
    }, { layoutMode: 'focus' });
    panel.root.querySelector<HTMLButtonElement>('.verify__action--accept')!.click();
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[1]!.click();
    expect(panel.root.querySelector('#verify-focus-detail')).not.toBeNull();
    panel.dispose();
  });

  test('独立入力モードには計算表示と AI 入力を出さない', async () => {
    const { panel } = await createPanel({ annotatorType: 'human_independent', fields: [makeField()], evidence: calculatedRows('failed') });
    expect(panel.root.querySelector('.verify__badge--calculated, .verify__derivation, .verify__quotes')).toBeNull();
    panel.dispose();
  });

  test('独立入力の人の引用は、裏の AI 計算記録に影響されず表示・削除できる', async () => {
    const rows = calculatedRows('failed');
    const onQuoteSetSave = jest.fn().mockResolvedValue(undefined);
    const humanQuotes = aiCellQuotes({ evidence: rows[0]!, quotes: rows }).map((quote) => ({
      ...quote, source: 'human' as const, evidenceId: null, quote: 'human quote',
    }));
    const { panel } = await createPanel({ annotatorType: 'human_independent', fields: [makeField()], evidence: rows,
      quoteSetRows: editedQuotes(rows, { annotatorType: 'human_independent', quotes: humanQuotes }),
    }, { onQuoteSetSave });
    expect(panel.root.querySelector('.verify__badge--calculated, .verify__derivation')).toBeNull();
    expect(panel.root.querySelector('.verify__quote-text')?.textContent).toBe('human quote');
    panel.root.querySelector<HTMLButtonElement>('.verify__quote-remove')!.click();
    await flush();
    expect(onQuoteSetSave).toHaveBeenCalledTimes(1);
    panel.dispose();
  });

  test('現在タブにないセルの引用リセットも例外なく保存する', async () => {
    const spy = jest.spyOn(verificationFormModule, 'renderVerificationForm');
    const onQuoteSetSave = jest.fn().mockResolvedValue(undefined);
    const { panel } = await createPanel({ fields: [makeField()], evidence: calculatedRows() }, { onQuoteSetSave });
    const handlers = spy.mock.calls.at(-1)![1];
    expect(() => handlers.onQuoteReset!(JSON.stringify(['f_missing', '-']))).not.toThrow();
    await flush();
    expect(onQuoteSetSave).toHaveBeenCalledTimes(1);
    expect(onQuoteSetSave).toHaveBeenCalledWith([expect.objectContaining({ fieldId: 'f_missing', entityKey: '-' })]);
    panel.dispose();
    spy.mockRestore();
  });

  test('計算セルへの古い引用編集ハンドラも保存を行わない', async () => {
    const spy = jest.spyOn(verificationFormModule, 'renderVerificationForm');
    const onQuoteSetSave = jest.fn();
    const { panel } = await createPanel({ fields: [makeField()], evidence: calculatedRows() }, { onQuoteSetSave });
    const handlers = spy.mock.calls.at(-1)![1];
    handlers.onQuoteReset!(KEY_TOTAL);
    await flush();
    expect(onQuoteSetSave).not.toHaveBeenCalled();
    panel.dispose();
    spy.mockRestore();
  });
});

test('別名の根拠から検証した判定も一覧の entity_key で書く', async () => {
  const { panel, onDecision } = await createPanel({
    fields: [makeField({ entityLevel: 'outcome_result' })],
    outcomeList: { schemaVersion: 1, outcomes: [], currentIds: new Set(['pain', 'old']), everIds: new Set(['pain', 'old']), aliasToId: new Map([['old', 'pain']]) },
    evidence: [makeEvidence({ entityKey: 'outcome:old|arm:1' })],
  });
  panel.root.querySelector<HTMLButtonElement>('.verify__action--accept')!.click();
  expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ entityKey: 'outcome:pain|arm:1' }));
  panel.dispose();
});

test('論文単位のパイロットに既存のキーがあれば宣言フォームを移行への導線に替える', async () => {
  const { panel } = await createPanel({ fields: [makeField({ entityLevel: 'outcome_result' })], evidence: [makeEvidence({ entityKey: 'outcome:old|arm:1' })] }, { pilot: true });
  expect(panel.root.querySelector('#verify-outcome-add')).toBeNull();
  expect(panel.root.querySelector('a[href="#/schema?outcomes"]')).not.toBeNull();
  panel.dispose();
});

test.each(['human_with_ai', 'human_independent'] as const)('一覧外キーを表示と進捗から除き、一覧の空セルを数える: %s', async (annotatorType) => {
  const progress = jest.fn();
  const { panel } = await createPanel({
    annotatorType,
    canEditSchema: true,
    fields: [makeField({ entityLevel: 'outcome_result', fieldName: 'outcome_name' })],
    outcomeList: {
      schemaVersion: 2,
      outcomes: [{ outcomeId: 'pain', outcomeLabel: '痛み' } as SchemaOutcome],
      currentIds: new Set(['pain']),
      aliasToId: new Map(), everIds: new Set(['pain', 'removed']),
    },
    evidence: [makeEvidence({ entityKey: 'outcome:removed|arm:1' }), makeEvidence({ entityKey: 'outcome:new_id|arm:1', value: '候補名' })],
    decisions: [makeDecision({ entityKey: 'outcome:removed|arm:1' })],
  }, { onProgressChange: progress });
  expect(panel.root.querySelector('#verify-outcome-add')).toBeNull();
  expect(panel.root.querySelector('#verify-outcome-schema-link')?.getAttribute('href')).toBe('#/schema?outcomes');
  expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ total: 1, decided: 0 }));
  const cells = panel.root.querySelectorAll('[data-cell-key]');
  expect([...cells].some((cell) => cell.getAttribute('data-cell-key')?.includes('removed'))).toBe(false);
  expect(panel.root.querySelector('#verify-outcome-candidates') !== null).toBe(annotatorType !== 'human_independent');
  panel.root.querySelector<HTMLButtonElement>('#verify-outcome-candidates button')?.click();
  await flush();
  panel.dispose();
});

test.each([true, false])('一覧モードは追加の権限が無ければフォームを隠し、本番の共同研究者には相談を案内する: pilot=%s', async (pilot) => {
  const { panel } = await createPanel({
    fields: [makeField({ entityLevel: 'outcome_result' })],
    outcomeList: { schemaVersion: 2, outcomes: [{ outcomeId: 'pain', outcomeLabel: '痛み' } as SchemaOutcome], currentIds: new Set(['pain']), aliasToId: new Map(), everIds: new Set(['pain']) },
    evidence: [],
  }, { pilot });
  expect(panel.root.querySelector('#verify-outcome-add')).toBeNull();
  expect(panel.root.querySelector('#verify-outcome-candidates')).toBeNull();
  expect(panel.root.querySelector('#verify-outcome-schema-hint') !== null).toBe(!pilot);
  panel.dispose();
});

test.each([true, false])('一覧外の候補の引用から PDF のハイライトへ移動する: pilot=%s', async (pilot) => {
  const candidate = makeEvidence({ entityKey: 'outcome:candidate|arm:1' });
  const { panel } = await createPanel({
    canEditSchema: true,
    fields: [makeField({ entityLevel: 'outcome_result' })],
    outcomeList: { schemaVersion: 1, outcomes: [{ outcomeId: 'pain', outcomeLabel: '痛み' } as SchemaOutcome], currentIds: new Set(['pain']), aliasToId: new Map(), everIds: new Set(['pain']) },
    evidence: [candidate],
  }, { pilot });
  panel.root.querySelector<HTMLButtonElement>('#verify-outcome-candidates button')!.click();
  const active = panel.root.querySelector('.pdf-viewer__hl--active');
  expect(active).not.toBeNull();
  expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(1);
  panel.dispose();
});

test.each([true, false])('パイロットの一覧は追加フォームと候補ボタンを出す: name=%s', async (named) => {
  const onOutcomeAdd = jest.fn().mockResolvedValue(undefined);
  const { panel } = await createPanel({
    canEditSchema: true,
    fields: [makeField({ entityLevel: 'outcome_result', fieldName: named ? 'outcome_name' : 'value' })],
    outcomeList: { schemaVersion: 1, outcomes: [{ outcomeId: 'pain', outcomeLabel: '痛み' } as SchemaOutcome], currentIds: new Set(['pain']), aliasToId: new Map(), everIds: new Set(['pain']) },
    evidence: [makeEvidence({ entityKey: 'outcome:candidate|arm:1', value: '候補名' })],
  }, { pilot: true, onOutcomeAdd });
  expect(panel.root.querySelector('#verify-outcome-add')).not.toBeNull();
  panel.root.querySelector<HTMLButtonElement>('.verify__outcome-candidate-add')!.click();
  expect(onOutcomeAdd).toHaveBeenCalledWith(expect.objectContaining({ outcomeId: 'candidate', outcomeLabel: named ? '候補名' : 'candidate', addedVia: 'pilot_candidate' }));
  await flush();
  panel.dispose();
});

test('テキスト表示で別文書の引用へジャンプすると文書タブとスニペットが切り替わる', async () => {
  const documents = [makeDocFixture(), makeDocFixture({
    document: makeDocumentRecord({ documentId: 'doc-2', filename: 'other.pdf' }),
    textPages: [buildPage(1, 'other quote')],
  })];
  const loadPdfView = jest.fn(makeLoadPdfView(documents));
  const { panel } = await createPanel({
    fields: [makeField({ dataType: 'text', maxQuotes: 2 })],
    evidence: [
      makeEvidence({ quoteSeq: 1, quote: 'mortality' }),
      makeEvidence({ quoteSeq: 2, quote: 'other quote', documentId: 'doc-2' }),
    ],
    documents,
    loadPdfView,
  });
  panel.root.querySelectorAll<HTMLButtonElement>('.verify__view-toggle-btn')[1]!.click();
  panel.root.querySelectorAll<HTMLButtonElement>('.verify__quote-jump')[1]!.click();
  await flush();
  expect(panel.root.querySelectorAll('.verify__doc-tab')[1]?.getAttribute('aria-selected')).toBe('true');
  expect(panel.root.querySelector('.text-viewer__mark')?.textContent).toBe('other quote');
  expect(loadPdfView.mock.calls).toEqual([['doc-1'], ['doc-2']]);
  panel.dispose();
});

test.each([2, null])('PDF 表示で同じ文書の別引用・断片へジャンプした後のテキスト表示もその引用になる: %j', async (maxQuotes) => {
  const loadPdfView = jest.fn(makeLoadPdfView([makeDocFixture()]));
  const { panel } = await createPanel({
    fields: [makeField({ dataType: 'text', maxQuotes })],
    evidence: [
      makeEvidence({ quoteSeq: 1, quote: 'mortality' }),
      makeEvidence({ quoteSeq: 2, quote: 'in total' }),
    ],
    loadPdfView,
  });
  panel.root.querySelectorAll<HTMLButtonElement>('.verify__quote-jump')[1]!.click();
  panel.root.querySelectorAll<HTMLButtonElement>('.verify__view-toggle-btn')[1]!.click();
  expect(panel.root.querySelector('.text-viewer__mark')?.textContent).toBe('in total');
  expect(loadPdfView.mock.calls).toEqual([['doc-1']]);
  panel.dispose();
});

test('引用ごとのハイライト ID・色・クリックと文書間ジャンプ、抽出テキストを同期する', async () => {
  const first = makeEvidence({ quoteSeq: 1, quoteTheme: '一', quote: 'mortality' });
  const second = makeEvidence({ quoteSeq: 2, quoteTheme: '二', quote: 'in total', confidence: 'low' });
  const third = makeEvidence({ quoteSeq: 3, quote: 'other quote', documentId: 'doc-2' });
  const failed = makeEvidence({ quoteSeq: 4, quote: 'missing quote', documentId: 'doc-2', anchorStatus: 'failed' });
  const { panel } = await createPanel({
    fields: [makeField({ maxQuotes: 4 })],
    evidence: [makeEvidence({ runId: 'old', quote: 'intro' }), first, second, third, failed],
    documents: [makeDocFixture(), makeDocFixture({
      document: makeDocumentRecord({ documentId: 'doc-2', filename: 'other.pdf' }),
      textPages: [buildPage(1, 'other quote')],
    })],
  });
  const matches = highlightsModule.buildStudyTextMatches(makeData().documents, [first, second]);
  expect(matches.map((match) => match.quoteKey)).toEqual([quoteKeyOf(first), quoteKeyOf(second)]);
  expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(2);
  expect(panel.root.querySelectorAll('.pdf-viewer__hl--low')).toHaveLength(1);
  panel.root.querySelector<HTMLButtonElement>('.verify__quote-search')!.click();
  await flush();
  expect(panel.root.querySelector<HTMLInputElement>('.pdf-viewer__search-input')?.value).toBe('missing quote');
  const jumps = () => panel.root.querySelectorAll<HTMLButtonElement>('.verify__quote-jump');
  jumps()[1]!.click();
  await flush();
  expect(panel.root.querySelector('.pdf-viewer__hl--low')?.classList.contains('pdf-viewer__hl--active')).toBe(true);
  panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__hl--low')!.click();
  expect(panel.root.querySelector<HTMLElement>('.verify__cell--focused')?.dataset['cellKey']).toBe(cellKeyOf(first.fieldId, first.entityKey));
  jumps()[2]!.click();
  await flush();
  expect(panel.root.querySelectorAll('.verify__doc-tab')[1]?.classList.contains('verify__doc-tab--active')).toBe(true);
  expect(panel.root.querySelectorAll('.pdf-viewer__hl--active')).toHaveLength(1);
  panel.root.querySelectorAll<HTMLButtonElement>('.verify__view-toggle-btn')[1]!.click();
  expect(panel.root.querySelector('.text-viewer__mark')?.textContent).toBe('other quote');
  jumps()[1]!.click();
  expect(panel.root.querySelector('.text-viewer__mark')?.textContent).toBe('in total');
  panel.root.querySelector<HTMLButtonElement>('.verify__quote-search')!.click();
  expect(panel.root.querySelector('.text-viewer__quote-full')?.textContent).toBe('missing quote');
  panel.dispose();
});
import type {
  LoadedPdfView,
  VerificationData,
  VerificationDocumentView,
} from '../../../../src/features/verification/types';
import type {
  PdfViewerDocument,
  RenderablePdfPage,
} from '../../../../src/lib/pdf/renderPage';

// flow 図（mermaid）の保存前構文チェック（issue #109 PR5）用: mermaid 本体とフロー図プラグインは
// ESM 専用配布で jest から実体をロードできないため API 面だけを差し替える
// （ラッパー features/verification/mermaidPreview.ts の実コードパスは通す）
const mockMermaidInitialize = jest.fn();
const mockMermaidParse = jest.fn();
const mockMermaidRender = jest.fn();

jest.mock('@mermaid-js/diagram-flowchart', () => ({
  __esModule: true,
  flowchart: {},
}));

jest.mock('@mermaid-js/mermaid-base', () => ({
  __esModule: true,
  default: {
    initialize: mockMermaidInitialize,
    registerPlugins: jest.fn(),
    parse: mockMermaidParse,
    render: mockMermaidRender,
  },
}));

function buildPage(page: number, text: string): TextLayerPage {
  return {
    page,
    text,
    width: 612,
    height: 792,
    rotation: 0,
    items: [
      {
        charStart: 0,
        str: text,
        transform: [1, 0, 0, 1, 0, 700],
        width: text.length * 10,
        height: 10,
        hasEOL: false,
      },
    ],
  };
}

/** テキスト層のないページ（scan 文書。text/items は空だが幾何情報は持つ。§7.4 PR4 の bbox テスト用） */
function buildBlankPage(page: number): TextLayerPage {
  return { page, text: '', width: 612, height: 792, rotation: 0, items: [] };
}

function makeDocumentRecord(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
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
    studyId: 'study-1',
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
    studyId: 'study-1',
    documentId: 'doc-1',
    fieldId: 'f-total',
    entityKey: '-',
    value: '12',
    notReported: false,
    quote: 'mortality was 12 percent',
    page: 1,
    confidence: 'high',
    anchorStatus: 'exact',
    bboxPage: null,
    bbox: null,
    relocatedFrom: null,
    ...overrides,
  };
}

function makePdf(): PdfViewerDocument {
  const page: RenderablePdfPage = {
    getViewport: ({ scale }) => ({ width: 612 * scale, height: 792 * scale }),
    render: () => ({ promise: Promise.resolve() }),
  };
  return { numPages: 2, getPage: jest.fn().mockResolvedValue(page) };
}

const PAGES = [
  buildPage(1, 'intro mortality was 12 percent in total'),
  buildPage(2, 'again mortality was 12 percent and n=50 here'),
];

const FIELDS = [
  makeField(),
  makeField({ fieldId: 'f-country', fieldIndex: 2, fieldName: 'country', fieldLabel: '国' }),
  makeField({ fieldId: 'f-blank', fieldIndex: 3, fieldName: 'design', fieldLabel: 'デザイン' }),
  makeField({
    fieldId: 'f-arm-n',
    fieldIndex: 4,
    fieldName: 'arm_n',
    fieldLabel: '群の N',
    entityLevel: 'arm',
  }),
];

const EVIDENCE = [
  // 2 ページに出現する quote（複数一致の切替対象）
  makeEvidence(),
  // アンカー失敗（フォールバック UI）+ low confidence
  makeEvidence({
    quoteTheme: null,
    quoteSeq: null,
    section: null,
    evidenceId: 'ev-2',
    fieldId: 'f-country',
    value: 'Japan',
    quote: 'nowhere to be found',
    anchorStatus: 'failed',
    confidence: 'low',
  }),
  // arm レベル・page 2・low confidence
  makeEvidence({
    evidenceId: 'ev-3',
    fieldId: 'f-arm-n',
    entityKey: 'arm:1',
    value: '50',
    quote: 'n=50 here',
    page: 2,
    confidence: 'low',
  }),
];

const ME = 'me@example.com';

function makeDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    decidedAt: 't0',
    decidedBy: ME,
    studyId: 'study-1',
    fieldId: 'f-country',
    entityKey: '-',
    annotator: ME,
    annotatorType: 'human_with_ai',
    schemaVersion: 1,
    action: 'accept',
    value: 'Japan',
    note: null,
    ...overrides,
  };
}

/**
 * verificationPanel のテスト用文書フィクスチャ（issue #28 案3: PDF は遅延読込のため、
 * VerificationDocumentView 自体はテキストのみ〔extractedPages〕しか持たない。
 * PDF ビューア素材〔pdf / pdfError / textPages〕はここで別に保持し、
 * data.loadPdfView 経由でのみ取得できるようにする ── 本番の非同期読込を模す）。
 * textPages のテキストが extractedPages の正典（本番同様、同一抽出結果由来）
 */
interface DocFixture {
  document: DocumentRecord;
  textPages: readonly TextLayerPage[];
  /** PDF ロード結果。null は読み込み失敗（pdfError 必須） */
  pdf: PdfViewerDocument | null;
  pdfError: string | null;
}

function makeDocFixture(overrides: Partial<DocFixture> = {}): DocFixture {
  return {
    document: makeDocumentRecord(),
    textPages: PAGES,
    pdf: makePdf(),
    pdfError: null,
    ...overrides,
  };
}

function toDocumentView(fixture: DocFixture): VerificationDocumentView {
  return {
    document: fixture.document,
    extractedPages: fixture.textPages.map((page) => ({ page: page.page, text: page.text })),
    extractedTextError: null,
  };
}

/** fixtures から loadPdfView（= retryPdfView の既定）を作る。未知の documentId はエラーを返す */
function makeLoadPdfView(
  fixtures: readonly DocFixture[],
): (documentId: string) => Promise<LoadedPdfView> {
  const byId = new Map(fixtures.map((fixture) => [fixture.document.documentId, fixture]));
  return async (documentId: string): Promise<LoadedPdfView> => {
    const fixture = byId.get(documentId);
    if (fixture === undefined) {
      return { pdf: null, pdfError: `document_id "${documentId}" が見つかりません`, textPages: [] };
    }
    return {
      pdf: fixture.pdf,
      pdfError: fixture.pdfError,
      textPages: fixture.pdf === null ? [] : fixture.textPages,
    };
  };
}

/**
 * verificationPanel のテスト用データ生成。単一文書を既定とし、単一文書の便宜プロパティ
 * （document / pdf / pdfError / textPages）を渡すと 1 文書ぶんの documents 配列へ畳み込む。
 * 複数文書は documents（DocFixture[]）を直接渡す
 */
interface PanelDataOverrides
  extends Partial<Omit<VerificationData, 'study' | 'documents' | 'loadPdfView' | 'retryPdfView'>> {
  study?: StudyRecord;
  documents?: readonly DocFixture[];
  document?: DocumentRecord;
  pdf?: PdfViewerDocument | null;
  pdfError?: string | null;
  textPages?: readonly TextLayerPage[];
  loadPdfView?: (documentId: string) => Promise<LoadedPdfView>;
  retryPdfView?: (documentId: string) => Promise<LoadedPdfView>;
}

function makeData(overrides: PanelDataOverrides = {}): VerificationData {
  const { study, documents, document, pdf, pdfError, textPages, loadPdfView, retryPdfView, ...rest } =
    overrides;
  const fixtures: readonly DocFixture[] =
    documents ??
    [
      makeDocFixture({
        document: document ?? makeDocumentRecord(),
        pdf: pdf === undefined ? makePdf() : pdf,
        pdfError: pdfError ?? null,
        textPages: textPages ?? PAGES,
      }),
    ];
  const defaultLoader = makeLoadPdfView(fixtures);
  return {
    quoteSetRows: [],
    study: study ?? makeStudy(),
    documents: fixtures.map(toDocumentView),
    loadPdfView: loadPdfView ?? defaultLoader,
    retryPdfView: retryPdfView ?? defaultLoader,
    fields: FIELDS,
    evidence: EVIDENCE,
    decisions: [],
    annotator: ME,
    // 既定はレビューモード（human_with_ai）。独立入力モードの挙動は専用 describe で
    // annotatorType: 'human_independent' を明示して検証する
    annotatorType: 'human_with_ai',
    schemaVersion: 1,
    // 既定は確定済み（群構成ゲートの挙動は専用 describe で null にして検証する）
    armStructure: { version: 1, arms: [{ armKey: 'arm:1', armName: '介入群' }] },
    ...rest,
  };
}

// renderPdfPageToCanvas と同じ戻り値の形（{ promise, cancel }）を返す fake（issue #28 案3）
const renderPage = () => ({ promise: Promise.resolve({ width: 612, height: 792 }), cancel: jest.fn() });

/** PDF ロード（loadPdfView）の非同期解決を待つ（マイクロタスクを数回流す） */
async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

/**
 * 既定はリストモード（issue #38 前の既存カバレッジをそのまま維持するため）。
 * フォーカスモードの挙動は options.layoutMode: 'focus' を明示したテストで別途検証する
 */
async function createPanel(overrides: PanelDataOverrides = {}, options: Partial<VerificationPanelOptions> = {}) {
  const onDecision = jest.fn();
  const panel = createVerificationPanel({
    data: makeData(overrides),
    onDecision,
    // preload 判定（decidedAt 't0'）より後にソートされる時刻にする（'t-now' は '-' < '0' で 't0' より前になる）
    now: () => 't1',
    renderPage,
    layoutMode: 'list',
    ...options,
  });
  document.body.replaceChildren(panel.root);
  await flush(); // 初期表示の PDF 遅延ロード（data.loadPdfView）が解決するのを待つ
  return { panel, onDecision };
}

function cellEl(root: HTMLElement, cellKey: string): HTMLElement | null {
  for (const node of root.querySelectorAll<HTMLElement>('.verify__cell')) {
    if (node.dataset['cellKey'] === cellKey) {
      return node;
    }
  }
  return null;
}

function chipOf(root: HTMLElement, cellKey: string): string | undefined {
  return cellEl(root, cellKey)?.querySelector('.verify__chip')?.textContent ?? undefined;
}

function pressKey(key: string, init: KeyboardEventInit = {}): void {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
}

const KEY_TOTAL = cellKeyOf('f-total', '-');
const KEY_COUNTRY = cellKeyOf('f-country', '-');
const KEY_BLANK = cellKeyOf('f-blank', '-');
const KEY_ARM = cellKeyOf('f-arm-n', 'arm:1');

afterEach(() => {
  document.body.replaceChildren();
});

/** 手組みの VerificationCell（focusUnits.test.ts と同じ流儀で防御分岐を直接検証する用） */
function makeFocusCell(fieldId: string, entityKey: string): VerificationCell {
  const field = makeField({ fieldId });
  return { cellKey: cellKeyOf(fieldId, entityKey), field, entityKey, evidence: null, quotes: [], state: emptyCellState() };
}

describe('locateCellInUnit / stepUnitPosition（issue #38 フォーカスモードのユニット内ナビゲーション）', () => {
  // buildFocusUnits は実データでは null セルを生成しない（全フィールドが全列に必ず存在する）ため、
  // null スキップの防御分岐は focusUnits.test.ts と同じく手組みの FocusUnit で直接検証する
  const cellA1 = makeFocusCell('f-a', 'arm:1');
  const cellA2 = makeFocusCell('f-a', 'arm:2');
  const cellB1 = makeFocusCell('f-b', 'arm:1');
  // 群 2（arm:2）は f-b のセルを持たない（null）
  const unit: FocusUnit = {
    unitKey: 'arm|info',
    heading: 'info',
    columns: [
      { entityKey: 'arm:1', label: '介入群' },
      { entityKey: 'arm:2', label: '対照群' },
    ],
    rows: [
      { field: cellA1.field, cells: [cellA1, cellA2] },
      { field: cellB1.field, cells: [cellB1, null] },
    ],
    summary: null,
  };

  test('locateCellInUnit: 行 / 列インデックスを返し、見つからなければ null', () => {
    expect(locateCellInUnit(unit, cellA2.cellKey)).toEqual({ row: 0, col: 1 });
    expect(locateCellInUnit(unit, cellB1.cellKey)).toEqual({ row: 1, col: 0 });
    expect(locateCellInUnit(unit, 'nope')).toBeNull();
  });

  test('stepUnitPosition: 列移動で null セルをスキップする', () => {
    // cellB1（行 1・列 0）から列 +1 は null（cellB2 相当）なので、その先が無く null（端で停止）
    expect(stepUnitPosition(unit, { row: 1, col: 0 }, 'col', 1)).toBeNull();
    // cellA1（行 0・列 0）から列 +1 は非 null の cellA2
    expect(stepUnitPosition(unit, { row: 0, col: 0 }, 'col', 1)).toBe(cellA2.cellKey);
  });

  test('stepUnitPosition: 行移動で null セルをスキップする', () => {
    // cellA1（行 0・列 1 相当は cellA2）から行 +1 は列 1 が null（cellB2 相当）なので端で停止
    expect(stepUnitPosition(unit, { row: 0, col: 1 }, 'row', 1)).toBeNull();
    // 列 0 側は行 +1 で cellB1 に到達する
    expect(stepUnitPosition(unit, { row: 0, col: 0 }, 'row', 1)).toBe(cellB1.cellKey);
  });

  test('stepUnitPosition: 範囲外（端）は null', () => {
    expect(stepUnitPosition(unit, { row: 0, col: 0 }, 'col', -1)).toBeNull();
    expect(stepUnitPosition(unit, { row: 0, col: 0 }, 'row', -1)).toBeNull();
    expect(stepUnitPosition(unit, { row: 1, col: 1 }, 'row', 1)).toBeNull();
  });

  test('firstCellKeyOfUnit: null をスキップした先頭セルを返し、空ユニットは null', () => {
    expect(firstCellKeyOfUnit(unit)).toBe(cellA1.cellKey);
    const emptyUnit: FocusUnit = { ...unit, rows: [{ field: cellB1.field, cells: [null, null] }] };
    expect(firstCellKeyOfUnit(emptyUnit)).toBeNull();
  });
});

describe('createVerificationPanel: 構造', () => {
  test('2 ペイン + タブ + 先頭セルへの初期フォーカス。自分の判定だけが状態に反映される', async () => {
    const { panel } = await createPanel({
      decisions: [
        makeDecision(), // 自分の accept（f-country）
        makeDecision({ fieldId: 'f-total', annotator: 'other@example.com' }), // 他人の判定は無視
      ],
    });
    expect(panel.root.querySelector('.verify__pane--pdf .pdf-viewer')).not.toBeNull();
    expect(panel.root.querySelectorAll('.verify__tab')).toHaveLength(2); // study / arm
    expect(
      cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused'),
    ).toBe(true);
    expect(chipOf(panel.root, KEY_COUNTRY)).toBe('承認');
    expect(chipOf(panel.root, KEY_TOTAL)).toBe('未検証');
    panel.dispose();
  });

  test('テキスト層なし文献はバナーを出す（テキスト層ありは hidden）', async () => {
    const { panel } = await createPanel({
      document: makeDocumentRecord({ textStatus: 'no_text_layer' }),
      textPages: [],
    });
    const banner = panel.root.querySelector<HTMLElement>('.verify__banner');
    expect(banner?.hidden).toBe(false);
    expect(banner?.textContent).toContain('テキスト層がないためハイライト検証は使えません');
    panel.dispose();

    // テキスト層ありの文書ではバナー要素は存在するが hidden
    const ok = await createPanel();
    expect(ok.panel.root.querySelector<HTMLElement>('.verify__banner')?.hidden).toBe(true);
    ok.panel.dispose();
  });

  test('no_text_layer × bbox あり: バナーが AI 推定ハイライト文言になり、bbox セルは「ハイライトへ移動」が有効（§7.4 PR4）', async () => {
    const bboxEvidence = makeEvidence({
      anchorStatus: null,
      bboxPage: 1,
      bbox: { ymin: 100, xmin: 80, ymax: 180, xmax: 850 },
    });
    const { panel } = await createPanel({
      document: makeDocumentRecord({ textStatus: 'no_text_layer' }),
      textPages: [buildBlankPage(1)],
      evidence: [bboxEvidence],
    });
    const banner = panel.root.querySelector<HTMLElement>('.verify__banner');
    expect(banner?.hidden).toBe(false);
    expect(banner?.textContent).toContain('AI が推定した座標ハイライト');

    const quote = cellEl(panel.root, KEY_TOTAL)?.querySelector('.verify__quote');
    expect(quote?.querySelector('.verify__quote-jump')).not.toBeNull();
    expect(quote?.querySelector('.verify__quote-unanchored')).toBeNull();
    // bbox は常に 1 出現のため「他 n 箇所に一致」の切替ボタンは出さない
    expect(quote?.querySelector('.verify__quote-cycle')).toBeNull();
    // rects もメモ化される（applyLoadedPdf 経由の buildDocumentHighlights bbox 分岐）
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(1);
    panel.dispose();
  });

  test('bbox とテキストマッチの両方を持つセルは、テキストマッチの一致件数を優先する（上書きしない。§7.4 PR4）', async () => {
    const both = makeEvidence({ bboxPage: 1, bbox: { ymin: 100, xmin: 80, ymax: 180, xmax: 850 } });
    const { panel } = await createPanel({ evidence: [both, ...EVIDENCE.slice(1)] });
    const cycleButton = cellEl(panel.root, KEY_TOTAL)?.querySelector('.verify__quote-cycle');
    // ev-1 は 2 ページに出現するテキストマッチ（既定の EVIDENCE 構成）→ bbox の matchCount=1 では
    // 上書きされず「他 1 箇所に一致（1 / 2）」のまま
    expect(cycleButton?.textContent).toContain('他 1 箇所に一致（1 / 2）');
    panel.dispose();
  });

  test('PDF が開けないときはエラー + 再取り込み導線を出し、フォームは使える', async () => {
    const { panel, onDecision } = await createPanel({ pdf: null, pdfError: 'ダウンロード失敗' });
    expect(panel.root.querySelector('.verify__pdf-error')?.textContent).toContain(
      'PDF を開けません: ダウンロード失敗',
    );
    expect(panel.root.querySelector('.verify__pdf-error a')?.getAttribute('href')).toBe(
      '#/documents',
    );
    // viewer なしでも判定は通る（syncViewer / onJump の null 分岐）
    cellEl(panel.root, KEY_TOTAL)
      ?.querySelector<HTMLButtonElement>('.verify__action--accept')
      ?.click();
    expect(onDecision).toHaveBeenCalledTimes(1);
    pressKey('f'); // viewer 不在の onJump
    panel.dispose();
  });

  test('PDF エラー理由が無ければ「原因不明」', async () => {
    const { panel } = await createPanel({ pdf: null });
    expect(panel.root.querySelector('.verify__pdf-error')?.textContent).toContain('原因不明');
    panel.dispose();
  });

  test('loadPdfView が reject してもエラーカードとして扱う（throw しない設計への防御）', async () => {
    const { panel } = await createPanel({
      loadPdfView: async () => {
        throw new Error('reject 失敗');
      },
    });
    expect(panel.root.querySelector('.verify__pdf-error')?.textContent).toContain('reject 失敗');
    panel.dispose();
  });

  test('retryPdfView が reject してもエラーカードのまま留まる（throw しない設計への防御）', async () => {
    const { panel } = await createPanel({
      pdf: null,
      pdfError: '最初の失敗',
      retryPdfView: async () => {
        throw new Error('再試行も失敗');
      },
    });
    panel.root.querySelector<HTMLButtonElement>('.verify__pdf-retry')?.click();
    await flush();
    expect(panel.root.querySelector('.verify__pdf-error')?.textContent).toContain('再試行も失敗');
    panel.dispose();
  });

  test('reject が Error 以外でも文字列化してエラーカードに表示する', async () => {
    const { panel } = await createPanel({
      loadPdfView: () => Promise.reject('文字列エラー'),
    });
    expect(panel.root.querySelector('.verify__pdf-error')?.textContent).toContain('文字列エラー');
    panel.dispose();
  });

  test('同じ文書への再ロード成功が続く場合は setDocument を呼び直さない（同一文書の最適化）', async () => {
    const retryPdfView = jest.fn(async () => ({ pdf: makePdf(), pdfError: null, textPages: PAGES }));
    const { panel } = await createPanel({ pdf: null, pdfError: '失敗', retryPdfView });
    const retryButton = panel.root.querySelector<HTMLButtonElement>('.verify__pdf-retry');
    retryButton?.click();
    await flush();
    expect(panel.root.querySelector('.pdf-viewer')).not.toBeNull();
    // 成功後もボタン参照経由で同じ文書を再度読み込む（documentId は変わらず active のまま）
    retryButton?.click();
    await flush();
    expect(panel.root.querySelector('.pdf-viewer')).not.toBeNull();
    expect(retryPdfView).toHaveBeenCalledTimes(2);
    panel.dispose();
  });

  test('文書切替後に古い loadPdfView の reject は無視される（連番ガード）', async () => {
    const rejecters = new Map<string, (err: unknown) => void>();
    const loadPdfView = jest.fn(
      (documentId: string) =>
        new Promise<LoadedPdfView>((_resolve, reject) => {
          rejecters.set(documentId, reject);
        }),
    );
    const doc1 = makeDocFixture();
    const doc2 = makeDocFixture({
      document: makeDocumentRecord({ documentId: 'doc-2', filename: 'other.pdf' }),
    });
    const panel = createVerificationPanel({
      data: makeData({ documents: [doc1, doc2], loadPdfView, retryPdfView: loadPdfView }),
      onDecision: jest.fn(),
      now: () => 't1',
      renderPage,
      layoutMode: 'list',
    });
    document.body.replaceChildren(panel.root);
    // 初期表示（doc-1）が pending のまま doc-2 へ切替える
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__doc-tab')[1]?.click();
    // doc-1（古い要求）を reject させても、連番ガードにより無視される
    rejecters.get('doc-1')?.(new Error('古い失敗'));
    await flush();
    expect(panel.root.querySelector('.verify__pdf-error')).toBeNull();
    panel.dispose();
  });

  test('再試行が解決する前に文書を切替えると、古い再試行結果は無視される（連番ガード）', async () => {
    const doc1 = makeDocFixture({ pdf: null, pdfError: '失敗' });
    const doc2 = makeDocFixture({
      document: makeDocumentRecord({ documentId: 'doc-2', filename: 'other.pdf' }),
    });
    const retryResolvers: Array<(v: LoadedPdfView) => void> = [];
    const retryPdfView = jest.fn(
      () =>
        new Promise<LoadedPdfView>((resolve) => {
          retryResolvers.push(resolve);
        }),
    );
    const { panel } = await createPanel({ documents: [doc1, doc2], retryPdfView });
    panel.root.querySelector<HTMLButtonElement>('.verify__pdf-retry')?.click(); // doc-1 の再試行（未解決）
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__doc-tab')[1]?.click(); // doc-2 へ切替
    await flush();
    retryResolvers[0]?.({ pdf: makePdf(), pdfError: null, textPages: PAGES }); // 古い再試行の結果
    await flush();
    // doc-2 の表示のまま（古い再試行結果は反映されていない）
    expect(panel.root.querySelector('.verify__doc-tab--active')?.textContent).toContain('other.pdf');
    panel.dispose();
  });

  test('文書切替後に古い再試行ボタンを押しても無視される（documentId 不一致ガード）', async () => {
    const doc1 = makeDocFixture({ pdf: null, pdfError: '失敗' });
    const doc2 = makeDocFixture({
      document: makeDocumentRecord({ documentId: 'doc-2', filename: 'other.pdf' }),
    });
    const { panel } = await createPanel({ documents: [doc1, doc2] });
    const staleRetryButton = panel.root.querySelector<HTMLButtonElement>('.verify__pdf-retry');
    expect(staleRetryButton).not.toBeNull();
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__doc-tab')[1]?.click();
    await flush();
    expect(panel.root.querySelector('.verify__pdf-body .pdf-viewer')).not.toBeNull();
    staleRetryButton?.click(); // documentId は doc-1 のまま（もう active ではない）
    await flush();
    // doc-2 の表示のまま変わらない（doc-1 向けの古い再試行は無視される）
    expect(panel.root.querySelector('.verify__pdf-body .pdf-viewer')).not.toBeNull();
    panel.dispose();
  });

  test('項目が無いデータでは空タブ（フォーカスなし）でキー操作も無害', async () => {
    const { panel, onDecision } = await createPanel({ fields: [], evidence: [], textPages: PAGES });
    expect(panel.root.querySelectorAll('.verify__tab')).toHaveLength(0);
    pressKey('j');
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });
});

// 保存の競合検出中（issue #64 のバナー表示中）にフォームペインを読み取り専用にする（issue #248 案 C）。
// 「消える入力」を構造的に無くすための再現テスト。PDF ペインは対象外にすることも確認する
describe('createVerificationPanel: 読み取り専用（issue #248 案 C）', () => {
  test('readOnly: true で生成すると、フォームペインの操作要素が disabled になり修飾クラスが付く', async () => {
    const { panel } = await createPanel({}, { readOnly: true });
    const formPane = panel.root.querySelector('.verify__pane--form');
    expect(formPane?.classList.contains('verify__pane--readonly')).toBe(true);
    const acceptButton = cellEl(panel.root, KEY_TOTAL)?.querySelector<HTMLButtonElement>(
      '.verify__action--accept',
    );
    expect(acceptButton?.disabled).toBe(true);
    expect(acceptButton?.getAttribute('aria-disabled')).toBe('true');
    panel.dispose();
  });

  test('readOnly: true でも PDF ペイン（ズーム・文書切替タブ）は操作可能なまま', async () => {
    const { panel } = await createPanel({}, { readOnly: true });
    const zoomButton = panel.root.querySelector<HTMLButtonElement>('.verify__pane--pdf button');
    expect(zoomButton?.disabled).toBe(false);
    panel.dispose();
  });

  test('setReadOnly(true) → false で disabled 状態が切り替わる（バナーの再読み込みで解除される想定）', async () => {
    const { panel } = await createPanel();
    const acceptButton = () =>
      cellEl(panel.root, KEY_TOTAL)?.querySelector<HTMLButtonElement>('.verify__action--accept');
    expect(acceptButton()?.disabled).toBe(false);

    panel.setReadOnly(true);
    expect(acceptButton()?.disabled).toBe(true);
    expect(panel.root.querySelector('.verify__pane--form')?.classList.contains(
      'verify__pane--readonly',
    )).toBe(true);

    panel.setReadOnly(false);
    expect(acceptButton()?.disabled).toBe(false);
    expect(panel.root.querySelector('.verify__pane--form')?.classList.contains(
      'verify__pane--readonly',
    )).toBe(false);
    panel.dispose();
  });

  test('読み取り専用中に refreshForm でフォーム内容が作り直されても disabled 状態を保つ（タブ切替）', async () => {
    const { panel } = await createPanel();
    panel.setReadOnly(true);
    // focusEntity での別タブ着地は内部で refreshForm を再度通す（フォームペインの中身が
    // 新しい DOM に差し替わる）。KEY_ARM は arm タブのセルなので study タブから切り替わる
    panel.focusEntity('arm:1');
    const controls = panel.root.querySelectorAll<HTMLButtonElement>(
      '.verify__pane--form button, .verify__pane--form input, .verify__pane--form select, .verify__pane--form textarea',
    );
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      expect(control.disabled).toBe(true);
    }
    panel.dispose();
  });

  test('読み取り専用中はキーボードショートカットでも判定を続けられない', async () => {
    const { panel, onDecision } = await createPanel();
    panel.setReadOnly(true);
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });
});

describe('createVerificationPanel: 複数文書ビューア（v0.10 フェーズ 3 + issue #28 案3の遅延ロード）', () => {
  const DOC2_PAGES = [buildPage(1, 'registration enrolled 200 participants total')];

  function doc2Fixture(overrides: Partial<DocFixture> = {}): DocFixture {
    return makeDocFixture({
      document: makeDocumentRecord({
        documentId: 'doc-2',
        documentRole: 'registration',
        filename: 'nct01.pdf',
      }),
      textPages: DOC2_PAGES,
      ...overrides,
    });
  }

  /** study レベルのみのスキーマ + f-total(doc-1) / f-country(doc-2) の Evidence */
  function studyFields(): SchemaField[] {
    return [
      makeField(),
      makeField({ fieldId: 'f-country', fieldIndex: 2, fieldName: 'country', fieldLabel: '国' }),
    ];
  }

  function twoDocEvidence(): Evidence[] {
    return [
      makeEvidence(), // f-total, doc-1
      makeEvidence({
        quoteTheme: null,
        quoteSeq: null,
        section: null,
        evidenceId: 'ev-c',
        fieldId: 'f-country',
        value: '200',
        quote: 'enrolled 200 participants',
        documentId: 'doc-2',
        page: 1,
        anchorStatus: 'exact',
      }),
    ];
  }

  async function makeTwoDocPanel(overrides: PanelDataOverrides = {}) {
    const panel = createVerificationPanel({
      data: makeData({
        documents: [makeDocFixture(), doc2Fixture()],
        fields: studyFields(),
        evidence: twoDocEvidence(),
        armStructure: null,
        ...overrides,
      }),
      onDecision: jest.fn(),
      now: () => 't1',
      renderPage,
      layoutMode: 'list',
    });
    document.body.replaceChildren(panel.root);
    await flush(); // 初期表示文書の PDF 遅延ロードを待つ
    return panel;
  }

  function docTabs(root: HTMLElement): HTMLButtonElement[] {
    return [...root.querySelectorAll<HTMLButtonElement>('.verify__doc-tabs .verify__doc-tab')];
  }

  test('2 文書は role バッジ + ファイル名の切替タブを出し、先頭が active', async () => {
    const panel = await makeTwoDocPanel();
    const tabs = docTabs(panel.root);
    expect(tabs).toHaveLength(2);
    expect(tabs[0]?.classList.contains('verify__doc-tab--active')).toBe(true);
    expect(tabs[0]?.querySelector('.verify__doc-role')?.textContent).toBe('本論文');
    expect(tabs[1]?.querySelector('.verify__doc-role')?.textContent).toBe('試験登録');
    expect(tabs[1]?.textContent).toContain('nct01.pdf');
    // active タブの再クリックは何も変えない（setActiveDocument の早期 return）
    tabs[0]?.click();
    expect(tabs[0]?.classList.contains('verify__doc-tab--active')).toBe(true);
    panel.dispose();
  });

  test('初期表示では表示していない文書（doc-2）の PDF を読み込まない', async () => {
    const loadPdfView = jest.fn(makeLoadPdfView([makeDocFixture(), doc2Fixture()]));
    const panel = await makeTwoDocPanel({ loadPdfView });
    // 初期表示（doc-1 が active）の時点で doc-2 の loadPdfView は一度も呼ばれない
    expect(loadPdfView).toHaveBeenCalledTimes(1);
    expect(loadPdfView).toHaveBeenCalledWith('doc-1');
    panel.dispose();
  });

  test('タブクリックで表示文書を切替える（active クラスが移動）+ 表示中文書だけ遅延ロードする', async () => {
    const loadPdfView = jest.fn(makeLoadPdfView([makeDocFixture(), doc2Fixture()]));
    const panel = await makeTwoDocPanel({ loadPdfView });
    const tabs = docTabs(panel.root);
    tabs[1]?.click();
    expect(tabs[1]?.classList.contains('verify__doc-tab--active')).toBe(true);
    expect(tabs[0]?.classList.contains('verify__doc-tab--active')).toBe(false);
    // タブ切替の直後（解決前）は読み込み中プレースホルダを表示する
    expect(panel.root.querySelector('.verify__pdf-loading')).not.toBeNull();
    await flush();
    expect(loadPdfView).toHaveBeenCalledWith('doc-2');
    expect(panel.root.querySelector('.verify__pdf-body .pdf-viewer')).not.toBeNull();
    panel.dispose();
  });

  test('別文書由来のセルへフォーカスすると出所 PDF へ自動切替する', async () => {
    const panel = await makeTwoDocPanel();
    const tabs = docTabs(panel.root);
    // 初期フォーカスは f-total（doc-1）。f-country（doc-2）へフォーカスすると doc-2 が active に
    const countryCell = cellEl(panel.root, cellKeyOf('f-country', '-'));
    countryCell?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(tabs[1]?.classList.contains('verify__doc-tab--active')).toBe(true);
    await flush();
    panel.dispose();
  });

  test('判定後の自動送りで遷移先が別文書なら PDF も切替える', async () => {
    const panel = await makeTwoDocPanel();
    const tabs = docTabs(panel.root);
    // f-total（doc-1）を承認 → 次の未判定 f-country（doc-2）へ移り、PDF も doc-2 へ
    cellEl(panel.root, cellKeyOf('f-total', '-'))
      ?.querySelector<HTMLButtonElement>('.verify__action--accept')
      ?.click();
    expect(tabs[1]?.classList.contains('verify__doc-tab--active')).toBe(true);
    await flush();
    expect(panel.root.querySelector('.verify__pdf-body .pdf-viewer')).not.toBeNull();
    panel.dispose();
  });

  test('初期フォーカスセルの出所が先頭以外の文書なら初期表示でその文書を開く', async () => {
    // Evidence が doc-2 のみ・初期フォーカス = その項目 → 初期 active は doc-2
    const panel = await makeTwoDocPanel({
      fields: [makeField()],
      evidence: [makeEvidence({ documentId: 'doc-2', quote: 'enrolled 200 participants', page: 1 })],
    });
    const tabs = docTabs(panel.root);
    expect(tabs[1]?.classList.contains('verify__doc-tab--active')).toBe(true);
    panel.dispose();
  });

  test('先頭文書の PDF が開けなくてもタブ切替で他文書のビューアを表示できる', async () => {
    const panel = await makeTwoDocPanel({
      documents: [makeDocFixture({ pdf: null, pdfError: '取得失敗' }), doc2Fixture()],
    });
    // 初期 active（doc-1）は PDF エラーカード（再試行ボタン付き）
    const errorCard = panel.root.querySelector('.verify__pdf-body .verify__pdf-error');
    expect(errorCard?.textContent).toContain('取得失敗');
    expect(errorCard?.querySelector('.verify__pdf-retry')).not.toBeNull();
    // doc-2 へ切替えるとビューアが出る
    docTabs(panel.root)[1]?.click();
    await flush();
    expect(panel.root.querySelector('.verify__pdf-body .pdf-viewer')).not.toBeNull();
    panel.dispose();
  });

  test('PDF 読込失敗の再試行ボタンでキャッシュを捨てて読み直す', async () => {
    const fixture = makeDocFixture({ pdf: null, pdfError: '取得失敗' });
    // 初回ロード（loadPdfView）は失敗のまま。retryPdfView だけ成功させて再試行の効果を確認する
    const retryPdfView = jest.fn(async () => ({ pdf: makePdf(), pdfError: null, textPages: PAGES }));
    const panel = await makeTwoDocPanel({ documents: [fixture, doc2Fixture()], retryPdfView });
    expect(panel.root.querySelector('.verify__pdf-error')).not.toBeNull();
    panel.root.querySelector<HTMLButtonElement>('.verify__pdf-retry')?.click();
    // 再試行中は読み込み中プレースホルダに戻る
    expect(panel.root.querySelector('.verify__pdf-loading')).not.toBeNull();
    await flush();
    expect(panel.root.querySelector('.verify__pdf-body .pdf-viewer')).not.toBeNull();
    expect(panel.root.querySelector('.verify__pdf-error')).toBeNull();
    // 矩形ハイライトのメモも差し替わる（失敗時の空 → 再試行後の実体化済み rects）
    expect(panel.root.querySelector('.pdf-viewer__hl')).not.toBeNull();
    panel.dispose();
  });

  test('矩形ハイライトは文書ロード時に 1 回だけ実体化し、判定・フォーカス移動では再計算しない（メモ化）', async () => {
    const spy = jest.spyOn(highlightsModule, 'buildDocumentHighlights');
    try {
      // 単一文書パネル（既定）: 文書切替が起きないため、ロードは初期表示の 1 回だけ
      const { panel } = await createPanel();
      expect(spy).toHaveBeenCalledTimes(1); // 初期表示文書のロード時のみ
      // フォーカス移動・判定・複数一致切替のたびに syncViewer は走るが、アンカリングは再計算しない
      pressKey('j');
      pressKey('k');
      pressKey('a'); // f-total を accept（判定 → 自動送り → syncViewer）
      cellEl(panel.root, KEY_TOTAL)
        ?.querySelector<HTMLButtonElement>('.verify__quote-cycle')
        ?.click(); // 複数一致の切替（refreshForm + syncViewer）
      expect(spy).toHaveBeenCalledTimes(1);
      panel.dispose();
    } finally {
      spy.mockRestore();
    }
  });

  test('テキストマッチと PDF テキスト層の件数がズレても matchIndex をクランプして描画する（防御）', async () => {
    // extractedPages（fixture の textPages 由来）は quote が 2 ページに出現するが、
    // PDF テキスト層（loadPdfView の応答）は 1 ページのみ = rect 出現は 1 件、という不整合を作る
    // （取り込み後に Drive 上の PDF が差し替えられたケースの再現）
    const onePage = PAGES.slice(0, 1);
    const loadPdfView = async (): Promise<LoadedPdfView> => ({
      pdf: makePdf(),
      pdfError: null,
      textPages: onePage,
    });
    const { panel } = await createPanel({ loadPdfView, retryPdfView: loadPdfView });
    // テキストマッチ基準では 2 出現 → 切替ボタンが出る
    const cycle = cellEl(panel.root, KEY_TOTAL)?.querySelector<HTMLButtonElement>(
      '.verify__quote-cycle',
    );
    expect(cycle?.textContent).toBe('他 1 箇所に一致（1 / 2）');
    cycle?.click(); // matchSelection = 1（テキストマッチ件数 2 の剰余）
    // rect 側は 1 出現のみ → 1 % 1 = 0 にクランプされ、オーバーレイは壊れず描画される
    expect(panel.root.querySelector('.pdf-viewer__hl')).not.toBeNull();
    panel.dispose();
  });

  test('全文書の PDF が開けないときはビューアなしでも判定できる', async () => {
    const onDecision = jest.fn();
    const panel = createVerificationPanel({
      data: makeData({
        documents: [
          makeDocFixture({ pdf: null, pdfError: 'x' }),
          doc2Fixture({ pdf: null, pdfError: 'y' }),
        ],
        fields: studyFields(),
        evidence: twoDocEvidence(),
        armStructure: null,
      }),
      onDecision,
      now: () => 't1',
      renderPage,
      layoutMode: 'list',
    });
    document.body.replaceChildren(panel.root);
    await flush();
    expect(panel.root.querySelector('.verify__pdf-body .pdf-viewer')).toBeNull();
    cellEl(panel.root, cellKeyOf('f-total', '-'))
      ?.querySelector<HTMLButtonElement>('.verify__action--accept')
      ?.click();
    expect(onDecision).toHaveBeenCalledTimes(1);
    panel.dispose();
  });

  test('高速な文書切替: 前の切替が解決する前に別の文書へ切替えても古い結果は表示に反映しない', async () => {
    const resolvers = new Map<string, (v: LoadedPdfView) => void>();
    const loadPdfView = jest.fn((documentId: string) => {
      return new Promise<LoadedPdfView>((resolve) => {
        resolvers.set(documentId, resolve);
      });
    });
    // 初期表示（doc-1）ぶんの解決を先に済ませておく
    const panel = createVerificationPanel({
      data: makeData({
        documents: [makeDocFixture(), doc2Fixture()],
        fields: studyFields(),
        evidence: twoDocEvidence(),
        armStructure: null,
        loadPdfView,
        retryPdfView: loadPdfView,
      }),
      onDecision: jest.fn(),
      now: () => 't1',
      renderPage,
      layoutMode: 'list',
    });
    document.body.replaceChildren(panel.root);
    resolvers.get('doc-1')?.({ pdf: makePdf(), pdfError: null, textPages: PAGES });
    await flush();

    const tabs = docTabs(panel.root);
    tabs[1]?.click(); // doc-2 への切替を開始（未解決のまま保持）
    tabs[0]?.click(); // 解決前に doc-1 へ戻す（doc-2 の結果はもう不要）。表示は読み込み中のまま
    expect(panel.root.querySelector('.verify__pdf-loading')).not.toBeNull();
    // 先に doc-2（古い要求）の読込を解決させても、連番ガードにより無視され表示は変わらない
    resolvers.get('doc-2')?.({ pdf: makePdf(), pdfError: 'この結果は表示されないはず', textPages: [] });
    await flush();
    expect(panel.root.querySelector('.verify__pdf-loading')).not.toBeNull();
    expect(panel.root.querySelector('.verify__pdf-body .pdf-viewer')).toBeNull();
    expect(panel.root.querySelector('.verify__pdf-error')).toBeNull();
    expect(tabs[0]?.classList.contains('verify__doc-tab--active')).toBe(true);
    // doc-1 の読込（最新の要求）を解決すると、その結果が表示に反映される
    resolvers.get('doc-1')?.({ pdf: null, pdfError: '最新の doc-1 の失敗', textPages: [] });
    await flush();
    expect(panel.root.querySelector('.verify__pdf-error')?.textContent).toContain('最新の doc-1 の失敗');
    panel.dispose();
  });
});

describe('左ペイン表示切替（PDF / 抽出テキスト。issue #28 案2）', () => {
  function toggleButtons(root: HTMLElement): { pdf: HTMLButtonElement; text: HTMLButtonElement } {
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.verify__view-toggle-btn')];
    return { pdf: buttons[0] as HTMLButtonElement, text: buttons[1] as HTMLButtonElement };
  }

  test('既定は PDF モード（抽出テキストは非表示）', async () => {
    const { panel } = await createPanel();
    const { pdf, text } = toggleButtons(panel.root);
    expect(pdf.getAttribute('aria-pressed')).toBe('true');
    expect(text.getAttribute('aria-pressed')).toBe('false');
    expect(panel.root.querySelector<HTMLElement>('.verify__pdf-body')?.hidden).toBe(false);
    expect(panel.root.querySelector<HTMLElement>('.verify__text-body')?.hidden).toBe(true);
    panel.dispose();
  });

  test('抽出テキストへ切替: 出所文書 / ページ番号 / mark 強調 + 前後文脈を表示する', async () => {
    const { panel } = await createPanel();
    toggleButtons(panel.root).text.click();
    expect(toggleButtons(panel.root).text.getAttribute('aria-pressed')).toBe('true');
    expect(panel.root.querySelector<HTMLElement>('.verify__pdf-body')?.hidden).toBe(true);
    expect(panel.root.querySelector<HTMLElement>('.verify__text-body')?.hidden).toBe(false);
    expect(panel.root.querySelector('.text-viewer__doc-label')?.textContent).toBe(
      'smith2020.pdf（本論文）',
    );
    expect(panel.root.querySelector('.text-viewer__page')?.textContent).toBe('1 ページ');
    expect(panel.root.querySelector('mark.text-viewer__mark')?.textContent).toBe(
      'mortality was 12 percent',
    );
    panel.dispose();
  });

  test('PDF ボタンへ戻すと元に戻り、同モードの再クリックは無害', async () => {
    const { panel } = await createPanel();
    const { pdf, text } = toggleButtons(panel.root);
    text.click();
    pdf.click();
    expect(panel.root.querySelector<HTMLElement>('.verify__pdf-body')?.hidden).toBe(false);
    expect(panel.root.querySelector<HTMLElement>('.verify__text-body')?.hidden).toBe(true);
    pdf.click();
    expect(pdf.getAttribute('aria-pressed')).toBe('true');
    panel.dispose();
  });

  test('AI 抽出なしセル（Evidence なし）へフォーカス中は根拠未選択の案内になる', async () => {
    const { panel } = await createPanel();
    toggleButtons(panel.root).text.click();
    pressKey('j');
    pressKey('j'); // f-blank（Evidence なし）へ
    expect(panel.root.querySelector('.text-viewer__empty')).not.toBeNull();
    expect(panel.root.querySelector('.text-viewer__doc-label')).toBeNull();
    panel.dispose();
  });

  test('anchor 失敗など再特定不能な quote は quote 全文 + 案内を表示する', async () => {
    const { panel } = await createPanel();
    toggleButtons(panel.root).text.click();
    pressKey('j'); // f-country（anchor failed）
    expect(panel.root.querySelector('.text-viewer__unresolved-note')?.textContent).toContain(
      '再特定できません',
    );
    expect(panel.root.querySelector('.text-viewer__quote-full')?.textContent).toBe(
      'nowhere to be found',
    );
    panel.dispose();
  });

  test('quote の出所文書が study の documents に無い場合は根拠未選択表示になる（データ不整合の防御）', async () => {
    const { panel } = await createPanel({ evidence: [makeEvidence({ documentId: 'doc-ghost' })] });
    toggleButtons(panel.root).text.click();
    expect(panel.root.querySelector('.text-viewer__empty')).not.toBeNull();
    panel.dispose();
  });

  test('テキスト層がない文書では抽出テキストボタンが無効化 + 案内が出る', async () => {
    const { panel } = await createPanel({
      document: makeDocumentRecord({ textStatus: 'no_text_layer' }),
      textPages: [],
    });
    const { text } = toggleButtons(panel.root);
    expect(text.disabled).toBe(true);
    expect(text.title).not.toBe('');
    expect(panel.root.querySelector<HTMLElement>('.verify__view-toggle-note')?.hidden).toBe(false);
    panel.dispose();
  });

  test('テキストモード中にテキスト層のない文書へ自動切替すると PDF モードへ戻る', async () => {
    const docWithText = makeDocFixture();
    const docNoText = makeDocFixture({
      document: makeDocumentRecord({ documentId: 'doc-2', filename: 'jones2021.pdf' }),
      textPages: [],
    });
    const evidenceOnDoc2 = makeEvidence({
      quoteTheme: null,
      quoteSeq: null,
      section: null,
      evidenceId: 'ev-doc2',
      fieldId: 'f-country',
      documentId: 'doc-2',
      value: 'Japan',
      quote: null,
      anchorStatus: null,
      confidence: null,
    });
    const panel = createVerificationPanel({
      data: makeData({
        documents: [docWithText, docNoText],
        fields: [
          makeField(),
          makeField({ fieldId: 'f-country', fieldIndex: 2, fieldName: 'country', fieldLabel: '国' }),
        ],
        evidence: [makeEvidence(), evidenceOnDoc2],
      }),
      onDecision: jest.fn(),
      now: () => 't1',
      renderPage,
      layoutMode: 'list',
    });
    document.body.replaceChildren(panel.root);
    await flush();
    const { pdf, text } = toggleButtons(panel.root);
    text.click(); // doc-1 はテキストあり → テキストモードへ
    expect(text.getAttribute('aria-pressed')).toBe('true');
    // f-country（doc-2・テキストなし）へフォーカス → 出所 PDF へ自動切替 + モードも PDF へ自動で戻る
    pressKey('j');
    expect(pdf.getAttribute('aria-pressed')).toBe('true');
    expect(text.disabled).toBe(true);
    expect(panel.root.querySelector<HTMLElement>('.verify__text-body')?.hidden).toBe(true);
    await flush();
    panel.dispose();
  });

  test('根拠クリック（ハイライトへ移動）は、フォーカスを動かさずスニペットだけ差し替える', async () => {
    const secondField = makeField({
      fieldId: 'f-second',
      fieldIndex: 2,
      fieldName: 'second',
      fieldLabel: '2 つ目',
    });
    const secondEvidence = makeEvidence({
      evidenceId: 'ev-second',
      fieldId: 'f-second',
      quote: 'in total',
      page: 1,
    });
    const { panel } = await createPanel({
      fields: [makeField(), secondField],
      evidence: [makeEvidence(), secondEvidence],
    });
    toggleButtons(panel.root).text.click();
    // 初期フォーカスは f-total（先頭の未判定セル）
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    expect(panel.root.querySelector('mark.text-viewer__mark')?.textContent).toBe(
      'mortality was 12 percent',
    );
    const secondCell = cellEl(panel.root, cellKeyOf('f-second', '-'));
    secondCell?.querySelector<HTMLButtonElement>('.verify__quote-jump')?.click();
    // フォーカスは f-total のまま、スニペットだけ 2 つ目の quote へ差し替わる
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    expect(panel.root.querySelector('mark.text-viewer__mark')?.textContent).toBe('in total');
    panel.dispose();
  });

  test('f キー（根拠へジャンプ）はテキストモードでは PDF を操作せずスニペットのまま', async () => {
    const { panel } = await createPanel();
    toggleButtons(panel.root).text.click();
    pressKey('f');
    expect(panel.root.querySelector('.pdf-viewer__page-indicator')?.textContent).toBe(
      '1 / 2 ページ',
    );
    expect(panel.root.querySelector('mark.text-viewer__mark')?.textContent).toBe(
      'mortality was 12 percent',
    );
    panel.dispose();
  });
});

describe('判定操作', () => {
  test('承認ボタン: AI 値で accept を確定し、チップとハイライト色が更新される', async () => {
    const { panel, onDecision } = await createPanel();
    cellEl(panel.root, KEY_TOTAL)
      ?.querySelector<HTMLButtonElement>('.verify__action--accept')
      ?.click();
    expect(onDecision).toHaveBeenCalledWith({
      decidedAt: 't1',
      decidedBy: ME,
      studyId: 'study-1',
      fieldId: 'f-total',
      entityKey: '-',
      annotator: ME,
      annotatorType: 'human_with_ai',
      schemaVersion: 1,
      action: 'accept',
      value: '12',
      note: null,
      seenEvidenceIds: ['ev-1'],
      seenAiValue: '12',
    });
    expect(chipOf(panel.root, KEY_TOTAL)).toBe('承認');
    // ハイライトが verified （緑）へ変わる
    expect(
      panel.root.querySelector('.pdf-viewer__hl--verified'),
    ).not.toBeNull();
    panel.dispose();
  });

  test('AI が未報告と主張する値の承認は NR で確定する', async () => {
    const { panel, onDecision } = await createPanel({
      evidence: [
        makeEvidence({ notReported: true, value: null, quote: null, anchorStatus: null }),
      ],
    });
    cellEl(panel.root, KEY_TOTAL)
      ?.querySelector<HTMLButtonElement>('.verify__action--accept')
      ?.click();
    expect(onDecision).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'accept', value: 'NR' }),
    );
    panel.dispose();
  });

  test('キーボード: a で次の未判定セルへ自動遷移し、n は遷移先セルに効く', async () => {
    const { panel, onDecision } = await createPanel();
    pressKey('z'); // 履歴なし → 無害
    expect(onDecision).not.toHaveBeenCalled();
    // 先頭 f-total を accept → 次の未判定 f-country へフォーカスが移る（j キー不要）
    pressKey('a');
    expect(onDecision).toHaveBeenLastCalledWith(
      expect.objectContaining({ fieldId: 'f-total', action: 'accept', value: '12' }),
    );
    expect(cellEl(panel.root, KEY_COUNTRY)?.classList.contains('verify__cell--focused')).toBe(true);
    // n は遷移先の f-country に効く
    pressKey('n');
    expect(onDecision).toHaveBeenLastCalledWith(
      expect.objectContaining({ fieldId: 'f-country', action: 'not_reported', value: 'NR', seenEvidenceIds: ['ev-2'], seenAiValue: 'Japan' }),
    );
    panel.dispose();
  });

  test('単一セルタブ: 全セル判定済みなら留まり、undo は同じセルで前の値へ戻す', async () => {
    const { panel, onDecision } = await createPanel();
    // arm タブ（単一セル f-arm-n。群構成は確定済み）へ切替
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[1]?.click();
    expect(cellEl(panel.root, KEY_ARM)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('a'); // accept → 他に未判定セルなし → 留まる
    expect(onDecision).toHaveBeenLastCalledWith(
      expect.objectContaining({ fieldId: 'f-arm-n', action: 'accept', value: '50' }),
    );
    expect(cellEl(panel.root, KEY_ARM)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('n'); // not_reported → 留まる
    expect(cellEl(panel.root, KEY_ARM)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('z'); // undo → accept の値 '50' へ戻す・留まる
    expect(onDecision).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'undo', value: '50', seenEvidenceIds: ['ev-3'], seenAiValue: '50' }),
    );
    expect(chipOf(panel.root, KEY_ARM)).toBe('承認');
    expect(cellEl(panel.root, KEY_ARM)?.classList.contains('verify__cell--focused')).toBe(true);
    panel.dispose();
  });

  test('AI 抽出なしセルでは a が無害（評拠なしの accept 不可）', async () => {
    const { panel, onDecision } = await createPanel();
    pressKey('j');
    pressKey('j'); // f-blank（Evidence なし）へ
    expect(
      cellEl(panel.root, KEY_BLANK)?.classList.contains('verify__cell--focused'),
    ).toBe(true);
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('e で編集を開始し、入力へフォーカス・Enter で確定（空入力は null）', async () => {
    const { panel, onDecision } = await createPanel();
    pressKey('e');
    const input = panel.root.querySelector<HTMLInputElement>('.verify__edit-input');
    expect(document.activeElement).toBe(input);
    expect(input?.value).toBe('12');
    // 編集中は判定キーが発火しない（入力ガード + editing ガード）
    input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    input!.value = '  15  ';
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onDecision).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'edit', value: '15', seenEvidenceIds: ['ev-1'], seenAiValue: '12' }),
    );
    expect(chipOf(panel.root, KEY_TOTAL)).toBe('修正');
    panel.dispose();
  });

  test('x で棄却入力を開き、空のまま確定すると value は null', async () => {
    const { panel, onDecision } = await createPanel();
    pressKey('x');
    const input = panel.root.querySelector<HTMLInputElement>('.verify__edit-input');
    expect(input?.value).toBe('');
    panel.root.querySelector<HTMLButtonElement>('.verify__edit-confirm')?.click();
    expect(onDecision).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'reject', value: null, seenEvidenceIds: ['ev-1'], seenAiValue: '12' }),
    );
    panel.dispose();
  });

  test('編集の Escape キャンセルで判定ボタンへ戻る', async () => {
    const { panel, onDecision } = await createPanel();
    pressKey('e');
    panel.root
      .querySelector<HTMLInputElement>('.verify__edit-input')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel.root.querySelector('.verify__edit-input')).toBeNull();
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });
});

describe('フォーカス移動と双方向ジャンプ', () => {
  test('j / k / 矢印キーで項目を移動し、端でクランプする', async () => {
    const { panel } = await createPanel();
    pressKey('k'); // 先頭でクランプ
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('j');
    expect(cellEl(panel.root, KEY_COUNTRY)?.classList.contains('verify__cell--focused')).toBe(
      true,
    );
    pressKey('ArrowDown');
    pressKey('ArrowDown'); // 末尾でクランプ
    expect(cellEl(panel.root, KEY_BLANK)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('ArrowUp');
    expect(cellEl(panel.root, KEY_COUNTRY)?.classList.contains('verify__cell--focused')).toBe(
      true,
    );
    panel.dispose();
  });

  test('f で現在項目のハイライトへ PDF がスクロールする', async () => {
    const { panel } = await createPanel();
    const indicator = panel.root.querySelector('.pdf-viewer__page-indicator');
    // 複数一致の切替: 2 箇所目（page 2）へ
    const cycle = cellEl(panel.root, KEY_TOTAL)?.querySelector<HTMLButtonElement>(
      '.verify__quote-cycle',
    );
    expect(cycle?.textContent).toBe('他 1 箇所に一致（1 / 2）');
    cycle?.click();
    expect(indicator?.textContent).toBe('2 / 2 ページ');
    expect(
      cellEl(panel.root, KEY_TOTAL)?.querySelector('.verify__quote-cycle')?.textContent,
    ).toBe('他 1 箇所に一致（2 / 2）');
    // f で選択中の出現（page 2）へ
    panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__prev')?.click();
    expect(indicator?.textContent).toBe('1 / 2 ページ');
    pressKey('f');
    expect(indicator?.textContent).toBe('2 / 2 ページ');
    panel.dispose();
  });

  test('ハイライトクリックで対応セルへフォーカス（同一タブは再構築なし）', async () => {
    const { panel } = await createPanel();
    pressKey('j'); // f-country へ
    const rect = panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__hl');
    rect?.click(); // f-total のハイライト
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    // 同じセルの再クリックは何もしない（早期 return）
    panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__hl')?.click();
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    panel.dispose();
  });

  test('別タブのハイライトクリックでタブが切り替わる（scrollIntoView があれば呼ぶ）', async () => {
    const scrollIntoView = jest.fn();
    (HTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView =
      scrollIntoView;
    try {
      const { panel } = await createPanel();
      // page 2 の arm ハイライトを表示してクリック
      panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__next')?.click();
      const rects = panel.root.querySelectorAll<HTMLButtonElement>('.pdf-viewer__hl');
      const armRect = [...rects].find(
        (node) => node.getAttribute('aria-label') === '根拠: 群の N',
      );
      armRect?.click();
      expect(
        panel.root.querySelector('.verify__tab--active')?.textContent,
      ).toBe('群（arm）');
      expect(cellEl(panel.root, KEY_ARM)?.classList.contains('verify__cell--focused')).toBe(true);
      expect(scrollIntoView).toHaveBeenCalled();
      panel.dispose();
    } finally {
      delete (HTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  test('セル DOM への直接フォーカス（focusin）でパネルのフォーカスが移る', async () => {
    const { panel } = await createPanel();
    cellEl(panel.root, KEY_COUNTRY)?.focus();
    expect(cellEl(panel.root, KEY_COUNTRY)?.classList.contains('verify__cell--focused')).toBe(
      true,
    );
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(false);
    panel.dispose();
  });

  test('arm Evidence が無くても確定 arm から空セルを作る', async () => {
    const { panel, onDecision } = await createPanel({
      evidence: [makeEvidence()],
    });
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[1]?.click();
    expect(panel.root.querySelector('.verify__empty')).toBeNull();
    expect(panel.root.querySelector('.verify__ai--none')?.textContent).toContain('AI 抽出なし');
    expect(cellEl(panel.root, KEY_ARM)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('a'); // Evidence なしなので accept は無害
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('タブの手動切替は最初の未判定セルへフォーカスし直す', async () => {
    const { panel } = await createPanel();
    const tabs = panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab');
    tabs[1]?.click();
    expect(panel.root.querySelector('.verify__tab--active')?.textContent).toBe('群（arm）');
    expect(cellEl(panel.root, KEY_ARM)?.classList.contains('verify__cell--focused')).toBe(true);
    panel.dispose();
  });

  test('セルに対応しないハイライト（entity_key 不正）は無視される', async () => {
    const { panel } = await createPanel({
      evidence: [
        ...EVIDENCE,
        makeEvidence({
          evidenceId: 'ev-ghost',
          fieldId: 'f-ghost',
          entityKey: 'broken key',
          quote: 'intro',
          page: 1,
        }),
      ],
    });
    const ghost = [...panel.root.querySelectorAll<HTMLButtonElement>('.pdf-viewer__hl')].find(
      (node) => node.getAttribute('aria-label') === '根拠: f-ghost',
    );
    expect(ghost).toBeDefined();
    ghost?.click(); // tabOfCell が null → フォーカスは動かない
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    panel.dispose();
  });

  test('anchor failed の「本文内を検索」は quote をビューア検索へ投入する', async () => {
    const { panel } = await createPanel();
    cellEl(panel.root, KEY_COUNTRY)
      ?.querySelector<HTMLButtonElement>('.verify__quote-search')
      ?.click();
    expect(
      panel.root.querySelector<HTMLInputElement>('.pdf-viewer__search-input')?.value,
    ).toBe('nowhere to be found');
    expect(panel.root.querySelector('.pdf-viewer__search-status')?.textContent).toBe(
      '一致する本文が見つかりません',
    );
    panel.dispose();
  });

  test('ハイライト色: low confidence は橙、判定済みは緑', async () => {
    const { panel } = await createPanel({ decisions: [makeDecision({ fieldId: 'f-arm-n', entityKey: 'arm:1', value: '50' })] });
    panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__next')?.click();
    // arm セルは判定済み → verified が優先される
    expect(panel.root.querySelector('.pdf-viewer__hl--verified')).not.toBeNull();
    panel.dispose();
  });

  test('未判定 + low confidence のハイライトは橙になる', async () => {
    const { panel } = await createPanel();
    panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__next')?.click();
    expect(panel.root.querySelector('.pdf-viewer__hl--low')).not.toBeNull();
    panel.dispose();
  });
});

describe('自動遷移・初期フォーカス・スクロール保持（UX 改善）', () => {
  test('初期フォーカスは最初の未判定セル（判定済みセルをスキップ）', async () => {
    const { panel } = await createPanel({
      decisions: [makeDecision({ fieldId: 'f-total', value: '12' })], // f-total 承認済み
    });
    expect(cellEl(panel.root, KEY_COUNTRY)?.classList.contains('verify__cell--focused')).toBe(true);
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(false);
    panel.dispose();
  });

  test('判定後は判定済みセルをスキップして次の未判定セルへ遷移する', async () => {
    const { panel } = await createPanel({
      decisions: [makeDecision({ fieldId: 'f-country', value: 'Japan' })], // f-country 承認済み
    });
    // 初期フォーカス = 未判定の先頭 f-total
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('a'); // f-total を accept → f-country（判定済み）をスキップして f-blank へ
    expect(cellEl(panel.root, KEY_BLANK)?.classList.contains('verify__cell--focused')).toBe(true);
    panel.dispose();
  });

  test('undo は他に未判定セルがあっても同じセルに留まる（取り消し直後の再判定用）', async () => {
    const { panel } = await createPanel({
      decisions: [makeDecision({ fieldId: 'f-total', value: '12' })], // f-total 承認済み → 判定済みブロック
    });
    // 初期フォーカスは f-country。判定済み f-total は下部ブロックにあり j × 2 で到達（展開される）
    pressKey('j');
    pressKey('j');
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('z'); // undo f-total → 未判定 f-country / f-blank があっても f-total に留まる
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    panel.dispose();
  });

  test('右ペインと text ビューのラッパーはストア再描画をまたぐ位置復元の対象（issue #192）', async () => {
    const { panel } = await createPanel();
    expect(
      panel.root.querySelector('.verify__pane--form')?.hasAttribute('data-preserve-scroll'),
    ).toBe(true);
    expect(
      panel.root.querySelector('.verify__text-body')?.hasAttribute('data-preserve-scroll'),
    ).toBe(true);
    panel.dispose();
  });

  test('refreshForm はスクロール位置を保持する（判定後に先頭へ飛ばない）', async () => {
    const { panel } = await createPanel();
    const formPane = panel.root.querySelector<HTMLElement>('.verify__pane--form')!;
    let scrollTop = 0;
    Object.defineProperty(formPane, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    formPane.scrollTop = 120; // ユーザーが下方へスクロール
    pressKey('a'); // 判定で refreshForm が走ってもスクロール位置は維持される
    expect(formPane.scrollTop).toBe(120);
    panel.dispose();
  });

  test('判定の自動送りと初期表示は横位置を保ち、縦スクロールを妨げない', async () => {
    const { panel } = await createPanel();
    const formPane = panel.root.querySelector<HTMLElement>('.verify__pane--form')!;
    const page = document.documentElement;
    const originalLeft = page.scrollLeft;
    cellEl(panel.root, KEY_TOTAL)?.focus();
    const focus = jest.spyOn(HTMLElement.prototype, 'focus');
    const scrollIntoView = jest.fn(() => {
      page.scrollLeft = 264;
      formPane.scrollLeft = 26;
      page.scrollTop = 80;
      formPane.scrollTop = 160;
    });
    (HTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = scrollIntoView;
    try {
      page.scrollLeft = 12;
      formPane.scrollLeft = 7;
      pressKey('a');
      expect(document.activeElement).toBe(cellEl(panel.root, KEY_COUNTRY));
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(page.scrollLeft).toBe(12);
      expect(formPane.scrollLeft).toBe(7);
      expect(page.scrollTop).toBe(80);
      expect(formPane.scrollTop).toBe(160);
      // 再描画のフォーカス復元はスクロールより先、自動送りはその後にフォーカスする。
      expect(focus.mock.invocationCallOrder[0]).toBeLessThan(scrollIntoView.mock.invocationCallOrder[0]!);
      expect(focus.mock.invocationCallOrder[1]).toBeGreaterThan(scrollIntoView.mock.invocationCallOrder[1]!);
      focus.mockClear();
      panel.scrollFocusedIntoView();
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
      expect(page.scrollLeft).toBe(12);
      expect(formPane.scrollLeft).toBe(7);
      expect(focus).not.toHaveBeenCalled();
      pressKey('e');
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(document.activeElement).toBe(formPane.querySelector('.verify__edit-input'));
    } finally {
      focus.mockRestore();
      delete (HTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
      page.scrollLeft = originalLeft;
      page.scrollTop = 0;
      panel.dispose();
    }
  });

  test('判定後の自動遷移で遷移先セルへ scrollIntoView + フォーカスする', async () => {
    const scrollIntoView = jest.fn();
    (HTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView =
      scrollIntoView;
    try {
      const { panel } = await createPanel();
      cellEl(panel.root, KEY_TOTAL)?.focus(); // f-total にフォーカス
      pressKey('a'); // accept → f-country へ自動遷移
      expect(document.activeElement).toBe(cellEl(panel.root, KEY_COUNTRY));
      expect(scrollIntoView).toHaveBeenCalled();
      panel.dispose();
    } finally {
      delete (HTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });
});

describe('判定済みブロック（未判定を上・判定済みを下部へ）', () => {
  test('直近判定は元の位置に残り、次の判定で判定済みブロックへ移る', async () => {
    const { panel } = await createPanel();
    pressKey('a'); // f-total accept → 直近判定として元の位置に残る
    expect(panel.root.querySelector('.verify__group--decided')).toBeNull();
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--decided')).toBe(false);
    // f-country は引用が本文で見つからないため、1 回目の accept は警告だけ（issue #381）
    pressKey('a');
    expect(panel.root.querySelector('.verify__group--decided')).toBeNull();
    expect(panel.root.querySelector('.verify__unanchored-warning')).not.toBeNull();
    pressKey('a'); // f-country accept → f-total が判定済みブロックのコンパクト行へ
    expect(panel.root.querySelector('.verify__group--decided')).not.toBeNull();
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--decided')).toBe(true);
    expect(cellEl(panel.root, KEY_COUNTRY)?.classList.contains('verify__cell--decided')).toBe(
      false,
    );
    panel.dispose();
  });

  test('コンパクト行クリックで展開し、「たたむ」でコンパクトへ戻る', async () => {
    const { panel } = await createPanel({
      decisions: [makeDecision({ fieldId: 'f-total', value: '12' })],
    });
    const row = cellEl(panel.root, KEY_TOTAL);
    expect(row?.classList.contains('verify__cell--decided')).toBe(true);
    row?.click();
    const expanded = cellEl(panel.root, KEY_TOTAL);
    expect(expanded?.classList.contains('verify__cell--decided')).toBe(false);
    expect(expanded?.querySelector('.verify__actions')).not.toBeNull();
    expect(expanded?.classList.contains('verify__cell--focused')).toBe(true);
    expanded?.querySelector<HTMLButtonElement>('.verify__decided-collapse')?.click();
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--decided')).toBe(true);
    panel.dispose();
  });

  test('ハイライトクリックで判定済みセルへ着地すると展開される（同一タブ）', async () => {
    const { panel } = await createPanel({
      decisions: [makeDecision({ fieldId: 'f-total', value: '12' })],
    });
    // 初期フォーカスは f-country。page 1 の f-total ハイライトをクリック
    panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__hl')?.click();
    const expanded = cellEl(panel.root, KEY_TOTAL);
    expect(expanded?.classList.contains('verify__cell--focused')).toBe(true);
    expect(expanded?.querySelector('.verify__actions')).not.toBeNull();
    panel.dispose();
  });

  test('別タブの判定済みセルへのハイライトクリックはタブ切替 + 展開になる', async () => {
    const { panel } = await createPanel({
      decisions: [makeDecision({ fieldId: 'f-arm-n', entityKey: 'arm:1', value: '50' })],
    });
    panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__next')?.click();
    const armRect = [...panel.root.querySelectorAll<HTMLButtonElement>('.pdf-viewer__hl')].find(
      (node) => node.getAttribute('aria-label') === '根拠: 群の N',
    );
    armRect?.click();
    expect(panel.root.querySelector('.verify__tab--active')?.textContent).toBe('群（arm）');
    const expanded = cellEl(panel.root, KEY_ARM);
    expect(expanded?.classList.contains('verify__cell--decided')).toBe(false);
    expect(expanded?.querySelector('.verify__actions')).not.toBeNull();
    panel.dispose();
  });
});

describe('キーボードガード', () => {
  test('修飾キー付き・入力フィールド・未知キーは無視する', async () => {
    const { panel, onDecision } = await createPanel();
    pressKey('a', { ctrlKey: true });
    pressKey('a', { metaKey: true });
    pressKey('a', { altKey: true });
    pressKey('a', { shiftKey: true });
    pressKey('q');
    const search = panel.root.querySelector<HTMLInputElement>('.pdf-viewer__search-input');
    search?.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('DOM から切り離された（別ルート表示中の）パネルは反応しない', async () => {
    const { panel, onDecision } = await createPanel();
    document.body.replaceChildren(); // 切り離し（dispose はしない）
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('dispose 後は反応しない', async () => {
    const { panel, onDecision } = await createPanel();
    panel.dispose();
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
  });

  test('undo のフォーカス復元: フォーム内フォーカス時は同じセルへ戻す', async () => {
    const { panel, onDecision } = await createPanel({
      decisions: [makeDecision({ fieldId: 'f-total', value: '12' })], // f-total 承認済み（undo 可能）
    });
    // 初期フォーカスは未判定の f-country。j × 2 で判定済みブロックの f-total へ移動しフォーカス
    pressKey('j');
    pressKey('j');
    expect((document.activeElement as HTMLElement | null)?.dataset['cellKey']).toBe(KEY_TOTAL);
    pressKey('z'); // undo f-total（同セルに留まる）→ hadFocus true でフォーカス復元
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'undo' }));
    expect((document.activeElement as HTMLElement | null)?.dataset['cellKey']).toBe(KEY_TOTAL);
    panel.dispose();
  });

  test('undo のフォーカス復元: body にフォーカスがなければ奪わない', async () => {
    const { panel, onDecision } = await createPanel({
      decisions: [
        makeDecision({ fieldId: 'f-total', value: '12' }),
        makeDecision({ fieldId: 'f-country', value: 'Japan' }),
        makeDecision({ fieldId: 'f-blank', value: 'RCT' }),
      ],
    });
    // 全 study セル判定済み → 初期フォーカスは先頭 f-total（DOM フォーカスは未設定 = body）
    expect(document.activeElement).toBe(document.body);
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('z'); // undo f-total → 留まる・body のまま（フォーカスを奪わない）
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'undo' }));
    expect(document.activeElement).toBe(document.body);
    panel.dispose();
  });

  test('now 未指定でも ISO 時刻で判定を作る', async () => {
    const onDecision = jest.fn();
    const panel = createVerificationPanel({ data: makeData(), onDecision, renderPage, layoutMode: 'list' });
    document.body.replaceChildren(panel.root);
    pressKey('a');
    const decision = onDecision.mock.calls[0]?.[0] as Decision;
    expect(decision.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    panel.dispose();
  });
});

describe('群構成の確定ゲート（arm 未確定時。ui-states.md §3 `#/verify`）', () => {
  test.each([
    ['ja', 'human_with_ai', '全体'],
    ['en', 'human_independent', 'All participants'],
  ] as const)('%s / %s: 0 群から単群確定し、アウトカムを開いて改訂できる', async (language, annotatorType, name) => {
    setUiLanguage(language);
    try {
      const onArmConfirm = jest.fn();
      const fields = [...FIELDS, makeField({ fieldId: 'f-outcome', entityLevel: 'outcome_result' })];
      const { panel } = await createPanel({ armStructure: null, fields, evidence: [], annotatorType }, { onArmConfirm });
      expect(panel.root.querySelectorAll('.verify__arm-row')).toHaveLength(0);
      const outcomeTab = () => panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[2]!;
      expect(outcomeTab().disabled).toBe(true);
      panel.root.querySelector<HTMLButtonElement>('#verify-arm-confirm-single')!.click();
      expect(onArmConfirm).toHaveBeenLastCalledWith([{ armKey: 'arm:1', armName: name }]);
      expect(panel.root.querySelector('.verify__arm-summary')?.textContent).toContain(name);
      expect(outcomeTab().disabled).toBe(false);
      expect(outcomeTab().hasAttribute('aria-describedby')).toBe(false);
      expect(outcomeTab().title).toBe('');
      outcomeTab().click();
      expect(outcomeTab().getAttribute('aria-selected')).toBe('true');
      panel.root.querySelector<HTMLButtonElement>('#verify-arm-revise')!.click();
      const input = panel.root.querySelector<HTMLInputElement>('.verify__arm-name')!;
      expect(input.value).toBe(name);
      input.value = '調査対象者';
      input.dispatchEvent(new Event('change'));
      panel.root.querySelector<HTMLButtonElement>('.verify__arm-add')!.click();
      const added = panel.root.querySelectorAll<HTMLInputElement>('.verify__arm-name')[1]!;
      added.value = '追加群';
      added.dispatchEvent(new Event('change'));
      panel.root.querySelector<HTMLButtonElement>('#verify-arm-confirm')!.click();
      expect(onArmConfirm).toHaveBeenLastCalledWith([
        { armKey: 'arm:1', armName: '調査対象者' }, { armKey: 'arm:2', armName: '追加群' },
      ]);
      panel.dispose();
    } finally {
      setUiLanguage('ja');
    }
  });

  test('未確定: arm タブがディムされ、AI ドラフトを初期値にした編集カードが出る', async () => {
    const { panel } = await createPanel({ armStructure: null });
    const tabs = panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab');
    expect(tabs[1]?.disabled).toBe(true);
    const input = panel.root.querySelector<HTMLInputElement>('.verify__arm-name');
    // arm 名フィールド（name / label）が無いスキーマは表示ラベルが初期値
    expect(input?.value).toBe('群 1');
    panel.dispose();
  });

  test('arm 名フィールドがあるスキーマは Evidence の値を初期値にする', async () => {
    const nameField = makeField({
      fieldId: 'f-arm-name',
      fieldIndex: 5,
      fieldName: 'arm_name',
      fieldLabel: '群の名称',
      entityLevel: 'arm',
    });
    const { panel } = await createPanel({
      armStructure: null,
      fields: [...FIELDS, nameField],
      evidence: [
        ...EVIDENCE,
        makeEvidence({
          quoteTheme: null,
          quoteSeq: null,
          section: null,
          evidenceId: 'ev-name',
          fieldId: 'f-arm-name',
          entityKey: 'arm:1',
          value: 'アスピリン群',
          quote: null,
          anchorStatus: null,
        }),
      ],
    });
    expect(panel.root.querySelector<HTMLInputElement>('.verify__arm-name')?.value).toBe(
      'アスピリン群',
    );
    panel.dispose();
  });

  test('確定フローの楽観反映: 名称編集 → 確定でタブが有効になり onArmConfirm が呼ばれる', async () => {
    const onArmConfirm = jest.fn();
    const { panel } = await createPanel({ armStructure: null }, { onArmConfirm });
    const input = panel.root.querySelector<HTMLInputElement>('.verify__arm-name');
    input!.value = '  介入群  ';
    input!.dispatchEvent(new Event('change'));
    panel.root.querySelector<HTMLButtonElement>('#verify-arm-confirm')?.click();
    expect(onArmConfirm).toHaveBeenCalledWith([{ armKey: 'arm:1', armName: '介入群' }]);
    // 楽観反映: カードが要約になり、arm タブが有効化される
    expect(panel.root.querySelector('.verify__arm-summary')?.textContent).toContain(
      '群構成: 1 群（version 1）',
    );
    expect(panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[1]?.disabled).toBe(
      false,
    );
    panel.dispose();
  });

  test('行の追加は次の arm:n を採番し、名称が空のままの確定はエラー', async () => {
    const onArmConfirm = jest.fn();
    const { panel } = await createPanel({ armStructure: null }, { onArmConfirm });
    panel.root.querySelector<HTMLButtonElement>('.verify__arm-add')?.click();
    const keys = [...panel.root.querySelectorAll('.verify__arm-key')].map(
      (node) => node.textContent,
    );
    expect(keys).toEqual(['arm:1', 'arm:2']);
    panel.root.querySelector<HTMLButtonElement>('#verify-arm-confirm')?.click();
    expect(onArmConfirm).not.toHaveBeenCalled();
    expect(panel.root.querySelector('#verify-arm-error')?.textContent).toContain('名称が空の群');
    panel.dispose();
  });

  test('全行削除しての確定は「少なくとも 1 つ」エラー。存在しない行の名称変更は無害', async () => {
    const onArmConfirm = jest.fn();
    const { panel } = await createPanel(
      { armStructure: null, evidence: [makeEvidence()] }, // arm Evidence なし → ドラフト 0 行
      { onArmConfirm },
    );
    panel.root.querySelector<HTMLButtonElement>('#verify-arm-confirm')?.click();
    expect(onArmConfirm).not.toHaveBeenCalled();
    expect(panel.root.querySelector('#verify-arm-error')?.textContent).toContain(
      '少なくとも 1 つの群が必要です',
    );
    // ドラフト 0 行からの追加は arm:1 になる
    panel.root.querySelector<HTMLButtonElement>('.verify__arm-add')?.click();
    expect(panel.root.querySelector('.verify__arm-key')?.textContent).toBe('arm:1');
    panel.dispose();
  });

  test('非数値の arm キーは追加時の採番で数えない（arm:1 から振る）', async () => {
    const { panel } = await createPanel({
      armStructure: null,
      evidence: [
        makeEvidence({
          quoteTheme: null,
          quoteSeq: null,
          section: null,
          evidenceId: 'ev-named',
          fieldId: 'f-arm-n',
          entityKey: 'arm:intervention',
          quote: null,
          anchorStatus: null,
        }),
      ],
    });
    panel.root.querySelector<HTMLButtonElement>('.verify__arm-add')?.click();
    const keys = [...panel.root.querySelectorAll('.verify__arm-key')].map(
      (node) => node.textContent,
    );
    expect(keys).toEqual(['arm:intervention', 'arm:1']);
    panel.dispose();
  });

  test('outcome キーの arm 参照からもドラフトを集める（削除ボタンの行詰めも確認）', async () => {
    const { panel } = await createPanel({
      armStructure: null,
      evidence: [
        makeEvidence({
          quoteTheme: null,
          quoteSeq: null,
          section: null,
          evidenceId: 'ev-out',
          fieldId: 'f-arm-n',
          entityKey: 'outcome:mortality|arm:2|time:30d',
          quote: null,
          anchorStatus: null,
        }),
        ...EVIDENCE,
      ],
    });
    const keys = () =>
      [...panel.root.querySelectorAll('.verify__arm-key')].map((node) => node.textContent);
    expect(keys()).toEqual(['arm:1', 'arm:2']);
    panel.root.querySelector<HTMLButtonElement>('.verify__arm-remove')?.click();
    expect(keys()).toEqual(['arm:2']);
    panel.dispose();
  });

  test('未確定のロック中: arm セルへのハイライトクリックとキーボードのタブ内クランプ', async () => {
    const { panel, onDecision } = await createPanel({ armStructure: null });
    // page 2 の arm ハイライトをクリックしてもロック中タブへは移らない
    panel.root.querySelector<HTMLButtonElement>('.pdf-viewer__next')?.click();
    const armRect = [...panel.root.querySelectorAll<HTMLButtonElement>('.pdf-viewer__hl')].find(
      (node) => node.getAttribute('aria-label') === '根拠: 群の N',
    );
    armRect?.click();
    expect(panel.root.querySelector('.verify__tab--active')?.textContent).toBe('Study');
    // study タブの判定操作は通常どおり有効
    pressKey('a');
    expect(onDecision).toHaveBeenCalledTimes(1);
    panel.dispose();
  });

  test('rob_domain タブは arm 未確定でもロックされず判定できる（群構成に依存しない）', async () => {
    const robField = makeField({
      fieldId: 'f-rob',
      fieldIndex: 5,
      section: 'risk_of_bias',
      fieldName: 'rob2_judgement',
      fieldLabel: 'RoB 2 判定（ドメイン別）',
      entityLevel: 'rob_domain',
      dataType: 'enum',
      allowedValues: 'low|some_concerns|high',
    });
    const { panel, onDecision } = await createPanel({
      armStructure: null,
      fields: [...FIELDS, robField],
      evidence: [
        ...EVIDENCE,
        makeEvidence({
          quoteTheme: null,
          quoteSeq: null,
          section: null,
          evidenceId: 'ev-rob',
          fieldId: 'f-rob',
          entityKey: 'rob:d1_randomization',
          value: 'low',
          quote: null,
          anchorStatus: null,
        }),
      ],
    });
    const tabs = [...panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')];
    expect(tabs.find((tab) => tab.textContent === '群（arm）')?.disabled).toBe(true);
    const robTab = tabs.find((tab) => tab.textContent === 'RoB');
    expect(robTab?.disabled).toBe(false);
    robTab?.click();
    // ドメインごとのインスタンスグループが描画され、ロック案内は出ない
    expect(panel.root.querySelector('.verify__group-heading')?.textContent).toBe(
      'RoB: d1_randomization',
    );
    expect(panel.root.querySelector('.verify__locked-note')).toBeNull();
    // 判定操作も通常どおり通る
    pressKey('a');
    expect(onDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        fieldId: 'f-rob',
        entityKey: 'rob:d1_randomization',
        action: 'accept',
      }),
    );
    panel.dispose();
  });

  test('study 項目なしスキーマは初期表示から確定案内になり、キー操作は無害', async () => {
    const armOnly = [
      makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', fieldLabel: '群の N', entityLevel: 'arm' }),
    ];
    const { panel, onDecision } = await createPanel({
      armStructure: null,
      fields: armOnly,
      evidence: [
        makeEvidence({ fieldId: 'f-arm-n', entityKey: 'arm:1', quote: 'n=50 here', page: 2 }),
      ],
    });
    expect(panel.root.querySelector('.verify__locked-note')?.textContent).toBe(
      'まず群構成を確定してください',
    );
    pressKey('j');
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    // 確定するとセルが描画される
    const input = panel.root.querySelector<HTMLInputElement>('.verify__arm-name');
    input!.value = 'A 群';
    input!.dispatchEvent(new Event('change'));
    panel.root.querySelector<HTMLButtonElement>('#verify-arm-confirm')?.click();
    expect(panel.root.querySelector('.verify__locked-note')).toBeNull();
    expect(panel.root.querySelector('.verify__cell')).not.toBeNull();
    panel.dispose();
  });

  test('改訂 → キャンセルで確定内容へ戻る（onArmConfirm は呼ばれない）', async () => {
    const onArmConfirm = jest.fn();
    const { panel } = await createPanel({}, { onArmConfirm });
    panel.root.querySelector<HTMLButtonElement>('#verify-arm-revise')?.click();
    const input = panel.root.querySelector<HTMLInputElement>('.verify__arm-name');
    expect(input?.value).toBe('介入群');
    input!.value = '書き換え';
    input!.dispatchEvent(new Event('change'));
    panel.root.querySelector<HTMLButtonElement>('.verify__arm-cancel')?.click();
    expect(panel.root.querySelector('.verify__arm-summary')?.textContent).toContain('介入群');
    expect(onArmConfirm).not.toHaveBeenCalled();
  });

  test('改訂の確定は version をインクリメントして onArmConfirm を呼ぶ', async () => {
    const onArmConfirm = jest.fn();
    const { panel } = await createPanel({}, { onArmConfirm });
    panel.root.querySelector<HTMLButtonElement>('#verify-arm-revise')?.click();
    panel.root.querySelector<HTMLButtonElement>('#verify-arm-confirm')?.click();
    expect(onArmConfirm).toHaveBeenCalledWith([{ armKey: 'arm:1', armName: '介入群' }]);
    expect(panel.root.querySelector('.verify__arm-summary')?.textContent).toContain('version 2');
    panel.dispose();
  });

  test('群構成が不要なスキーマ（study のみ）ではカードを出さない', async () => {
    const { panel } = await createPanel({
      armStructure: null,
      fields: [makeField()],
      evidence: [makeEvidence()],
    });
    expect(panel.root.querySelector('#verify-arm-card')).toBeNull();
    panel.dispose();
  });
});

describe('outcome_result インスタンス追加', () => {
  const outcomeField = makeField({
    fieldId: 'f-out-event',
    fieldIndex: 5,
    section: 'outcomes',
    fieldName: 'event_count',
    fieldLabel: 'イベント数',
    entityLevel: 'outcome_result',
  });

  async function openOutcomePanel(options: Partial<VerificationPanelOptions> = {}) {
    const onInstanceDeclare = jest.fn();
    const created = await createPanel(
      { fields: [...FIELDS, outcomeField] },
      { onInstanceDeclare, ...options },
    );
    [...created.panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')]
      .find((button) => button.textContent === 'アウトカム')
      ?.click();
    return { ...created, onInstanceDeclare };
  }

  test('アウトカムキーと時点から確定 arm 全体の宣言イベントを作り、空セルを表示する', async () => {
    const { panel, onInstanceDeclare } = await openOutcomePanel();
    expect(panel.root.querySelector('#verify-outcome-add')).not.toBeNull();
    const key = panel.root.querySelector<HTMLInputElement>('#verify-outcome-key');
    const time = panel.root.querySelector<HTMLInputElement>('#verify-outcome-time');
    expect(key?.value).toBe('outcome_1');
    key!.value = 'mortality';
    key!.dispatchEvent(new Event('change'));
    time!.value = '30d';
    time!.dispatchEvent(new Event('change'));
    panel.root.querySelector<HTMLButtonElement>('#verify-outcome-add-button')?.click();

    expect(onInstanceDeclare).toHaveBeenCalledWith([
      expect.objectContaining({
        decidedAt: 't1',
        decidedBy: ME,
        studyId: 'study-1',
        fieldId: '__entity_instance__',
        entityKey: 'outcome:mortality|arm:1|time:30d',
        annotator: ME,
        annotatorType: 'human_with_ai',
        schemaVersion: 1,
        action: 'edit',
        value: 'outcome:mortality|arm:1|time:30d',
        note: 'outcome_instance_declared',
      }),
    ]);
    const cell = cellEl(panel.root, cellKeyOf('f-out-event', 'outcome:mortality|arm:1|time:30d'));
    expect(cell).not.toBeNull();
    expect(cell?.textContent).toContain('AI 抽出なし');
    expect(cell?.classList.contains('verify__cell--focused')).toBe(true);
    expect(panel.root.querySelector<HTMLInputElement>('#verify-outcome-key')?.value).toBe(
      'outcome_1',
    ); // mortality は番号付きではないので次の既定も outcome_1
    panel.dispose();
  });

  test('既存キーとの衝突は保存せずエラー表示する', async () => {
    const { panel, onInstanceDeclare } = await openOutcomePanel();
    panel.root.querySelector<HTMLButtonElement>('#verify-outcome-add-button')?.click();
    expect(onInstanceDeclare).toHaveBeenCalledTimes(1);
    const key = panel.root.querySelector<HTMLInputElement>('#verify-outcome-key');
    key!.value = 'outcome_1';
    key!.dispatchEvent(new Event('change'));
    panel.root.querySelector<HTMLButtonElement>('#verify-outcome-add-button')?.click();
    expect(onInstanceDeclare).toHaveBeenCalledTimes(1);
    expect(panel.root.querySelector('#verify-outcome-error')?.textContent).toContain(
      '既に存在します',
    );
    panel.dispose();
  });

  test('不正な entity_key セグメントは保存せずエラー表示する', async () => {
    const { panel, onInstanceDeclare } = await openOutcomePanel();
    const key = panel.root.querySelector<HTMLInputElement>('#verify-outcome-key');
    key!.value = 'bad:key';
    key!.dispatchEvent(new Event('change'));
    panel.root.querySelector<HTMLButtonElement>('#verify-outcome-add-button')?.click();
    expect(onInstanceDeclare).not.toHaveBeenCalled();
    expect(panel.root.querySelector('#verify-outcome-error')?.textContent).toContain('entity_key');
    panel.dispose();
  });

  test('空のアウトカムキーは保存せずエラー表示する', async () => {
    const { panel, onInstanceDeclare } = await openOutcomePanel();
    const key = panel.root.querySelector<HTMLInputElement>('#verify-outcome-key');
    key!.value = '   ';
    key!.dispatchEvent(new Event('change'));
    panel.root.querySelector<HTMLButtonElement>('#verify-outcome-add-button')?.click();
    expect(onInstanceDeclare).not.toHaveBeenCalled();
    expect(panel.root.querySelector('#verify-outcome-error')?.textContent).toContain(
      'アウトカムキー',
    );
    panel.dispose();
  });
});

describe('estimate 別 RoB 評価の宣言（issue #109）', () => {
  const outcomeField = makeField({
    fieldId: 'f-out-event',
    fieldIndex: 5,
    section: 'outcomes',
    fieldName: 'event_count',
    fieldLabel: 'イベント数',
    entityLevel: 'outcome_result',
  });
  const robJudgementField = makeField({
    fieldId: 'f-rob-j',
    fieldIndex: 6,
    section: 'risk_of_bias_rob2',
    fieldName: 'rob2_judgement',
    fieldLabel: 'RoB 2 判定',
    entityLevel: 'rob_domain',
  });
  const robSupportField = makeField({
    fieldId: 'f-rob-s',
    fieldIndex: 7,
    section: 'risk_of_bias_rob2',
    fieldName: 'rob2_support',
    fieldLabel: 'RoB 2 根拠',
    entityLevel: 'rob_domain',
    required: false,
  });
  const robSq11Field = makeField({
    fieldId: 'f-rob-sq11',
    fieldIndex: 8,
    section: 'risk_of_bias_rob2',
    fieldName: 'rob2_sq1_1',
    fieldLabel: 'RoB 2 SQ 1.1',
    entityLevel: 'rob_domain',
    required: false,
  });
  const robSq21Field = makeField({
    fieldId: 'f-rob-sq21',
    fieldIndex: 9,
    section: 'risk_of_bias_rob2',
    fieldName: 'rob2_sq2_1',
    fieldLabel: 'RoB 2 SQ 2.1',
    entityLevel: 'rob_domain',
    required: false,
  });
  const ROB_FIELDS = [
    ...FIELDS,
    outcomeField,
    robJudgementField,
    robSupportField,
    robSq11Field,
    robSq21Field,
  ];
  const outcomeEvidence = makeEvidence({
    evidenceId: 'ev-out',
    fieldId: 'f-out-event',
    entityKey: 'outcome:mortality|arm:1',
    value: '5',
  });
  const robEvidence = makeEvidence({
    evidenceId: 'ev-rob',
    fieldId: 'f-rob-j',
    entityKey: 'rob:d1_randomization',
    value: 'low',
  });
  const ROB_EVIDENCE = [...EVIDENCE, outcomeEvidence, robEvidence];
  const EST_KEY = 'rob:d1_randomization|outcome:mortality|arm:1';

  async function openRobPanel(
    dataOverrides: Parameters<typeof createPanel>[0] = {},
    options: Parameters<typeof createPanel>[1] = {},
  ) {
    const onInstanceDeclare = jest.fn();
    const created = await createPanel(
      { fields: ROB_FIELDS, evidence: ROB_EVIDENCE, ...dataOverrides },
      { onInstanceDeclare, ...options },
    );
    [...created.panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')]
      .find((button) => button.textContent === 'RoB')
      ?.click();
    return { ...created, onInstanceDeclare };
  }

  test('rob タブの宣言フォームから追加すると、宣言イベント + 当該ドメインだけの空セル群 + 見出し注記が出る', async () => {
    const { panel, onInstanceDeclare } = await openRobPanel();
    expect(panel.root.querySelector('#verify-rob-est-add')).not.toBeNull();
    const key = panel.root.querySelector<HTMLSelectElement>('#verify-rob-est-key');
    const domain = panel.root.querySelector<HTMLSelectElement>('#verify-rob-est-domain');
    expect([...key!.options].map((option) => option.value)).toEqual(['outcome:mortality|arm:1']);
    expect([...key!.options].map((option) => option.textContent)).toEqual(['mortality / 群 1']);
    // ドメインセレクタはテンプレート行から得た全ドメイン（RoB 2 = D1〜D5 + overall）
    expect(domain!.options).toHaveLength(6);
    expect(domain!.value).toBe('d1_randomization');

    panel.root.querySelector<HTMLButtonElement>('#verify-rob-est-add-button')?.click();
    expect(onInstanceDeclare).toHaveBeenCalledWith([
      expect.objectContaining({
        decidedAt: 't1',
        studyId: 'study-1',
        fieldId: '__entity_instance__',
        entityKey: EST_KEY,
        annotator: ME,
        annotatorType: 'human_with_ai',
        action: 'edit',
        value: EST_KEY,
        note: 'rob_estimate_instance_declared',
      }),
    ]);
    // 空セル: 当該ドメインの判定 + 根拠 + D1 の SQ のみ（他ドメインの SQ セルはばら撒かない）
    const judgementCell = cellEl(panel.root, cellKeyOf('f-rob-j', EST_KEY));
    expect(judgementCell).not.toBeNull();
    expect(judgementCell?.textContent).toContain('AI 抽出なし');
    expect(judgementCell?.classList.contains('verify__cell--focused')).toBe(true);
    expect(cellEl(panel.root, cellKeyOf('f-rob-s', EST_KEY))).not.toBeNull();
    expect(cellEl(panel.root, cellKeyOf('f-rob-sq11', EST_KEY))).not.toBeNull();
    expect(cellEl(panel.root, cellKeyOf('f-rob-sq21', EST_KEY))).toBeNull();
    // base グループの見出しに「共通（全 estimate）」の注記、estimate 別グループはその後ろ
    const headings = [...panel.root.querySelectorAll('.verify__group-heading')].map(
      (node) => node.textContent,
    );
    expect(headings).toContain('RoB: d1_randomization — 共通（全 estimate）');
    expect(headings).toContain('RoB: d1_randomization — mortality / 群 1');
    expect(headings.indexOf('RoB: d1_randomization — 共通（全 estimate）')).toBeLessThan(
      headings.indexOf('RoB: d1_randomization — mortality / 群 1'),
    );
    // 進捗分母に含まれる（base 4 セル + オーバーライド 3 セル）
    expect(panel.root.querySelector('#verify-progress')?.textContent).toContain('判定済み 0 / 7');
    panel.dispose();
  });

  test('既存宣言と重複する組は保存せず role=alert のエラーを出す', async () => {
    const { panel, onInstanceDeclare } = await openRobPanel();
    panel.root.querySelector<HTMLButtonElement>('#verify-rob-est-add-button')?.click();
    expect(onInstanceDeclare).toHaveBeenCalledTimes(1);
    panel.root.querySelector<HTMLButtonElement>('#verify-rob-est-add-button')?.click();
    expect(onInstanceDeclare).toHaveBeenCalledTimes(1);
    const error = panel.root.querySelector('#verify-rob-est-error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.textContent).toContain(`entity_key ${EST_KEY} は既に宣言されています`);
    panel.dispose();
  });

  test('estimate・ドメインの選択が宣言キーへ反映される', async () => {
    const painEvidence = makeEvidence({
      evidenceId: 'ev-out-pain',
      fieldId: 'f-out-event',
      entityKey: 'outcome:pain|arm:1',
      value: '9',
    });
    const { panel, onInstanceDeclare } = await openRobPanel({
      evidence: [...ROB_EVIDENCE, painEvidence],
    });
    const key = panel.root.querySelector<HTMLSelectElement>('#verify-rob-est-key');
    const domain = panel.root.querySelector<HTMLSelectElement>('#verify-rob-est-domain');
    key!.value = 'outcome:pain|arm:1';
    key!.dispatchEvent(new Event('change'));
    domain!.value = 'overall';
    domain!.dispatchEvent(new Event('change'));
    panel.root.querySelector<HTMLButtonElement>('#verify-rob-est-add-button')?.click();
    expect(onInstanceDeclare).toHaveBeenCalledWith([
      expect.objectContaining({ entityKey: 'rob:overall|outcome:pain|arm:1' }),
    ]);
    // 再描画後も選択が保持される（draft が有効なキーの間はそれを使う）
    expect(panel.root.querySelector<HTMLSelectElement>('#verify-rob-est-key')?.value).toBe(
      'outcome:pain|arm:1',
    );
    expect(panel.root.querySelector<HTMLSelectElement>('#verify-rob-est-domain')?.value).toBe(
      'overall',
    );
    panel.dispose();
  });

  test('outcome_result インスタンスが 0 件のときはフォームを出さない', async () => {
    const { panel } = await openRobPanel({ evidence: [...EVIDENCE, robEvidence] });
    expect(panel.root.querySelector('.verify__tab--active')?.textContent).toBe('RoB');
    expect(panel.root.querySelector('#verify-rob-est-add')).toBeNull();
    panel.dispose();
  });

  test('テンプレート由来のドメインが無い（カスタム RoB 項目のみ）ときはフォームを出さない', async () => {
    const customRobField = makeField({
      fieldId: 'f-rob-c',
      fieldIndex: 6,
      section: 'risk_of_bias',
      fieldName: 'myrob_judgement',
      fieldLabel: '独自 RoB 判定',
      entityLevel: 'rob_domain',
    });
    const customEvidence = makeEvidence({
      evidenceId: 'ev-rob-c',
      fieldId: 'f-rob-c',
      entityKey: 'rob:custom_domain',
      value: 'low',
    });
    const { panel } = await openRobPanel({
      fields: [...FIELDS, outcomeField, customRobField],
      evidence: [...EVIDENCE, outcomeEvidence, customEvidence],
    });
    expect(panel.root.querySelector('#verify-rob-est-add')).toBeNull();
    panel.dispose();
  });

  test('独立入力モードでも宣言フォームと手入力セルが機能する（AI 情報は見せない）', async () => {
    const { panel, onInstanceDeclare } = await openRobPanel({
      annotatorType: 'human_independent',
    });
    expect(panel.root.querySelector('#verify-rob-est-add')).not.toBeNull();
    panel.root.querySelector<HTMLButtonElement>('#verify-rob-est-add-button')?.click();
    expect(onInstanceDeclare).toHaveBeenCalledWith([
      expect.objectContaining({ entityKey: EST_KEY, annotatorType: 'human_independent' }),
    ]);
    const judgementCell = cellEl(panel.root, cellKeyOf('f-rob-j', EST_KEY));
    expect(judgementCell).not.toBeNull();
    // 独立入力モードのセルカード: AI 抽出関連の表示を持たず抽出指示のみ
    expect(judgementCell?.querySelector('.verify__ai')).toBeNull();
    expect(judgementCell?.querySelector('.verify__instruction')).not.toBeNull();
    panel.dispose();
  });
});

describe('独立入力モード（design §5.2。annotatorType = human_independent の panelMode）', () => {
  test('Evidence quote・AI 値・ハイライトを描画せず、代わりに抽出指示を出す（evidence があっても隠す）', async () => {
    const { panel } = await createPanel({ annotatorType: 'human_independent' });
    // evidence は既定（EVIDENCE）のままだが、mode ゲートにより一切表示されない（防御的な検証）
    expect(panel.root.querySelector('.verify__quote')).toBeNull();
    expect(panel.root.querySelector('.verify__ai')).toBeNull();
    expect(panel.root.querySelector('.verify__ai--none')).toBeNull();
    expect(cellEl(panel.root, KEY_TOTAL)?.querySelector('.verify__instruction')?.textContent).toBe(
      '総 N を抽出',
    );
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(0);
    panel.dispose();
  });

  test('操作は入力 (e) / 未報告 (n) / 戻す (z) と要相談 (q) のみで、承認・棄却ボタンは出さない', async () => {
    const { panel } = await createPanel({ annotatorType: 'human_independent' });
    const actions = [
      ...(cellEl(panel.root, KEY_TOTAL)?.querySelectorAll<HTMLButtonElement>('.verify__action') ?? []),
    ];
    // 要相談 (q) は判定ボタンの列の右端に並ぶ（issue #425。独立入力モードでも付けられる）
    expect(actions.map((button) => button.textContent)).toEqual(['入力 (e)', '未報告 (n)', '戻す (z)', '要相談 (q)']);
    expect(cellEl(panel.root, KEY_TOTAL)?.querySelector('.verify__action--accept')).toBeNull();
    expect(cellEl(panel.root, KEY_TOTAL)?.querySelector('.verify__action--reject')).toBeNull();
    panel.dispose();
  });

  test('キーボード a / x は無効化され、判定も編集開始も起きない（e / n / z は従来どおり）', async () => {
    const { panel, onDecision } = await createPanel({ annotatorType: 'human_independent' });
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    pressKey('x');
    expect(panel.root.querySelector('.verify__editor')).toBeNull();
    panel.dispose();
  });

  test('入力 (e) は AI 値を初期値にせず空欄から始まり、確定で human_independent の Decision を書く', async () => {
    const { panel, onDecision } = await createPanel({ annotatorType: 'human_independent' });
    cellEl(panel.root, KEY_TOTAL)
      ?.querySelector<HTMLButtonElement>('.verify__action--edit')
      ?.click();
    const input = panel.root.querySelector<HTMLInputElement>('.verify__edit-input');
    // 既定の EVIDENCE は f-total に AI 値 '12' を持つが、独立入力モードでは初期値へ流用しない
    expect(input?.value).toBe('');
    expect(panel.root.querySelector('.verify__edit-confirm')?.textContent).toBe('入力して確定');
    input!.value = '42';
    panel.root.querySelector<HTMLButtonElement>('.verify__edit-confirm')?.click();
    expect(onDecision).toHaveBeenCalledWith(
      expect.objectContaining({ annotatorType: 'human_independent', action: 'edit', value: '42', seenEvidenceIds: [], seenAiValue: '' }),
    );
    pressKey('q');
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({
      action: 'flag_consult', seenEvidenceIds: [], seenAiValue: '',
    }));
    panel.dispose();
  });

  test('未報告 (n) で human_independent の Decision を書く', async () => {
    const { panel, onDecision } = await createPanel({ annotatorType: 'human_independent' });
    cellEl(panel.root, KEY_TOTAL)
      ?.querySelector<HTMLButtonElement>('.verify__action--not-reported')
      ?.click();
    expect(onDecision).toHaveBeenCalledWith(
      expect.objectContaining({ annotatorType: 'human_independent', action: 'not_reported' }),
    );
    panel.dispose();
  });

  test('群構成カードは AI ドラフトではなく空行から始まり、独立モード向けの案内文言になる（design §5.3）', async () => {
    const { panel } = await createPanel({
      annotatorType: 'human_independent',
      fields: FIELDS,
      evidence: [],
      armStructure: null,
    });
    const card = panel.root.querySelector('#verify-arm-card');
    expect(card?.querySelector('.verify__arm-lead')?.textContent).toContain(
      '群を追加して名称・数を自分で確定します',
    );
    expect(card?.querySelectorAll('.verify__arm-row')).toHaveLength(0);
    panel.dispose();
  });
});

describe('createVerificationPanel: フォーカスモード（issue #38）', () => {
  // study タブ: section ごとに 1 ユニット・列は固定 1 つ。ユニット送り（Shift+J/K）・
  // ユニットをまたぐ自動遷移・z の直近判定ターゲットの検証に使う（arm 確認が不要で単純）
  const STUDY_UNIT_FIELDS = [
    makeField({
      fieldId: 'f-sec1',
      fieldIndex: 1,
      section: 'sec1',
      fieldName: 'sec1_value',
      fieldLabel: 'セクション1値',
    }),
    makeField({
      fieldId: 'f-sec2',
      fieldIndex: 2,
      section: 'sec2',
      fieldName: 'sec2_value',
      fieldLabel: 'セクション2値',
    }),
  ];
  const STUDY_UNIT_EVIDENCE = [
    makeEvidence({ evidenceId: 'ev-sec1', fieldId: 'f-sec1', entityKey: '-', value: 'A1', quote: null }),
    makeEvidence({ evidenceId: 'ev-sec2', fieldId: 'f-sec2', entityKey: '-', value: 'B1', quote: null }),
  ];

  // outcome_result タブ: 1 ユニット（pain）× 2 フィールド行 × 2 群列。行・列移動（j/k・h/l）の検証に使う
  const OUTCOME_UNIT_FIELDS = [
    makeField({
      fieldId: 'f-mean',
      fieldIndex: 1,
      section: 'outcomes',
      fieldName: 'outcome_mean',
      fieldLabel: '平均値',
      entityLevel: 'outcome_result',
    }),
    makeField({
      fieldId: 'f-sd',
      fieldIndex: 2,
      section: 'outcomes',
      fieldName: 'outcome_sd',
      fieldLabel: 'SD',
      entityLevel: 'outcome_result',
    }),
  ];
  const OUTCOME_UNIT_EVIDENCE = [
    makeEvidence({ evidenceId: 'ev-mean-1', fieldId: 'f-mean', entityKey: 'outcome:pain|arm:1', value: '5.2', quote: null }),
    makeEvidence({ evidenceId: 'ev-sd-1', fieldId: 'f-sd', entityKey: 'outcome:pain|arm:1', value: '1.1', quote: null }),
    makeEvidence({ evidenceId: 'ev-mean-2', fieldId: 'f-mean', entityKey: 'outcome:pain|arm:2', value: '4.0', quote: null }),
    makeEvidence({ evidenceId: 'ev-sd-2', fieldId: 'f-sd', entityKey: 'outcome:pain|arm:2', value: '1.0', quote: null }),
  ];
  const TWO_ARMS = {
    version: 1,
    arms: [
      { armKey: 'arm:1', armName: '介入群' },
      { armKey: 'arm:2', armName: '対照群' },
    ],
  };

  // study タブ（セルあり）+ outcome_result タブ（Evidence も宣言も無いため 0 セル）
  const WITH_EMPTY_TAB_FIELDS = [
    makeField({ fieldId: 'f-x', fieldIndex: 1, section: 'x', fieldName: 'x_value', fieldLabel: 'X' }),
    makeField({
      fieldId: 'f-out',
      fieldIndex: 2,
      section: 'outcomes',
      fieldName: 'outcome_val',
      fieldLabel: 'アウトカム値',
      entityLevel: 'outcome_result',
    }),
  ];
  const WITH_EMPTY_TAB_EVIDENCE = [
    makeEvidence({ evidenceId: 'ev-x', fieldId: 'f-x', entityKey: '-', value: 'v', quote: null }),
  ];

  test('layoutMode 未指定時の既定はフォーカス（コンポーネントレベルの既定値）', async () => {
    const panel = createVerificationPanel({ data: makeData(), onDecision: jest.fn(), now: () => 't1', renderPage });
    document.body.replaceChildren(panel.root);
    await flush();
    expect(panel.root.querySelector('#verify-focus-card')).not.toBeNull();
    panel.dispose();
  });

  test('トグルでリストモードへ切替わり、onLayoutModeChange が呼ばれる（パネルは作り直さない）', async () => {
    const onLayoutModeChange = jest.fn();
    const { panel } = await createPanel({}, { layoutMode: 'focus', onLayoutModeChange });
    expect(panel.root.querySelector('#verify-focus-card')).not.toBeNull();
    const toggle = panel.root.querySelector<HTMLButtonElement>('#verify-layout-toggle');
    expect(toggle?.textContent).toBe('リスト表示に切替');
    toggle?.click();
    expect(onLayoutModeChange).toHaveBeenCalledWith('list');
    expect(panel.root.querySelector('#verify-focus-card')).toBeNull();
    expect(panel.root.querySelector('.verify__group')).not.toBeNull();
    // 同一インスタンス（作り直していない）
    expect(document.body.contains(panel.root)).toBe(true);
    panel.dispose();
  });

  describe('study タブ: ユニット送り・自動遷移・直近判定 undo', () => {
    async function createStudyPanel() {
      return createPanel(
        { fields: STUDY_UNIT_FIELDS, evidence: STUDY_UNIT_EVIDENCE, armStructure: null },
        { layoutMode: 'focus' },
      );
    }

    test('初期フォーカスは最初の未判定ユニットの最初の未判定セル', async () => {
      const { panel } = await createStudyPanel();
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toBe(
        'ユニット 1 / 2（残り 2）',
      );
      expect(panel.root.querySelector('.focus-card__heading')?.textContent).toBe('sec1');
      panel.dispose();
    });

    test('全セル判定済みで開いた場合、初期フォーカスは先頭ユニットの先頭セル（firstCellKeyOfUnit のフォールバック）', async () => {
      const { panel } = await createPanel(
        {
          fields: STUDY_UNIT_FIELDS,
          evidence: STUDY_UNIT_EVIDENCE,
          armStructure: null,
          decisions: [
            makeDecision({ fieldId: 'f-sec1', value: 'A1' }),
            makeDecision({ fieldId: 'f-sec2', value: 'B1' }),
          ],
        },
        { layoutMode: 'focus' },
      );
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toBe(
        'ユニット 1 / 2（残り 0）',
      );
      panel.dispose();
    });

    test('Shift+J で判定済みユニットへ移動したときは先頭セルへ着地する（firstCellKeyOfUnit のフォールバック）', async () => {
      const { panel } = await createPanel(
        {
          fields: STUDY_UNIT_FIELDS,
          evidence: STUDY_UNIT_EVIDENCE,
          armStructure: null,
          decisions: [makeDecision({ fieldId: 'f-sec2', value: 'B1' })], // sec2 のみ判定済み
        },
        { layoutMode: 'focus' },
      );
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 1');
      pressKey('J', { shiftKey: true });
      // sec1 はまだ未判定のため「残り」には sec1 の 1 ユニットが数えられる（sec2 自体は判定済み）
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toBe(
        'ユニット 2 / 2（残り 1）',
      );
      expect(
        panel.root.querySelector('.focus-card__matrix-btn--focused')?.getAttribute('aria-label'),
      ).toContain('B1');
      panel.dispose();
    });

    test('判定でユニットが完了すると次の未判定ユニットの最初の未判定セルへ自動遷移する', async () => {
      const { panel, onDecision } = await createStudyPanel();
      panel.root.querySelector<HTMLButtonElement>('#verify-focus-detail .verify__action--accept')?.click();
      expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ fieldId: 'f-sec1', action: 'accept' }));
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toBe(
        'ユニット 2 / 2（残り 1）',
      );
      expect(panel.root.querySelector('.focus-card__heading')?.textContent).toBe('sec2');
      panel.dispose();
    });

    test('z は直近判定セルへ効く（ユニットをまたいでも）。無ければフォーカス中セルへ', async () => {
      const { panel } = await createStudyPanel();
      pressKey('a'); // sec1 を承認 → sec2 へ自動遷移
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 2');
      const bar = panel.root.querySelector('#verify-focus-recent');
      expect(bar?.textContent).toContain('セクション1値');
      pressKey('z'); // 直近判定（sec1）へ戻す。フォーカスも sec1 へ戻る
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toBe(
        'ユニット 1 / 2（残り 2）',
      );
      expect(panel.root.querySelector('#verify-focus-recent')).toBeNull(); // undo で直近判定は消える
      panel.dispose();
    });

    test('z: 直近判定が無ければフォーカス中セルへの undo（無害）', async () => {
      const { panel, onDecision } = await createStudyPanel();
      pressKey('z');
      expect(onDecision).not.toHaveBeenCalled();
      panel.dispose();
    });

    test('Shift+J / Shift+K は判定状況に関係なくユニットを送り、端では停止する', async () => {
      const { panel } = await createStudyPanel();
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 1');
      pressKey('J', { shiftKey: true });
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 2');
      expect(panel.root.querySelector('.focus-card__heading')?.textContent).toBe('sec2');
      pressKey('J', { shiftKey: true }); // 末尾で停止
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 2');
      pressKey('K', { shiftKey: true });
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 1');
      pressKey('K', { shiftKey: true }); // 先頭で停止
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 1');
      panel.dispose();
    });

    test('前後移動ボタンのクリックでも Shift+J/K と同じユニット送りが動き、端では disabled になる（issue #82）', async () => {
      const { panel } = await createStudyPanel();
      const prevButton = () => panel.root.querySelector<HTMLButtonElement>('.focus-card__nav--prev');
      const nextButton = () => panel.root.querySelector<HTMLButtonElement>('.focus-card__nav--next');
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 1');
      expect(prevButton()?.disabled).toBe(true); // 先頭ユニットのため折り返さない
      expect(nextButton()?.disabled).toBe(false);

      nextButton()?.click();
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 2');
      expect(panel.root.querySelector('.focus-card__heading')?.textContent).toBe('sec2');
      expect(nextButton()?.disabled).toBe(true); // 末尾ユニットのため折り返さない
      expect(prevButton()?.disabled).toBe(false);

      prevButton()?.click();
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 1');
      panel.dispose();
    });

    test('Shift+A 等の他の Shift 併用キーは無視する（誤爆防止）', async () => {
      const { panel, onDecision } = await createStudyPanel();
      pressKey('A', { shiftKey: true });
      expect(onDecision).not.toHaveBeenCalled();
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 1');
      panel.dispose();
    });
  });

  describe('数値の整合性チェックの適用状況', () => {
    test.each(['list', 'focus'] as const)('%s: study タブでは対象と同名の項目があっても適用状況を出さない', async (layoutMode) => {
      const { panel } = await createPanel(
        {
          fields: [makeField({ entityLevel: 'study', fieldName: 'outcome_sd', dataType: 'float' })],
          evidence: [makeEvidence({ value: '2' })],
        },
        { layoutMode },
      );
      expect(panel.root.querySelector('.verify__cell')).not.toBeNull();
      expect(panel.root.querySelector('.verify__consistency-coverage')).toBeNull();
      panel.dispose();
    });

    test.each(['list', 'focus'] as const)('%s: 対象項目がなければタブ全体で 1 回だけ案内する', async (layoutMode) => {
      const fields = OUTCOME_UNIT_FIELDS.map((field) => ({ ...field, fieldName: field.fieldId }));
      const { panel } = await createPanel(
        { fields, evidence: OUTCOME_UNIT_EVIDENCE, armStructure: TWO_ARMS },
        { layoutMode },
      );
      const notes = panel.root.querySelectorAll('#verify-consistency-not-applicable');
      expect(notes).toHaveLength(1);
      expect(notes[0]?.textContent).toContain(
        'この表のアウトカムの項目には、数値の整合性チェックの役割がありません。表のデザインで数値の項目に「整合性チェックの役割」を選ぶと、チェックの対象になります。警告が出ないことは、値に矛盾が無いことを意味しません。',
      );
      expect(panel.root.querySelector('.verify__consistency-coverage')).toBeNull();
      panel.dispose();
    });

    test.each(['list', 'focus'] as const)('%s: 対象項目があれば行ごとの適用数だけを示す', async (layoutMode) => {
      const { panel } = await createPanel(
        { fields: OUTCOME_UNIT_FIELDS, evidence: OUTCOME_UNIT_EVIDENCE, armStructure: TWO_ARMS },
        { layoutMode },
      );
      expect(panel.root.querySelector('#verify-consistency-not-applicable')).toBeNull();
      const lines = panel.root.querySelectorAll('.verify__consistency-coverage');
      expect(lines).toHaveLength(layoutMode === 'focus' ? 1 : 2);
      for (const line of lines) {
        expect(line.textContent).toBe('整合性チェック: 1 件の規則で確認しました');
      }
      panel.dispose();
    });

    test.each([
      ['study', '-'],
      ['arm', 'arm:1'],
      ['rob_domain', 'rob:d1_randomization'],
    ] as const)('%s タブでは対象外の案内を出さない', async (entityLevel, entityKey) => {
      const { panel } = await createPanel({
        fields: [makeField({ entityLevel })],
        evidence: [makeEvidence({ entityKey })],
        armStructure: TWO_ARMS,
      });
      expect(panel.root.querySelector('.verify__cell')).not.toBeNull();
      expect(panel.root.querySelector('#verify-consistency-not-applicable')).toBeNull();
      panel.dispose();
    });
  });

  describe('outcome_result タブ: ユニット内の行・列移動', () => {
    async function createOutcomePanel() {
      return createPanel(
        { fields: OUTCOME_UNIT_FIELDS, evidence: OUTCOME_UNIT_EVIDENCE, armStructure: TWO_ARMS },
        { layoutMode: 'focus' },
      );
    }

    function matrixButtons(root: HTMLElement): HTMLButtonElement[] {
      return [...root.querySelectorAll<HTMLButtonElement>('.focus-card__matrix-btn')];
    }

    function detailValue(root: HTMLElement): string | null | undefined {
      return root.querySelector('#verify-focus-detail .verify__ai-value')?.textContent;
    }

    test('マトリクスは 2 行 × 2 列。列ヘッダは群名、初期フォーカスは先頭セル（平均値 × 介入群）', async () => {
      const { panel } = await createOutcomePanel();
      const table = panel.root.querySelector('#verify-focus-matrix');
      const colHeaders = [...table!.querySelectorAll('thead th')].map((node) => node.textContent);
      expect(colHeaders).toEqual(['項目', '介入群', '対照群']);
      expect(matrixButtons(panel.root)).toHaveLength(4);
      expect(detailValue(panel.root)).toBe('5.2');
      const focused = panel.root.querySelector('.focus-card__matrix-btn--focused');
      expect(focused?.getAttribute('aria-label')).toBe('5.2未検証: 平均値 × 介入群: 5.2');
      panel.dispose();
    });

    test('マトリクスセルのクリックでそのセルへフォーカスする', async () => {
      const { panel } = await createOutcomePanel();
      matrixButtons(panel.root)[3]?.click(); // 行1・列1 = SD × 対照群
      expect(detailValue(panel.root)).toBe('1.0');
      expect(
        panel.root.querySelector('.focus-card__matrix-btn--focused')?.getAttribute('aria-label'),
      ).toBe('1.0未検証: SD × 対照群: 1.0');
      panel.dispose();
    });

    test('l / ArrowRight は同じ行で列を進め、端で停止する', async () => {
      const { panel } = await createOutcomePanel();
      expect(detailValue(panel.root)).toBe('5.2'); // 平均値 × 介入群
      pressKey('l');
      expect(detailValue(panel.root)).toBe('4.0'); // 平均値 × 対照群
      pressKey('l'); // 端で停止
      expect(detailValue(panel.root)).toBe('4.0');
      pressKey('ArrowRight'); // 同義キーも同じ挙動
      expect(detailValue(panel.root)).toBe('4.0');
      panel.dispose();
    });

    test('h / ArrowLeft は同じ行で列を戻し、端で停止する', async () => {
      const { panel } = await createOutcomePanel();
      pressKey('l');
      expect(detailValue(panel.root)).toBe('4.0');
      pressKey('h');
      expect(detailValue(panel.root)).toBe('5.2');
      pressKey('h'); // 端で停止
      expect(detailValue(panel.root)).toBe('5.2');
      pressKey('ArrowLeft');
      expect(detailValue(panel.root)).toBe('5.2');
      panel.dispose();
    });

    test('j / k は同じ列で行を移動し、端で停止する', async () => {
      const { panel } = await createOutcomePanel();
      expect(detailValue(panel.root)).toBe('5.2'); // 平均値 × 介入群
      pressKey('j');
      expect(detailValue(panel.root)).toBe('1.1'); // SD × 介入群（同じ列）
      pressKey('j'); // 端で停止
      expect(detailValue(panel.root)).toBe('1.1');
      pressKey('k');
      expect(detailValue(panel.root)).toBe('5.2');
      pressKey('k'); // 端で停止
      expect(detailValue(panel.root)).toBe('5.2');
      panel.dispose();
    });

    test('同一ユニット内に次の未判定セルがあれば、ユニットをまたがず自動遷移する', async () => {
      const { panel, onDecision } = await createOutcomePanel();
      expect(detailValue(panel.root)).toBe('5.2'); // 平均値 × 介入群（先頭セル）
      pressKey('a'); // 承認 → 同じユニット内の次の未判定セル（平均値 × 対照群）へ
      expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ fieldId: 'f-mean', action: 'accept' }));
      expect(panel.root.querySelector('#verify-focus-position')?.textContent).toBe(
        'ユニット 1 / 1（残り 1）',
      );
      expect(detailValue(panel.root)).toBe('4.0');
      panel.dispose();
    });

    test('要約行は unit.summary（連続アウトカムのプリセット認識）を表示する', async () => {
      const { panel } = await createOutcomePanel();
      expect(panel.root.querySelector('.focus-card__summary')).toBeNull(); // outcome_n が無いので認識対象外
      panel.dispose();
    });
  });

  test('対象セルが 0 件のタブへ切替えた直後の j/k/h/l は無害（focusedCellKey が null）', async () => {
    const { panel, onDecision } = await createPanel(
      {
        fields: WITH_EMPTY_TAB_FIELDS,
        evidence: WITH_EMPTY_TAB_EVIDENCE,
        armStructure: { version: 1, arms: [{ armKey: 'arm:1', armName: 'A' }] },
      },
      { layoutMode: 'focus' },
    );
    const outcomeTab = [...panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')].find(
      (button) => button.textContent === 'アウトカム',
    );
    outcomeTab?.click();
    expect(panel.root.querySelector('.verify__empty')).not.toBeNull();
    expect(panel.root.querySelector('#verify-focus-card')).toBeNull();
    pressKey('j');
    pressKey('k');
    pressKey('h');
    pressKey('l');
    // Shift+J / Shift+K も同様に無害（focusedCellKey が null → currentUnit も null）
    pressKey('J', { shiftKey: true });
    pressKey('K', { shiftKey: true });
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('全ユニットを判定し終えると現在セルに留まる（次の未判定ユニットが無い）', async () => {
    const { panel, onDecision } = await createPanel(
      { fields: STUDY_UNIT_FIELDS, evidence: STUDY_UNIT_EVIDENCE, armStructure: null },
      { layoutMode: 'focus' },
    );
    pressKey('a'); // sec1 承認 → sec2 へ自動遷移
    expect(panel.root.querySelector('#verify-focus-position')?.textContent).toContain('ユニット 2');
    pressKey('a'); // sec2 承認 → 次のユニットが無いので留まる
    expect(onDecision).toHaveBeenCalledTimes(2);
    expect(panel.root.querySelector('#verify-focus-position')?.textContent).toBe(
      'ユニット 2 / 2（残り 0）',
    );
    expect(
      panel.root.querySelector('.focus-card__matrix-btn--focused')?.getAttribute('aria-label'),
    ).toContain('B1');
    panel.dispose();
  });

  test('リストモードでは h / l / ArrowLeft / ArrowRight は無害（フォーカスモード専用キー）', async () => {
    const { panel, onDecision } = await createPanel({}, { layoutMode: 'list' });
    pressKey('h');
    pressKey('l');
    pressKey('ArrowLeft');
    pressKey('ArrowRight');
    expect(onDecision).not.toHaveBeenCalled();
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    panel.dispose();
  });
});

describe('renderCachedVerificationPanel', () => {
  afterEach(() => {
    disposeVerificationPanelCache();
  });

  test('同じ VerificationData 参照なら同一 DOM を返す（判定の楽観状態を維持）', async () => {
    const data = makeData();
    const onDecision = jest.fn();
    const first = renderCachedVerificationPanel({ data, onDecision, now: () => 't', renderPage, layoutMode: 'list' });
    document.body.replaceChildren(first);
    pressKey('a');
    const second = renderCachedVerificationPanel({ data, onDecision, now: () => 't', renderPage, layoutMode: 'list' });
    expect(second).toBe(first);
    expect(chipOf(second, KEY_TOTAL)).toBe('承認');
  });

  test('データが差し替わったら作り直し、古いパネルを破棄する', async () => {
    const onDecision = jest.fn();
    const first = renderCachedVerificationPanel({
      data: makeData(),
      onDecision,
      now: () => 't',
      renderPage,
      layoutMode: 'list',
    });
    const second = renderCachedVerificationPanel({
      data: makeData({ document: makeDocumentRecord({ documentId: 'doc-2' }) }),
      onDecision,
      now: () => 't',
      renderPage,
      layoutMode: 'list',
    });
    expect(second).not.toBe(first);
    // 破棄済みの古いパネルはキー入力に反応しない
    document.body.replaceChildren(first);
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
  });

  test('disposeVerificationPanelCache は空でも安全', async () => {
    disposeVerificationPanelCache();
    disposeVerificationPanelCache();
  });

  // issue #193 レビュー指摘 P2-3(a): createVerificationPanel 内の初回 applyPaneLayout() は
  // パネルが document へ未接続の時点で走るため、getBoundingClientRect() が 0 を返し
  // aria-valuenow に実寸とずれた値（既定高さの実用下限 240 等）が入る。
  // renderCachedVerificationPanel は接続後（呼び出し側が root を挿入した後の microtask）に
  // syncPaneLayoutMeasurements() を呼び直し、実測へ同期する
  test('新規パネル生成時、DOM 接続後（microtask）に aria-valuenow を実測へ同期する', async () => {
    const data = makeData();
    const onDecision = jest.fn();
    const root = renderCachedVerificationPanel({
      data,
      onDecision,
      now: () => 't',
      renderPage,
      layoutMode: 'list',
    });
    const heightSplitter = root.querySelector<HTMLElement>('.verify__splitter--horizontal')!;
    // 接続前: formPane の getBoundingClientRect は既定で高さ 0（jsdom）→ 実用下限 240 が入る
    expect(heightSplitter.getAttribute('aria-valuenow')).toBe('240');

    document.body.replaceChildren(root);
    const formPane = root.querySelector<HTMLElement>('.verify__pane--form')!;
    formPane.getBoundingClientRect = jest.fn(
      () =>
        ({
          width: 0,
          height: 500,
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    await flush(); // 接続後の microtask を流す

    expect(heightSplitter.getAttribute('aria-valuenow')).toBe('500');
  });

  // issue #193 レビュー指摘 P2: 同期はキャッシュ再利用時にも必要。
  // #/verify → 別ルート（detach）→ ウィンドウリサイズ → #/verify へ戻る、という手順では
  // detach 中の resize ハンドラがゼロ寸法を測って aria-valuenow="240" を書き込む。
  // その後は同じキャッシュを返すだけなので、再入場時にも同期しないとずれが残り続ける
  test('キャッシュ再利用時も DOM 接続後に aria-valuenow を実測へ同期する', async () => {
    const data = makeData();
    const onDecision = jest.fn();
    const options = { data, onDecision, now: () => 't', renderPage, layoutMode: 'list' as const };
    const stubHeight = (el: HTMLElement, height: number): void => {
      el.getBoundingClientRect = jest.fn(
        () =>
          ({
            width: 0,
            height,
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect,
      );
    };

    const root = renderCachedVerificationPanel(options);
    document.body.replaceChildren(root);
    const formPane = root.querySelector<HTMLElement>('.verify__pane--form')!;
    const heightSplitter = root.querySelector<HTMLElement>('.verify__splitter--horizontal')!;
    stubHeight(formPane, 500);
    await flush();
    expect(heightSplitter.getAttribute('aria-valuenow')).toBe('500');

    // 別ルートへ移動（detach）→ ウィンドウリサイズ。detach 中は実測が 0 になる
    document.body.replaceChildren();
    stubHeight(formPane, 0);
    window.dispatchEvent(new Event('resize'));
    expect(heightSplitter.getAttribute('aria-valuenow')).toBe('240');

    // #/verify へ戻る = 同じ data 参照なのでキャッシュ（同一 DOM）が返る
    const again = renderCachedVerificationPanel(options);
    expect(again).toBe(root);
    document.body.replaceChildren(again);
    stubHeight(formPane, 500);
    await flush();

    expect(heightSplitter.getAttribute('aria-valuenow')).toBe('500');
  });

  test('表示言語が切り替わったら同じ VerificationData 参照でも作り直す（issue #93）', async () => {
    const data = makeData();
    const onDecision = jest.fn();
    const first = renderCachedVerificationPanel({
      data,
      onDecision,
      now: () => 't',
      renderPage,
      layoutMode: 'list',
    });
    expect(first.textContent).toContain('承認 (a)');
    try {
      setUiLanguage('en');
      // 言語切替では data の参照が変わらない（#/verify 再入場も alreadyShown ガードで再読込しない）が、
      // 言語スタンプの不一致でキャッシュを破棄し、新言語で描画し直す
      const second = renderCachedVerificationPanel({
        data,
        onDecision,
        now: () => 't',
        renderPage,
        layoutMode: 'list',
      });
      expect(second).not.toBe(first);
      expect(second.textContent).toContain('Accept (a)');
      expect(second.textContent).not.toContain('承認 (a)');
      // 同一言語のままの再描画は同一 DOM を返す（キャッシュ維持）
      const third = renderCachedVerificationPanel({
        data,
        onDecision,
        now: () => 't',
        renderPage,
        layoutMode: 'list',
      });
      expect(third).toBe(second);
    } finally {
      setUiLanguage('ja');
    }
  });

  test('新規パネル生成直後に初期フォーカスセルを scrollIntoView する', async () => {
    const scrollIntoView = jest.fn();
    (HTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView =
      scrollIntoView;
    try {
      const root = renderCachedVerificationPanel({
        data: makeData(),
        onDecision: jest.fn(),
        now: () => 't',
        renderPage,
        layoutMode: 'list',
      });
      document.body.replaceChildren(root);
      await Promise.resolve(); // 接続後の microtask を待つ
      expect(scrollIntoView).toHaveBeenCalled();
    } finally {
      delete (HTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  test('新規パネル: 項目のないデータでもスクロール処理は無害（フォーカスセルなし）', async () => {
    const root = renderCachedVerificationPanel({
      data: makeData({ fields: [], evidence: [] }),
      onDecision: jest.fn(),
      now: () => 't',
      renderPage,
      layoutMode: 'list',
    });
    document.body.replaceChildren(root);
    await Promise.resolve();
    expect(root.querySelector('.verify__cell')).toBeNull();
  });
});

describe('focusEntity（?entity= ディープリンクの着地）', () => {
  test('別タブの entity はタブ切替 + 先頭セルへフォーカスする', async () => {
    const { panel } = await createPanel();
    panel.focusEntity('arm:1');
    expect(panel.root.querySelector('.verify__tab--active')?.textContent).toBe('群（arm）');
    expect(cellEl(panel.root, KEY_ARM)?.classList.contains('verify__cell--focused')).toBe(true);
    panel.dispose();
  });

  test('初期フォーカスと同一セル（study の先頭）でも DOM フォーカスを当てる', async () => {
    const { panel } = await createPanel();
    panel.focusEntity('-');
    expect(document.activeElement).toBe(cellEl(panel.root, KEY_TOTAL));
    panel.dispose();
  });

  test('存在しない entity_key は何もしない', async () => {
    const { panel } = await createPanel();
    panel.focusEntity('arm:9');
    expect(panel.root.querySelector('.verify__tab--active')?.textContent).toBe('Study');
    expect(cellEl(panel.root, KEY_TOTAL)?.classList.contains('verify__cell--focused')).toBe(true);
    panel.dispose();
  });

  test('群構成未確定でロック中のタブに属する entity は無視する', async () => {
    const { panel } = await createPanel({ armStructure: null });
    panel.focusEntity('arm:1');
    expect(panel.root.querySelector('.verify__tab--active')?.textContent).toBe('Study');
    panel.dispose();
  });

  test('フォーカスモードでも動く: 該当タブへ切替え、そのユニットの該当セルへフォーカスする（issue #38）', async () => {
    const { panel } = await createPanel({}, { layoutMode: 'focus' });
    panel.focusEntity('arm:1');
    expect(panel.root.querySelector('.verify__tab--active')?.textContent).toBe('群（arm）');
    expect(panel.root.querySelector('#verify-focus-card')).not.toBeNull();
    expect(
      panel.root.querySelector('.focus-card__matrix-btn--focused')?.getAttribute('aria-label'),
    ).toContain('50');
    panel.dispose();
  });
});

describe('renderCachedVerificationPanel: focusEntityKey（?entity= ディープリンク）', () => {
  afterEach(() => {
    disposeVerificationPanelCache();
  });

  const flushMicrotasks = (): Promise<void> => Promise.resolve();

  function studyTab(root: HTMLElement): HTMLButtonElement | undefined {
    return [...root.querySelectorAll<HTMLButtonElement>('.verify__tab')].find(
      (button) => button.textContent === 'Study',
    );
  }

  test('focusEntityKey は DOM 接続後（microtask）に適用される', async () => {
    const data = makeData();
    const root = renderCachedVerificationPanel({
      data,
      onDecision: jest.fn(),
      now: () => 't',
      renderPage,
      layoutMode: 'list',
      focusEntityKey: 'arm:1',
    });
    document.body.replaceChildren(root);
    expect(root.querySelector('.verify__tab--active')?.textContent).toBe('Study'); // 適用前
    await flushMicrotasks();
    expect(root.querySelector('.verify__tab--active')?.textContent).toBe('群（arm）');
    expect(cellEl(root, KEY_ARM)?.classList.contains('verify__cell--focused')).toBe(true);
  });

  test('同じ focusEntityKey の再描画ではフォーカスを奪い直さない', async () => {
    const data = makeData();
    const options = {
      data,
      onDecision: jest.fn(),
      now: () => 't',
      renderPage,
      layoutMode: 'list' as const,
      focusEntityKey: 'arm:1',
    };
    const root = renderCachedVerificationPanel(options);
    document.body.replaceChildren(root);
    await flushMicrotasks();
    studyTab(root)?.click(); // ユーザーが Study タブへ戻る
    expect(root.querySelector('.verify__tab--active')?.textContent).toBe('Study');
    renderCachedVerificationPanel(options); // ストア再描画相当
    await flushMicrotasks();
    expect(root.querySelector('.verify__tab--active')?.textContent).toBe('Study');
  });

  test('null へ戻すとリセットされ、再指定で再適用される', async () => {
    const data = makeData();
    const base = { data, onDecision: jest.fn(), now: () => 't', renderPage, layoutMode: 'list' as const };
    const root = renderCachedVerificationPanel({ ...base, focusEntityKey: 'arm:1' });
    document.body.replaceChildren(root);
    await flushMicrotasks();
    studyTab(root)?.click();
    renderCachedVerificationPanel({ ...base, focusEntityKey: null });
    await flushMicrotasks();
    expect(root.querySelector('.verify__tab--active')?.textContent).toBe('Study');
    renderCachedVerificationPanel({ ...base, focusEntityKey: 'arm:1' });
    await flushMicrotasks();
    expect(root.querySelector('.verify__tab--active')?.textContent).toBe('群（arm）');
  });

  test('適用前にデータが差し替わったら古いパネルへは適用しない', async () => {
    const first = renderCachedVerificationPanel({
      data: makeData(),
      onDecision: jest.fn(),
      now: () => 't',
      renderPage,
      layoutMode: 'list',
      focusEntityKey: 'arm:1',
    });
    const second = renderCachedVerificationPanel({
      data: makeData({ document: makeDocumentRecord({ documentId: 'doc-2' }) }),
      onDecision: jest.fn(),
      now: () => 't',
      renderPage,
      layoutMode: 'list',
    });
    document.body.replaceChildren(second);
    await flushMicrotasks();
    expect(first.querySelector('.verify__tab--active')?.textContent).toBe('Study');
    expect(second.querySelector('.verify__tab--active')?.textContent).toBe('Study');
  });
});

describe('「AI で再特定」（relocate-quote。issue #94）', () => {
  /** 再特定した Evidence（ev-2 を supersede）。quote は PAGES に実在する文言にして、
   * 実際に buildDocumentHighlights / buildStudyTextMatches がハイライトを組めることまで確認する */
  function makeRelocatedEvidence(overrides: Partial<Evidence> = {}): Evidence {
    return makeEvidence({
      quoteTheme: null,
      quoteSeq: null,
      section: null,
      evidenceId: 'ev-2-relocated',
      fieldId: 'f-country',
      value: 'Japan',
      quote: 'mortality was 12 percent',
      page: 1,
      confidence: 'low',
      anchorStatus: 'exact',
      relocatedFrom: 'ev-2',
      ...overrides,
    });
  }

  /**
   * pending のまま制御できる onRelocateQuote（実行中状態の検証用）。
   * 戻り値の resolve/reject は「呼ばれた時点の現在の resolver」へ委譲する薄いラッパにする
   * （オブジェクトリテラルへ resolve/reject を直接詰めると、pendingRelocate() 呼び出し時点＝
   * まだ onRelocateQuote が一度も呼ばれていない＝Promise executor 未実行の初期値〔no-op〕を
   * 捕まえてしまい、後から button.click() 経由で実行された real executor の resolver に
   * 差し替わらない）
   */
  function pendingRelocate(): {
    onRelocateQuote: jest.Mock<Promise<RelocateQuoteOutcome>, [Evidence]>;
    resolve: (outcome: RelocateQuoteOutcome) => void;
    reject: (err: unknown) => void;
  } {
    let currentResolve: (outcome: RelocateQuoteOutcome) => void = () => undefined;
    let currentReject: (err: unknown) => void = () => undefined;
    const onRelocateQuote = jest.fn<Promise<RelocateQuoteOutcome>, [Evidence]>(
      () =>
        new Promise<RelocateQuoteOutcome>((res, rej) => {
          currentResolve = res;
          currentReject = rej;
        }),
    );
    return {
      onRelocateQuote,
      resolve: (outcome) => currentResolve(outcome),
      reject: (err) => currentReject(err),
    };
  }

  test('options.onRelocateQuote 未注入では「AI で再特定」ボタンを出さない', async () => {
    const { panel } = await createPanel();
    expect(cellEl(panel.root, KEY_COUNTRY)?.querySelector('.verify__quote-relocate')).toBeNull();
    panel.dispose();
  });

  test('成功: 実行中表示 → Evidence 追記済み行でハイライト・quote 表示が差し替わりジャンプする', async () => {
    const { onRelocateQuote, resolve } = pendingRelocate();
    const { panel } = await createPanel({}, { onRelocateQuote });
    const button = cellEl(panel.root, KEY_COUNTRY)?.querySelector<HTMLButtonElement>(
      '.verify__quote-relocate',
    );
    expect(button).not.toBeNull();
    button?.click();
    expect(onRelocateQuote).toHaveBeenCalledWith(expect.objectContaining({ evidenceId: 'ev-2' }));
    // 実行中は disabled + 文言変化
    const runningButton = cellEl(panel.root, KEY_COUNTRY)?.querySelector<HTMLButtonElement>(
      '.verify__quote-relocate',
    );
    expect(runningButton?.textContent).toBe('AI で再特定中…');
    expect(runningButton?.disabled).toBe(true);

    resolve({ status: 'relocated', evidence: makeRelocatedEvidence() });
    await flush();

    // 再特定成功 → unanchored フォールバック UI は消え、通常のハイライト UI（ジャンプ / 切替）が出る
    const quoteBlock = cellEl(panel.root, KEY_COUNTRY)?.querySelector('.verify__quote');
    expect(quoteBlock?.querySelector('.verify__quote-unanchored')).toBeNull();
    expect(quoteBlock?.querySelector('.verify__quote-relocate')).toBeNull();
    expect(quoteBlock?.querySelector('.verify__quote-jump')).not.toBeNull();
    // 表示中文書の PDF は読込済みのため、rectHighlightsByDoc への差分反映（recomputeRectHighlights）
    // が効いて実際のハイライト要素が描画される
    const highlight = [...panel.root.querySelectorAll<HTMLButtonElement>('.pdf-viewer__hl')].find(
      (node) => node.getAttribute('aria-label') === '根拠: 国', // f-country の fieldLabel
    );
    expect(highlight).toBeDefined();
    panel.dispose();
  });

  test('not_found: 案内メッセージを出し、ボタンは再度有効になる（従来の本文内検索も残る）', async () => {
    const { onRelocateQuote, resolve } = pendingRelocate();
    const { panel } = await createPanel({}, { onRelocateQuote });
    cellEl(panel.root, KEY_COUNTRY)?.querySelector<HTMLButtonElement>('.verify__quote-relocate')?.click();
    resolve({ status: 'not_found' });
    await flush();
    const quoteBlock = cellEl(panel.root, KEY_COUNTRY)?.querySelector('.verify__quote');
    expect(quoteBlock?.querySelector('.verify__quote-relocate-not-found')?.textContent).toBe(
      'AI でも見つかりませんでした。本文内検索をお試しください',
    );
    const button = quoteBlock?.querySelector<HTMLButtonElement>('.verify__quote-relocate');
    expect(button?.textContent).toBe('AI で再特定');
    expect(button?.disabled).toBe(false);
    // 従来の「本文内を検索」フォールバックも引き続き使える
    expect(quoteBlock?.querySelector('.verify__quote-search')).not.toBeNull();
    panel.dispose();
  });

  test('cancelled（AI へ送る前の同意をキャンセル。issue #381）: 実行前の表示へ戻し、案内も出さない', async () => {
    const { onRelocateQuote, resolve } = pendingRelocate();
    const { panel } = await createPanel({}, { onRelocateQuote });
    cellEl(panel.root, KEY_COUNTRY)?.querySelector<HTMLButtonElement>('.verify__quote-relocate')?.click();
    resolve({ status: 'cancelled' });
    await flush();
    const quoteBlock = cellEl(panel.root, KEY_COUNTRY)?.querySelector('.verify__quote');
    expect(quoteBlock?.querySelector('.verify__quote-relocate-not-found')).toBeNull();
    const button = quoteBlock?.querySelector<HTMLButtonElement>('.verify__quote-relocate');
    expect(button?.textContent).toBe('AI で再特定');
    expect(button?.disabled).toBe(false);
    panel.dispose();
  });

  test('onRelocateQuote が reject されても not_found と同様に扱う', async () => {
    const { onRelocateQuote, reject } = pendingRelocate();
    const { panel } = await createPanel({}, { onRelocateQuote });
    cellEl(panel.root, KEY_COUNTRY)?.querySelector<HTMLButtonElement>('.verify__quote-relocate')?.click();
    reject(new Error('network down'));
    await flush();
    expect(
      cellEl(panel.root, KEY_COUNTRY)?.querySelector('.verify__quote-relocate-not-found'),
    ).not.toBeNull();
    panel.dispose();
  });

  test('実行中の多重クリックは 1 回しか呼ばない', async () => {
    const { onRelocateQuote } = pendingRelocate();
    const { panel } = await createPanel({}, { onRelocateQuote });
    const button = cellEl(panel.root, KEY_COUNTRY)?.querySelector<HTMLButtonElement>(
      '.verify__quote-relocate',
    );
    button?.click();
    button?.click();
    expect(onRelocateQuote).toHaveBeenCalledTimes(1);
    panel.dispose();
  });

  test('未読込の文書（PDF 未ロード）が出所の再特定成功は rectHighlightsByDoc への反映をスキップする', async () => {
    // f-country の出所を doc-2（study 内の別文書）にし、doc-1 だけを初期表示・ロードする。
    // recomputeRectHighlights は textPagesByDoc に doc-2 のエントリが無いため何もせず return する
    const { onRelocateQuote, resolve } = pendingRelocate();
    const { panel } = await createPanel(
      {
        documents: [
          makeDocFixture({ document: makeDocumentRecord({ documentId: 'doc-1' }) }),
          makeDocFixture({
            document: makeDocumentRecord({ documentId: 'doc-2', filename: 'other.pdf' }),
            textPages: [buildPage(1, 'other document text')],
          }),
        ],
        evidence: [
          ...EVIDENCE,
        ].map((item) => (item.evidenceId === 'ev-2' ? { ...item, documentId: 'doc-2' } : item)),
      },
      { onRelocateQuote },
    );
    cellEl(panel.root, KEY_COUNTRY)?.querySelector<HTMLButtonElement>('.verify__quote-relocate')?.click();
    resolve({
      status: 'relocated',
      evidence: makeRelocatedEvidence({ documentId: 'doc-2' }),
    });
    await flush();
    // クラッシュせず、ボタンは通常のハイライト UI へ切り替わる（doc-2 は未読込のため実際の
    // ハイライト要素は無いが、cell.evidence 自体は正しく差し替わっている）
    expect(cellEl(panel.root, KEY_COUNTRY)?.querySelector('.verify__quote-relocate')).toBeNull();
    panel.dispose();
  });

  test('文書は読込済みだが quote が本文中に見つからない再特定結果は差分ハイライトを追加しない', async () => {
    // 通常は relocateQuoteService が事前にアンカリング検証済みの quote しか返さないため
    // 起こらない想定だが、extracted_texts と PDF テキスト層が取り込み後に乖離した場合の防御を確認する
    const { onRelocateQuote, resolve } = pendingRelocate();
    const { panel } = await createPanel({}, { onRelocateQuote });
    cellEl(panel.root, KEY_COUNTRY)?.querySelector<HTMLButtonElement>('.verify__quote-relocate')?.click();
    resolve({
      status: 'relocated',
      evidence: makeRelocatedEvidence({ quote: 'this text is not present in any page' }),
    });
    await flush();
    expect(cellEl(panel.root, KEY_COUNTRY)?.querySelector('.verify__quote-relocate')).toBeNull();
    panel.dispose();
  });

  test('抽出テキストモード表示中の成功はテキストビューアの根拠スニペットを差し替える', async () => {
    const { onRelocateQuote, resolve } = pendingRelocate();
    const { panel } = await createPanel({}, { onRelocateQuote });
    // 抽出テキストモードへ切替
    const textModeButton = [...panel.root.querySelectorAll<HTMLButtonElement>('.verify__view-toggle-btn')].find(
      (btn) => btn.textContent === '抽出テキスト',
    );
    textModeButton?.click();
    cellEl(panel.root, KEY_COUNTRY)?.querySelector<HTMLButtonElement>('.verify__quote-relocate')?.click();
    resolve({ status: 'relocated', evidence: makeRelocatedEvidence() });
    await flush();
    expect(panel.root.querySelector('.text-viewer__body')?.textContent).toContain(
      'mortality was 12 percent',
    );
    panel.dispose();
  });
});

describe('flow 図（mermaid）の保存前構文チェック（issue #109）', () => {
  const FLOW_FIELD = makeField({
    fieldId: 'f-flow',
    fieldIndex: 1,
    fieldName: 'quadas3_flow_diagram',
    fieldLabel: 'QUADAS-3 フロー図（mermaid）',
    dataType: 'text',
  });
  const KEY_FLOW = cellKeyOf('f-flow', '-');

  /** 保存後の非同期チェック（遅延ロード → parse → 再描画）を全部流す */
  async function flushSyntaxCheck(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  /** 対象セルの編集フローを保存まで実行する（list モードの編集ボタン → 入力 → 確定） */
  function confirmEdit(root: HTMLElement, cellKey: string, value: string): void {
    cellEl(root, cellKey)?.querySelector<HTMLButtonElement>('.verify__action--edit')?.click();
    const input = root.querySelector<HTMLInputElement>('.verify__edit-input');
    (input as HTMLInputElement).value = value;
    root.querySelector<HTMLButtonElement>('.verify__edit-confirm')?.click();
  }

  test('構文エラーでも保存はブロックせず、警告だけを表示する', async () => {
    mockMermaidParse.mockRejectedValue(new Error('Parse error on line 2'));
    const { panel, onDecision } = await createPanel({ fields: [FLOW_FIELD], evidence: [] });
    confirmEdit(panel.root, KEY_FLOW, 'flowchart TD; A -->');
    // 保存（Decisions への判定）はチェック結果を待たず先に完了している
    expect(onDecision).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'edit', value: 'flowchart TD; A -->' }),
    );
    await flushSyntaxCheck();
    expect(mockMermaidParse).toHaveBeenCalledWith('flowchart TD; A -->');
    expect(panel.root.querySelector('.verify__mermaid-warning')?.textContent).toBe(
      '⚠ 保存した値に mermaid の構文エラーがあります: Parse error on line 2',
    );
  });

  test('構文 OK なら警告を出さない', async () => {
    mockMermaidParse.mockResolvedValue({ diagramType: 'flowchart-v2' });
    const { panel, onDecision } = await createPanel({ fields: [FLOW_FIELD], evidence: [] });
    confirmEdit(panel.root, KEY_FLOW, 'flowchart TD; A --> B');
    await flushSyntaxCheck();
    expect(onDecision).toHaveBeenCalledTimes(1);
    expect(panel.root.querySelector('.verify__mermaid-warning')).toBeNull();
  });

  test('警告は次の判定（undo）で消える', async () => {
    mockMermaidParse.mockRejectedValue(new Error('Parse error'));
    const { panel } = await createPanel({ fields: [FLOW_FIELD], evidence: [] });
    confirmEdit(panel.root, KEY_FLOW, 'broken');
    await flushSyntaxCheck();
    expect(panel.root.querySelector('.verify__mermaid-warning')).not.toBeNull();
    mockMermaidParse.mockClear();
    cellEl(panel.root, KEY_FLOW)?.querySelector<HTMLButtonElement>('.verify__action--undo')?.click();
    await flushSyntaxCheck();
    // undo は編集保存ではないため再チェックせず、警告も消えたままになる
    expect(mockMermaidParse).not.toHaveBeenCalled();
    expect(panel.root.querySelector('.verify__mermaid-warning')).toBeNull();
  });

  test('空値の保存（値クリア）はチェックしない', async () => {
    const { panel, onDecision } = await createPanel({ fields: [FLOW_FIELD], evidence: [] });
    confirmEdit(panel.root, KEY_FLOW, '   ');
    await flushSyntaxCheck();
    expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ action: 'edit', value: null }));
    expect(mockMermaidParse).not.toHaveBeenCalled();
    expect(panel.root.querySelector('.verify__mermaid-warning')).toBeNull();
  });

  test('非対象フィールドの編集はチェックしない', async () => {
    const { panel } = await createPanel();
    confirmEdit(panel.root, KEY_TOTAL, '15');
    await flushSyntaxCheck();
    expect(mockMermaidParse).not.toHaveBeenCalled();
    expect(panel.root.querySelector('.verify__mermaid-warning')).toBeNull();
  });
});

describe('createVerificationPanel: ペインサイズ調整（issue #193）', () => {
  // 既定比率（PDF ペイン 600px : 判定項目枠 480px 相当）。コンテナ幅が測定できないときの
  // フォールバックにのみ使う（通常は leftPane / panesEl の実測比率を使う。レビュー指摘 F1）
  const DEFAULT_PDF_RATIO = 600 / (600 + 480);
  // src/app/views/verificationPanel.ts の PDF_PANE_MIN_WIDTH / FORM_PANE_MIN_WIDTH と同値
  // （ui-flow.md §8）。クランプ境界の期待値算出に使う
  const PDF_PANE_MIN_WIDTH = 600;
  const FORM_PANE_MIN_WIDTH = 360;

  // window.innerHeight は jsdom がテストファイル間で使い回すグローバルのため、resize
  // テストで書き換えたら必ず既定（jsdom の既定値 768）へ戻す（他テストへの汚染防止）
  afterEach(() => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
  });

  /** 要素の getBoundingClientRect を固定値へ差し替える（jsdom は既定で全 0 を返すため） */
  function stubRect(el: HTMLElement, rect: { width?: number; height?: number }): void {
    el.getBoundingClientRect = jest.fn(
      () =>
        ({
          width: rect.width ?? 0,
          height: rect.height ?? 0,
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          x: 0,
          y: 0,
          toJSON() {
            return {};
          },
        }) as DOMRect,
    );
  }

  function firePointer(el: HTMLElement, type: string, clientX = 0, clientY = 0): void {
    el.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));
  }

  function widthSplitterEl(root: HTMLElement): HTMLElement {
    return root.querySelector<HTMLElement>('.verify__splitter--vertical')!;
  }
  function heightSplitterEl(root: HTMLElement): HTMLElement {
    return root.querySelector<HTMLElement>('.verify__splitter--horizontal')!;
  }
  function panesEl(root: HTMLElement): HTMLElement {
    return root.querySelector<HTMLElement>('.verify__panes')!;
  }
  function leftPaneEl(root: HTMLElement): HTMLElement {
    return root.querySelector<HTMLElement>('.verify__pane--pdf')!;
  }
  function formPaneEl(root: HTMLElement): HTMLElement {
    return root.querySelector<HTMLElement>('.verify__pane--form')!;
  }

  /**
   * `--verify-pdf-basis` の値（`calc((100% - {splitterWidth}px) * {ratio})` 形式。
   * issue #193 レビュー指摘 R2）から比率だけを取り出す
   */
  function ratioFromBasis(value: string): number {
    const match = /\*\s*([0-9.]+)\)$/.exec(value);
    if (match === null) {
      throw new Error(`unexpected --verify-pdf-basis value: ${value}`);
    }
    return parseFloat(match[1] as string);
  }

  /**
   * leftPane の getBoundingClientRect を、panesEl の現在の `--verify-pdf-basis` から
   * 動的に計算するよう差し替える。実ブラウザでは比率を変えれば leftPane の実寸も追従するため、
   * 固定幅の stub より実挙動に近い（basis 未設定のときだけ initialRatio を返す）。
   *
   * `currentPdfRatio()` は保存値ありなら `clampPdfRatio(保存値)`、なし（basis 未設定）なら実測を
   * 使う（issue #193 レビュー指摘 P2-1）。この stub は両者を一致させるため、
   * 「実測を使う経路」と「保存値を使う経路」のどちらを通っても同じ値が得られることを担保する
   */
  function stubTrackingLeftPane(
    panes: HTMLElement,
    leftPane: HTMLElement,
    panesWidth: number,
    splitterWidth: number,
    initialRatio: number,
  ): void {
    leftPane.getBoundingClientRect = jest.fn(() => {
      const basis = panes.style.getPropertyValue('--verify-pdf-basis');
      const ratio = basis === '' ? initialRatio : ratioFromBasis(basis);
      return {
        width: ratio * (panesWidth - splitterWidth),
        height: 0,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON() {
          return {};
        },
      } as DOMRect;
    });
  }

  test('スプリッタ 2 種の ARIA 属性（role=separator + aria-orientation + aria-label + tabindex）', async () => {
    const { panel } = await createPanel();
    const w = widthSplitterEl(panel.root);
    const h = heightSplitterEl(panel.root);
    expect(w.getAttribute('role')).toBe('separator');
    expect(w.getAttribute('aria-orientation')).toBe('vertical');
    expect(w.getAttribute('aria-label')).toBe('PDF ペインと判定項目枠の左右比率を調整');
    expect(w.getAttribute('tabindex')).toBe('0');
    expect(h.getAttribute('role')).toBe('separator');
    expect(h.getAttribute('aria-orientation')).toBe('horizontal');
    expect(h.getAttribute('aria-label')).toBe('判定項目枠の高さを調整');
    expect(h.getAttribute('tabindex')).toBe('0');
    panel.dispose();
  });

  // issue #193 レビュー指摘 R2: スプリッタ自身の幅は実測を優先する（CSS 変更に自動追従させるため）
  test('スプリッタ幅は実測できればその値を使う（未測定時のみ 12px フォールバック）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.5 }, onPaneLayoutChange },
    );
    // 幅は広めに取り、比率 0.5 が min-width クランプの対象にならないようにする
    stubRect(panesEl(panel.root), { width: 2000 });
    stubRect(widthSplitterEl(panel.root), { width: 20 }); // 実測 20px（フォールバック 12px とは異なる）

    // 何らかの操作で applyPaneLayout を再実行させる（ここではウィンドウリサイズを使う）
    panel.root.ownerDocument.defaultView?.dispatchEvent(new Event('resize'));

    expect(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis')).toBe(
      'calc((100% - 20px) * 0.5)',
    );
    panel.dispose();
  });

  // issue #193 レビュー指摘 R2: スプリッタ幅を引くと 0 以下になるほど狭いコンテナは測定不能扱い
  test('コンテナ幅がスプリッタ幅以下のときは比率調整を諦める', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    stubRect(panesEl(panel.root), { width: 5 }); // フォールバックのスプリッタ幅 12px より狭い

    firePointer(splitter, 'pointerdown', 100);
    firePointer(splitter, 'pointermove', 300);
    expect(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis')).toBe('');
    firePointer(splitter, 'pointerup', 300);
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  // issue #193 レビュー指摘 R3: 未設定時の aria-valuenow は formPane の実測高さを使う
  // （0 より大きく測定できたとき）。resize での再描画をきっかけに測定し直す
  test('高さ未設定時、実測できれば aria-valuenow に実測高さを反映する', async () => {
    const { panel } = await createPanel({}, { paneLayout: { formPaneHeight: null, pdfPaneRatio: null } });
    stubRect(formPaneEl(panel.root), { height: 500 });
    panel.root.ownerDocument.defaultView?.dispatchEvent(new Event('resize'));
    expect(heightSplitterEl(panel.root).getAttribute('aria-valuenow')).toBe('500');
    panel.dispose();
  });

  test('未設定（既定）: カスタムプロパティは設定されず、aria-valuenow は既定比率・実用下限高さを示す', async () => {
    const { panel } = await createPanel();
    const panes = panesEl(panel.root);
    const form = formPaneEl(panel.root);
    expect(panes.style.getPropertyValue('--verify-pdf-basis')).toBe('');
    expect(panes.style.getPropertyValue('--verify-form-basis')).toBe('');
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('');
    // panesEl の getBoundingClientRect は既定で幅 0（jsdom）→ 実測不能につき既定比率へフォールバック
    expect(widthSplitterEl(panel.root).getAttribute('aria-valuenow')).toBe(
      String(Math.round(DEFAULT_PDF_RATIO * 100)),
    );
    // formPane の getBoundingClientRect は既定で高さ 0（jsdom）→ 実用下限 240 を示す
    expect(heightSplitterEl(panel.root).getAttribute('aria-valuenow')).toBe('240');
    panel.dispose();
  });

  test('options.paneLayout を初期適用する（新規パネル生成時）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 500, pdfPaneRatio: 0.6 }, onPaneLayoutChange },
    );
    const panes = panesEl(panel.root);
    const form = formPaneEl(panel.root);
    // panesEl / widthSplitter を stub していないため、比率は測定不能でクランプ対象外
    // （保存値をそのまま使う）。basis はスプリッタ幅（未測定時のフォールバック 12px）を
    // 除いた座標系（issue #193 レビュー指摘 R2）
    expect(panes.style.getPropertyValue('--verify-pdf-basis')).toBe('calc((100% - 12px) * 0.6)');
    expect(panes.style.getPropertyValue('--verify-form-basis')).toBe('calc((100% - 12px) * 0.4)');
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('500px');
    expect(widthSplitterEl(panel.root).getAttribute('aria-valuenow')).toBe('60');
    expect(heightSplitterEl(panel.root).getAttribute('aria-valuenow')).toBe('500');
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  // issue #193 レビュー指摘 R3: 保存済みの高さは現在のビューポートで再クランプしてから表示する。
  // 27 インチ等の広い画面で保存した値（例 1500px）をノート PC 等の狭い画面で読み込むと、
  // クランプを通さない場合は判定項目枠が画面外へはみ出す
  test('保存済みの高さがビューポート上限を超えるときは再クランプして表示する（R3）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 1500, pdfPaneRatio: null }, onPaneLayoutChange },
    );
    const form = formPaneEl(panel.root);
    // jsdom の既定 window.innerHeight（768）→ 上限 = max(768-80, 240) = 688
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('688px');
    expect(heightSplitterEl(panel.root).getAttribute('aria-valuenow')).toBe('688');
    // 保存値そのもの（paneLayout.formPaneHeight）は書き換えない（次に広い画面で開いたときに
    // 元の 1500px が復元されるように）。ドラッグ開始点にも再クランプ後の値を使う
    const splitter = heightSplitterEl(panel.root);
    firePointer(splitter, 'pointerdown', 0, 200);
    firePointer(splitter, 'pointermove', 0, 220); // +20px → 688 + 20 のはずだが上限なので変わらない
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('688px');
    panel.dispose();
  });

  // issue #193 レビュー指摘 R3: ウィンドウリサイズでも再クランプする（永続化はしない）
  test('ウィンドウリサイズで高さ・比率を再クランプし、DOM だけ更新する（永続化しない）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 500, pdfPaneRatio: 0.6 }, onPaneLayoutChange },
    );
    const form = formPaneEl(panel.root);
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('500px');

    // window.innerHeight を狭く差し替えてから resize を発火する
    const win = panel.root.ownerDocument.defaultView as Window;
    Object.defineProperty(win, 'innerHeight', { configurable: true, value: 300 });
    win.dispatchEvent(new Event('resize'));

    // 上限 = max(300-80, 240) = 240 まで再クランプされる（DOM のみ・保存値は変えない）
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('240px');
    expect(onPaneLayoutChange).not.toHaveBeenCalled();

    // 広い画面へ戻すと保存値（500px）がそのまま復活する（保存値を書き換えていない証拠）
    Object.defineProperty(win, 'innerHeight', { configurable: true, value: 768 });
    win.dispatchEvent(new Event('resize'));
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('500px');
    panel.dispose();
  });

  // issue #193 レビュー指摘 R3: 比率側も同じ resize ハンドラで再クランプする（一貫性）。
  // コンテナが狭くなり、保存済み比率が min-width を満たせなくなるケースを再現する
  test('コンテナ幅が狭くなった状態での resize は比率も再クランプする', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.6 }, onPaneLayoutChange },
    );
    const panes = panesEl(panel.root);
    // usable = 992 - 12 = 980 → min = 600/980 ≈ 0.6122 > 0.6（保存値）→ 上限側へ押し上げられる
    stubRect(panes, { width: 992 });

    panel.root.ownerDocument.defaultView?.dispatchEvent(new Event('resize'));

    expect(panes.style.getPropertyValue('--verify-pdf-basis')).toBe(
      `calc((100% - 12px) * ${600 / 980})`,
    );
    expect(onPaneLayoutChange).not.toHaveBeenCalled(); // 保存値は変えない（永続化しない）
    panel.dispose();
  });

  // issue #193 レビュー指摘 P2: 再クランプで見た目が上限に張り付いている状態から、さらに
  // 同じ方向へ操作しても「見た目は変わらない」。このとき未クランプの保存値と比較していると
  // 「変化あり」と誤判定して実効値（688px）を保存し、元の保存値（1500px）を失う。
  // 広い画面へ戻したときに 1500px へ復元されることまで確認する
  test('高さ: 再クランプ中の ↓ は保存値を書き換えない（広い画面へ戻すと元の値が復元される）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 1500, pdfPaneRatio: null }, onPaneLayoutChange },
    );
    const form = formPaneEl(panel.root);
    const heightSplitter = heightSplitterEl(panel.root);
    // jsdom の innerHeight は 768 → 上限 = 688px。保存値 1500px は 688px へ再クランプ表示される
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('688px');

    heightSplitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));

    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('688px');

    // 広い画面へ戻すと保存値 1500px が生きている（688px で潰されていない）
    const win = panel.root.ownerDocument.defaultView as Window;
    Object.defineProperty(win, 'innerHeight', { configurable: true, value: 2000 });
    win.dispatchEvent(new Event('resize'));
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('1500px');
    panel.dispose();
  });

  // issue #193 レビュー指摘 P2: 比率側も同じ（保存 0.8 が上限 0.69697 へ再クランプされた状態）
  test('比率: 再クランプ中の → は保存値を書き換えない（広い画面へ戻すと元の値が復元される）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.8 }, onPaneLayoutChange },
    );
    const panes = panesEl(panel.root);
    const splitter = widthSplitterEl(panel.root);
    stubRect(panes, { width: 1200 }); // usable 1188 → max = 1 - 360/1188 ≈ 0.69697
    const max = 1 - FORM_PANE_MIN_WIDTH / (1200 - 12);
    panel.syncPaneLayoutMeasurements(); // stub 後の実測を反映させる
    expect(ratioFromBasis(panes.style.getPropertyValue('--verify-pdf-basis'))).toBeCloseTo(max, 5);

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onPaneLayoutChange).not.toHaveBeenCalled();

    // 広い画面へ戻すと保存値 0.8 が生きている（0.69697 で潰されていない）
    stubRect(panes, { width: 3000 }); // usable 2988 → max ≈ 0.8795 > 0.8
    panel.root.ownerDocument.defaultView?.dispatchEvent(new Event('resize'));
    expect(ratioFromBasis(panes.style.getPropertyValue('--verify-pdf-basis'))).toBeCloseTo(0.8, 5);
    panel.dispose();
  });

  // issue #193 レビュー指摘 P2: ドラッグ側も同じ判定を通す。上限に張り付いた状態で
  // さらに右へドラッグしても pointerup で保存値を書き換えない
  test('比率: 再クランプ中に上限方向へドラッグしても永続化しない（ドラッグ側の変更判定）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.8 }, onPaneLayoutChange },
    );
    const splitter = widthSplitterEl(panel.root);
    stubRect(panesEl(panel.root), { width: 1200 }); // 上限 ≈ 0.69697 < 保存値 0.8

    firePointer(splitter, 'pointerdown', 100);
    firePointer(splitter, 'pointermove', 400); // さらに右（= 上限を超える方向）へ
    firePointer(splitter, 'pointerup', 400);

    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  // issue #193 レビュー指摘 P2: 高さのドラッグ側も同様
  test('高さ: 再クランプ中に下方向へドラッグしても永続化しない（ドラッグ側の変更判定）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 1500, pdfPaneRatio: null }, onPaneLayoutChange },
    );
    const heightSplitter = heightSplitterEl(panel.root);

    firePointer(heightSplitter, 'pointerdown', 0, 100);
    firePointer(heightSplitter, 'pointermove', 0, 400); // さらに下（= 上限 688px を超える方向）へ
    firePointer(heightSplitter, 'pointerup', 0, 400);

    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    expect(formPaneEl(panel.root).style.getPropertyValue('--verify-form-height')).toBe('688px');
    panel.dispose();
  });

  // issue #193 レビュー指摘 P2: aria-valuemin/max は名目値（0–100 / 240–4000）ではなく、
  // ペイン最小幅とビューポートから決まる実際の操作可能範囲を通知する
  test('aria-valuemin/max は実際の操作可能範囲（min-width / ビューポート由来）を通知する', async () => {
    const { panel } = await createPanel({}, { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.6 } });
    const panes = panesEl(panel.root);
    stubRect(panes, { width: 1200 });
    const win = panel.root.ownerDocument.defaultView as Window;
    Object.defineProperty(win, 'innerHeight', { configurable: true, value: 720 });
    win.dispatchEvent(new Event('resize'));

    const usable = 1200 - 12;
    const widthSplitter = widthSplitterEl(panel.root);
    expect(widthSplitter.getAttribute('aria-valuemin')).toBe(String(Math.round((PDF_PANE_MIN_WIDTH / usable) * 100)));
    expect(widthSplitter.getAttribute('aria-valuemax')).toBe(
      String(Math.round((1 - FORM_PANE_MIN_WIDTH / usable) * 100)),
    );
    // valuenow が範囲内に収まっている（ARIA の整合性）
    const now = Number(widthSplitter.getAttribute('aria-valuenow'));
    expect(now).toBeGreaterThanOrEqual(Number(widthSplitter.getAttribute('aria-valuemin')));
    expect(now).toBeLessThanOrEqual(Number(widthSplitter.getAttribute('aria-valuemax')));

    // 高さ 720px の画面では上限 640px（= 720 - 80）。4000px ではない
    const heightSplitter = heightSplitterEl(panel.root);
    expect(heightSplitter.getAttribute('aria-valuemin')).toBe('240');
    expect(heightSplitter.getAttribute('aria-valuemax')).toBe('640');
    panel.dispose();
  });

  // issue #193 レビュー指摘 P2: 幅が測定できない防御パスでは名目値 0–100 へフォールバックする
  test('aria-valuemin/max は幅が測定できないときだけ名目値 0–100 になる', async () => {
    const { panel } = await createPanel();
    // panesEl の幅は jsdom 既定の 0 のまま（測定不能）
    const widthSplitter = widthSplitterEl(panel.root);
    expect(widthSplitter.getAttribute('aria-valuemin')).toBe('0');
    expect(widthSplitter.getAttribute('aria-valuemax')).toBe('100');
    panel.dispose();
  });

  test('dispose() 後は resize リスナが解除される（リーク防止）', async () => {
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 500, pdfPaneRatio: null } },
    );
    const form = formPaneEl(panel.root);
    const win = panel.root.ownerDocument.defaultView as Window;
    panel.dispose();
    Object.defineProperty(win, 'innerHeight', { configurable: true, value: 300 });
    win.dispatchEvent(new Event('resize'));
    // dispose 後はリスナが外れているため、DOM は書き換わらないまま
    expect(form.style.getPropertyValue('--verify-form-height')).toBe('500px');
  });

  // issue #193 レビュー指摘 F1: flex-grow が両ペインとも 1 のため、既定状態の実際の描画比率は
  // 定数（600:480 相当）と一致しない（余剰幅は basis 比でなく等分されるため）。未設定時は
  // 定数ではなく実測（leftPane 幅 / panesEl 幅）をドラッグ開始比率に使うべきで、そうしないと
  // 掴んだ瞬間にスプリッタが実位置から定数比の位置へジャンプしてから追従してしまう
  test('未設定時のドラッグ開始比率は実測（leftPane 幅 / panesEl 幅）を使う。定数比とは異なってもジャンプしない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    // 実測比率 = leftPane 幅 / (panesEl 幅 − スプリッタ幅) = 1020 / (1920 − 12) ≈ 0.53459。
    // 定数比（600/1080 ≈ 0.5556）とは異なる（スプリッタ幅を除いた座標系。issue #193 R2）
    stubRect(panesEl(panel.root), { width: 1920 });
    stubRect(leftPaneEl(panel.root), { width: 1020 });

    firePointer(splitter, 'pointerdown', 100);
    // 0px 移動（掴んだ瞬間）では実効比率が変わらないため、DOM も保存値も触らない
    // （issue #193 レビュー指摘 P2: 無変化な操作で状態を書き換えない）。
    // 「ジャンプしない」ことがここでは basis が未設定のままであることとして現れる
    firePointer(splitter, 'pointermove', 100);
    expect(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis')).toBe('');

    // 1px 動かしたときの着地点が「実測比率 + 1px 分」であることで、開始比率が定数比ではなく
    // 実測であったことを確認する（定数比を起点にしていれば 0.5556 + 1/1908 になる）
    firePointer(splitter, 'pointermove', 101);
    const ratio = ratioFromBasis(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis'));
    expect(ratio).toBeCloseTo((1020 + 1) / (1920 - 12), 5);
    expect(ratio).not.toBeCloseTo(DEFAULT_PDF_RATIO, 2); // 定数比とは異なる = ジャンプしていない
    panel.dispose();
  });

  test('左右スプリッタ: ドラッグ中は DOM 直書きのみ・pointerup で 1 回だけ永続化コールバックを呼ぶ', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    stubRect(panesEl(panel.root), { width: 1200 });
    stubRect(leftPaneEl(panel.root), { width: 700 }); // 実測開始比率 = 700/(1200-12) ≈ 0.58923

    firePointer(splitter, 'pointerdown', 100);
    firePointer(splitter, 'pointermove', 160); // +60px / (1200-12)px ≈ +0.0505
    expect(onPaneLayoutChange).not.toHaveBeenCalled(); // ドラッグ中は呼ばない
    // usableWidth はスプリッタ幅（12px。app.css の flex: 0 0 12px）を除いた幅（issue #193 R2）
    const usableWidth = 1200 - 12;
    const expectedRatio = 700 / usableWidth + 60 / usableWidth;
    expect(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis')).toBe(
      `calc((100% - 12px) * ${expectedRatio})`,
    );

    // 同じ位置への重複 pointermove（実ブラウザでも起きうる）は「変化なし」分岐を通る
    firePointer(splitter, 'pointermove', 160);
    expect(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis')).toBe(
      `calc((100% - 12px) * ${expectedRatio})`,
    );

    firePointer(splitter, 'pointerup', 160);
    expect(onPaneLayoutChange).toHaveBeenCalledTimes(1);
    expect(onPaneLayoutChange).toHaveBeenCalledWith(
      expect.objectContaining({ pdfPaneRatio: expectedRatio }),
    );
    panel.dispose();
  });

  test('左右スプリッタ: min-width を同時に満たせないほど狭いコンテナでは調整を諦め、永続化しない（no-op）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    // usable = 700 - 12(フォールバックのスプリッタ幅) = 688。
    // min = 600/688 ≈ 0.872、max = 1 - 360/688 ≈ 0.477 → min >= max で調整不能
    stubRect(panesEl(panel.root), { width: 700 });
    const usableWidth = 700 - 12;
    expect(PDF_PANE_MIN_WIDTH / usableWidth).toBeGreaterThanOrEqual(1 - FORM_PANE_MIN_WIDTH / usableWidth);

    firePointer(splitter, 'pointerdown', 100);
    firePointer(splitter, 'pointermove', 300);
    expect(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis')).toBe('');
    firePointer(splitter, 'pointerup', 300);
    // クランプ不能で実際には何も変わっていないため、無駄な永続化（issue #193 レビュー指摘 F2）はしない
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('左右スプリッタ: コンテナ幅が測定できない（既定 0）ときは何もせず、永続化もしない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    // panesEl の getBoundingClientRect は既定で幅 0（jsdom）のまま stub しない

    firePointer(splitter, 'pointerdown', 100);
    firePointer(splitter, 'pointermove', 300);
    expect(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis')).toBe('');
    firePointer(splitter, 'pointerup', 300);
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('左右スプリッタ: pointerdown なしの pointermove / pointerup / pointercancel は no-op', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    stubRect(panesEl(panel.root), { width: 1200 });

    firePointer(splitter, 'pointermove', 300);
    firePointer(splitter, 'pointerup', 300);
    firePointer(splitter, 'pointercancel', 300);
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    expect(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis')).toBe('');
    panel.dispose();
  });

  // issue #193 レビュー指摘 F2: dblclick の前には必ず pointerdown/pointerup が 2 組先行する。
  // 移動を伴わないクリックでは commit しないため、ダブルクリック 1 回で永続化が 1 回だけ走ることを検証する
  test('左右スプリッタ: 移動なしのクリック（pointerdown→pointerup のみ）は永続化しない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    stubRect(panesEl(panel.root), { width: 1200 });
    stubRect(leftPaneEl(panel.root), { width: 700 });

    firePointer(splitter, 'pointerdown', 100);
    firePointer(splitter, 'pointerup', 100); // pointermove なし = 移動していない
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('左右スプリッタ: ダブルクリック前後の 2 組の pointerdown/pointerup では commit されず、dblclick の 1 回だけ確定する', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.6 }, onPaneLayoutChange },
    );
    const splitter = widthSplitterEl(panel.root);
    stubRect(panesEl(panel.root), { width: 1200 });

    firePointer(splitter, 'pointerdown', 100);
    firePointer(splitter, 'pointerup', 100);
    firePointer(splitter, 'pointerdown', 100);
    firePointer(splitter, 'pointerup', 100);
    splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

    expect(onPaneLayoutChange).toHaveBeenCalledTimes(1);
    expect(onPaneLayoutChange).toHaveBeenCalledWith(
      expect.objectContaining({ pdfPaneRatio: null }),
    );
    panel.dispose();
  });

  test('左右スプリッタ: ダブルクリックで既定比率へリセットする', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.6 }, onPaneLayoutChange },
    );
    const splitter = widthSplitterEl(panel.root);
    splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(onPaneLayoutChange).toHaveBeenCalledWith(
      expect.objectContaining({ pdfPaneRatio: null }),
    );
    expect(panesEl(panel.root).style.getPropertyValue('--verify-pdf-basis')).toBe('');
    panel.dispose();
  });

  // issue #193 レビュー指摘 P2-3(b): --verify-pdf-basis の削除を測定より後に行うと、
  // リセット直後は「旧 basis がまだ残ったまま実測してしまう」ため aria-valuenow に旧比率が
  // 居座る。stubTrackingLeftPane で「panesEl の現在の basis に応じて leftPane の実測幅が
  // 変わる」ことを模し、リセット後の aria-valuenow が旧比率（0.6 → 60）ではなく
  // 実測由来の自然な比率（basis 未設定時の値）へ更新されることを検証する
  test('左右スプリッタ: ダブルクリックリセット後の aria-valuenow は旧比率ではなく実測値になる', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.6 }, onPaneLayoutChange },
    );
    const panes = panesEl(panel.root);
    stubRect(panes, { width: 1200 });
    const naturalRatio = 700 / (1200 - 12); // basis 未設定時（= リセット後）の「自然な」実測比率
    stubTrackingLeftPane(panes, leftPaneEl(panel.root), 1200, 12, naturalRatio);

    const splitter = widthSplitterEl(panel.root);
    splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

    expect(panes.style.getPropertyValue('--verify-pdf-basis')).toBe('');
    // 旧比率（0.6 → 60）が残っていないこと・実測由来の自然な値になっていることの両方を確認する
    const expectedNow = String(Math.round(naturalRatio * 100));
    expect(expectedNow).not.toBe('60');
    expect(widthSplitterEl(panel.root).getAttribute('aria-valuenow')).toBe(expectedNow);
    panel.dispose();
  });

  test('左右スプリッタ: 既に既定比率（null）のときのダブルクリックは永続化しない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('左右スプリッタ: 矢印キー（→ / ←）で比率を増減し、都度確定する', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    const usableWidth = 1200 - 12; // スプリッタ幅（12px）を除いた座標系（issue #193 R2）
    stubRect(panesEl(panel.root), { width: 1200 });
    // 実測開始比率 = 700/(1200-12) ≈ 0.58923。以降は panesEl の basis に追従して実測が変わる（P2-1）
    stubTrackingLeftPane(panesEl(panel.root), leftPaneEl(panel.root), 1200, 12, 700 / usableWidth);

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onPaneLayoutChange).toHaveBeenCalledWith(
      expect.objectContaining({ pdfPaneRatio: 700 / usableWidth + 0.02 }),
    );
    onPaneLayoutChange.mockClear();

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(onPaneLayoutChange).toHaveBeenCalledWith(
      expect.objectContaining({ pdfPaneRatio: 700 / usableWidth }),
    );
    panel.dispose();
  });

  test('左右スプリッタ: 矢印キー以外は無視し、クランプ不能ならキー操作も確定しない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    stubRect(panesEl(panel.root), { width: 1200 });

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onPaneLayoutChange).not.toHaveBeenCalled();

    // コンテナ幅を stub しない panel で押すとクランプ不能（no-op）
    const { panel: panel2 } = await createPanel({}, { onPaneLayoutChange });
    widthSplitterEl(panel2.root).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
    panel2.dispose();
  });

  // issue #193 レビュー指摘 P2-1: currentPdfRatio() は保存値ありなら clampPdfRatio(保存値) を返すが、
  // コンテナ幅が測定できない防御パスではクランプ自体が null になり、保存値がそのまま起点になる。
  // その状態では commit 側（clampPdfRatio）も null を返すため、操作は no-op になることを検証する
  test('左右スプリッタ: 測定不能なときは保存済み比率が起点になる（クランプもできないため確定はしない）', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.6 }, onPaneLayoutChange },
    );
    const splitter = widthSplitterEl(panel.root);
    // panesEl の getBoundingClientRect は既定で幅 0（jsdom）のまま stub しない
    // → usablePanesWidth() は null。clampPdfRatio() も null を返すため起点は保存値 0.6 のまま

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    // クランプ側も測定不能で null を返すため、フォールバック値を使っても結局 commit はしない
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  // issue #193 レビュー指摘 F2: クランプ上限に張り付いた状態で同じキーを連打しても、
  // 値が変わらないなら commit しない
  test('左右スプリッタ: クランプ上限に到達後の同じ矢印キー連打は追加で永続化しない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    const usableWidth = 1200 - 12; // max = 1 - 360/usableWidth ≈ 0.69697（issue #193 R2）
    const max = 1 - FORM_PANE_MIN_WIDTH / usableWidth;
    stubRect(panesEl(panel.root), { width: 1200 });
    // 開始比率 ≈ 0.58923。以降は panesEl の basis に追従して実測が変わる（issue #193 P2-1）
    stubTrackingLeftPane(panesEl(panel.root), leftPaneEl(panel.root), 1200, 12, 700 / usableWidth);

    // 開始比率 → 上限まで到達させる（step 0.02 で 6 回）
    for (let i = 0; i < 6; i++) {
      splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    }
    expect(onPaneLayoutChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ pdfPaneRatio: max }),
    );
    const callsAtMax = onPaneLayoutChange.mock.calls.length;

    // 上限に張り付いたままの追加押下は値が変わらないため commit しない
    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onPaneLayoutChange.mock.calls.length).toBe(callsAtMax);
    panel.dispose();
  });

  test('高さスプリッタ: ドラッグでフォームペインの高さを変更し、pointerup で 1 回だけ確定する', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = heightSplitterEl(panel.root);
    stubRect(formPaneEl(panel.root), { height: 500 }); // measured > 0 の分岐

    firePointer(splitter, 'pointerdown', 0, 200);
    firePointer(splitter, 'pointermove', 0, 260); // +60px
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    expect(formPaneEl(panel.root).style.getPropertyValue('--verify-form-height')).toBe('560px');

    // 同じ位置への重複 pointermove は「変化なし」分岐を通る
    firePointer(splitter, 'pointermove', 0, 260);
    expect(formPaneEl(panel.root).style.getPropertyValue('--verify-form-height')).toBe('560px');

    firePointer(splitter, 'pointerup', 0, 260);
    expect(onPaneLayoutChange).toHaveBeenCalledTimes(1);
    expect(onPaneLayoutChange).toHaveBeenCalledWith(
      expect.objectContaining({ formPaneHeight: 560 }),
    );
    panel.dispose();
  });

  test('高さスプリッタ: 未設定 + 高さ測定不能（既定 0）のときは実用下限からドラッグを開始する', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = heightSplitterEl(panel.root);
    // formPane の getBoundingClientRect は既定で高さ 0（jsdom）のまま stub しない

    firePointer(splitter, 'pointerdown', 0, 200);
    firePointer(splitter, 'pointermove', 0, 220); // 実用下限 240 + 20px → 260px
    expect(formPaneEl(panel.root).style.getPropertyValue('--verify-form-height')).toBe('260px');
    panel.dispose();
  });

  test('高さスプリッタ: 既に設定済みの高さからドラッグを開始する', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 500, pdfPaneRatio: null }, onPaneLayoutChange },
    );
    const splitter = heightSplitterEl(panel.root);

    firePointer(splitter, 'pointerdown', 0, 200);
    firePointer(splitter, 'pointermove', 0, 220); // +20px → 520px
    expect(formPaneEl(panel.root).style.getPropertyValue('--verify-form-height')).toBe('520px');
    firePointer(splitter, 'pointerup', 0, 220);
    expect(onPaneLayoutChange).toHaveBeenCalledWith(
      expect.objectContaining({ formPaneHeight: 520 }),
    );
    panel.dispose();
  });

  test('高さスプリッタ: pointerdown なしの pointermove / pointerup は no-op', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = heightSplitterEl(panel.root);
    firePointer(splitter, 'pointermove', 0, 260);
    firePointer(splitter, 'pointerup', 0, 260);
    firePointer(splitter, 'pointercancel', 0, 260);
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('高さスプリッタ: 移動なしのクリック（pointerdown→pointerup のみ）は永続化しない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 500, pdfPaneRatio: null }, onPaneLayoutChange },
    );
    const splitter = heightSplitterEl(panel.root);
    firePointer(splitter, 'pointerdown', 0, 200);
    firePointer(splitter, 'pointerup', 0, 200);
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('高さスプリッタ: ダブルクリックで既定（未設定）へリセットする', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 900, pdfPaneRatio: null }, onPaneLayoutChange },
    );
    const splitter = heightSplitterEl(panel.root);
    splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(onPaneLayoutChange).toHaveBeenCalledWith(
      expect.objectContaining({ formPaneHeight: null }),
    );
    expect(formPaneEl(panel.root).style.getPropertyValue('--verify-form-height')).toBe('');
    panel.dispose();
  });

  test('高さスプリッタ: 既に既定（null）のときのダブルクリックは永続化しない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = heightSplitterEl(panel.root);
    splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('高さスプリッタ: 矢印キー（↓ / ↑）で高さを増減し、都度確定する。矢印キー以外は無視する', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 500, pdfPaneRatio: null }, onPaneLayoutChange },
    );
    const splitter = heightSplitterEl(panel.root);

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(onPaneLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ formPaneHeight: 524 }));
    onPaneLayoutChange.mockClear();

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(onPaneLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ formPaneHeight: 500 }));
    onPaneLayoutChange.mockClear();

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  // issue #193 レビュー指摘 F2: クランプ上限に張り付いた状態で同じキーを連打しても
  // 値が変わらないなら commit しない（高さ側）
  test('高さスプリッタ: クランプ上限に到達後の同じ矢印キー連打は追加で永続化しない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: 680, pdfPaneRatio: null }, onPaneLayoutChange },
    );
    const splitter = heightSplitterEl(panel.root);
    // jsdom の既定 window.innerHeight（768）→ 上限 = max(768-80, 240) = 688

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(onPaneLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ formPaneHeight: 688 }));
    onPaneLayoutChange.mockClear();

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(onPaneLayoutChange).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('永続化コールバック未注入でもドラッグは例外にならない', async () => {
    const { panel } = await createPanel();
    const splitter = widthSplitterEl(panel.root);
    stubRect(panesEl(panel.root), { width: 1200 });
    expect(() => {
      firePointer(splitter, 'pointerdown', 100);
      firePointer(splitter, 'pointermove', 160);
      firePointer(splitter, 'pointerup', 160);
    }).not.toThrow();
    panel.dispose();
  });

  test('スプリッタにフォーカスがあるときは判定ショートカット（a 等）を発火させない', async () => {
    const { panel, onDecision } = await createPanel();
    widthSplitterEl(panel.root).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', bubbles: true }),
    );
    expect(onDecision).not.toHaveBeenCalled();
    heightSplitterEl(panel.root).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', bubbles: true }),
    );
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });

  // issue #193 レビュー指摘 F4: onPaneLayoutChange はサービス層の store patch を同期的に
  // 発火させ、bootstrap のストア購読が route 全体を作り直す（キャッシュ済みパネルは
  // detach → reattach される）。preserveScroll.ts はスクロール位置しか救わずフォーカスは
  // 復元されないため、矢印キーでの連続調整が 1 回で効かなくなっていた。ここでは
  // onPaneLayoutChange 内で明示的に blur してその効果を模し、commitPaneLayout が
  // フォーカスを復元することを検証する
  test('矢印キーでの確定後にフォーカスが外れても、スプリッタへ復元し 2 回目以降も効く', async () => {
    let splitterRef: HTMLElement | null = null;
    const onPaneLayoutChange = jest.fn(() => {
      // 実アプリの route 再描画によるフォーカス喪失を模す
      splitterRef?.blur();
    });
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    splitterRef = splitter;
    stubRect(panesEl(panel.root), { width: 1200 });
    // 開始比率 = 700/(1200-12)。以降は panesEl の basis に追従して実測が変わる（issue #193 P2-1）
    stubTrackingLeftPane(panesEl(panel.root), leftPaneEl(panel.root), 1200, 12, 700 / (1200 - 12));

    splitter.focus();
    expect(document.activeElement).toBe(splitter);

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onPaneLayoutChange).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(splitter); // フォーカスが復元されている

    splitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onPaneLayoutChange).toHaveBeenCalledTimes(2); // 2 回目も効く（フォーカスが残っているため）
    panel.dispose();
  });

  test('フォーカスが無い状態での確定はフォーカスを奪わない', async () => {
    const onPaneLayoutChange = jest.fn();
    const { panel } = await createPanel({}, { onPaneLayoutChange });
    const splitter = widthSplitterEl(panel.root);
    stubRect(panesEl(panel.root), { width: 1200 });
    firePointer(splitter, 'pointerdown', 100);
    firePointer(splitter, 'pointermove', 160);
    firePointer(splitter, 'pointerup', 160);
    expect(onPaneLayoutChange).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(splitter); // pointer 操作はフォーカスを伴わない
    panel.dispose();
  });

  test('フォーカスが維持されたままの確定は focus() を呼び直さない', async () => {
    const onPaneLayoutChange = jest.fn(); // blur しない
    const { panel } = await createPanel(
      {},
      { paneLayout: { formPaneHeight: null, pdfPaneRatio: 0.6 }, onPaneLayoutChange },
    );
    const splitter = widthSplitterEl(panel.root);
    splitter.focus();
    const focusSpy = jest.spyOn(splitter, 'focus');
    splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(document.activeElement).toBe(splitter);
    expect(focusSpy).not.toHaveBeenCalled();
    panel.dispose();
  });
});

test('メモ入力中にショートカットを発火せず、確定メモを Decision へ保存する', async () => {
  const { panel, onDecision } = await createPanel();
  (panel.root.querySelector('.verify__action--edit') as HTMLButtonElement).click();
  const note = panel.root.querySelector<HTMLInputElement>('.verify__note-input')!;
  note.value = '  単位を確認  ';
  panel.root.querySelector<HTMLInputElement>('.verify__edit-input')!.value = '99';
  note.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
  expect(onDecision).not.toHaveBeenCalled();
  note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(onDecision).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'edit', value: '99', note: '単位を確認' }),
  );
  expect(panel.root.querySelector('.verify__note-input')).toBeNull();
  panel.dispose();
});

test('質問引用を一時矩形にし、文書切替・遅延読込・テキスト表示からのジャンプに対応する', async () => {
  const docs = [
    makeDocFixture({ document: makeDocumentRecord(), textPages: [makeAskPage()] }),
    makeDocFixture({
      document: makeDocumentRecord({ documentId: 'doc-2' }),
      textPages: [makeAskPage()],
    }),
  ];
  const { panel } = await createPanel({ documents: docs, evidence: [] });
  panel.showCitationHighlight(makeCitation());
  expect(panel.root.querySelector('.pdf-viewer__hl')?.getAttribute('aria-label')).toContain(
    '質問の回答の引用',
  );
  (panel.root.querySelector('.pdf-viewer__hl') as HTMLButtonElement).click();
  const textButton = panel.root.querySelectorAll<HTMLButtonElement>('.verify__view-toggle-btn')[1];
  textButton?.click();
  panel.showCitationHighlight(makeCitation({ documentId: 'doc-2' }));
  await flush();
  expect(panel.root.querySelector('.pdf-viewer__hl')?.getAttribute('aria-label')).toContain(
    '質問の回答の引用',
  );
  expect((panel.root.querySelector('.verify__pdf-body') as HTMLElement)?.hidden).not.toBe(true);
  panel.showCitationHighlight(makeCitation({ documentId: null }));
  panel.showCitationHighlight(makeCitation({ documentId: 'missing' }));
  panel.showCitationHighlight(makeCitation({ documentId: 'doc-1', highlightable: false }));
  await flush();
  expect(panel.root.querySelector('.pdf-viewer__hl')).toBeNull();
});

test('独立入力のパネルは質問引用も描画せず、古いstudyへの引用要求も無視する', async () => {
  const { panel } = await createPanel({
    annotatorType: 'human_independent',
    textPages: [makeAskPage()],
  });
  panel.showCitationHighlight(makeCitation());
  expect(panel.root.querySelector('.pdf-viewer__hl')).toBeNull();
  disposeVerificationPanelCache();
  showVerificationCitation('study-1', makeCitation());
  const data = makeData({ textPages: [makeAskPage()], evidence: [] });
  const root = renderCachedVerificationPanel({ data, onDecision: jest.fn(), renderPage });
  document.body.replaceChildren(root);
  await flush();
  showVerificationCitation('other', makeCitation());
  expect(root.querySelector('.pdf-viewer__hl')).toBeNull();
  showVerificationCitation(data.study.studyId, makeCitation());
  expect(root.querySelector('.pdf-viewer__hl')).not.toBeNull();
});

function editedQuotes(evidence: Evidence[], overrides: Partial<Parameters<typeof buildQuoteSetRows>[0]> = {}) {
  return buildQuoteSetRows({ setId: 'edited', savedAt: 't0', savedBy: ME, annotator: ME,
    annotatorType: 'human_with_ai', studyId: 'study-1', fieldId: 'f-total', entityKey: '-',
    schemaVersion: 1, baseRunId: 'run-1',
    quotes: aiCellQuotes({ evidence: evidence[0]!, quotes: evidence }), ...overrides });
}

describe('PDF で選んだ文の追加', () => {
  const click = (root: HTMLElement, selector: string) => root.querySelector<HTMLButtonElement>(selector)!.click();
  const confirm = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.verify__quote-add-confirm')!;
  const input = (root: HTMLElement, selector: string, value: string) => {
    const node = root.querySelector<HTMLInputElement>(selector)!;
    node.value = value;
    node.dispatchEvent(new Event('input', { bubbles: true }));
  };
  function select(root: HTMLElement, text: string): void {
    const layer = root.querySelector('.pdf-viewer__text-layer')!;
    const span = document.createElement('span');
    span.textContent = text;
    layer.replaceChildren(span);
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  }

  test('通常項目では AI 引用の末尾へ追加し、元の値・出所を保持してハイライトする', async () => {
    const onQuoteSetSave = jest.fn().mockResolvedValue(undefined);
    const { panel, onDecision } = await createPanel({ fields: [makeField()], evidence: [makeEvidence()] }, { onQuoteSetSave });
    expect(panel.root.querySelector('.verify__quote-add')).toBeNull();
    select(panel.root, 'in total');
    expect(panel.root.querySelector('.verify__quote-add')?.getAttribute('role')).toBe('group');
    expect(panel.root.querySelector('.verify__quote-add')?.textContent).toContain('「総サンプルサイズ」の根拠に追加');
    expect(panel.root.querySelector('.verify__quote-add-theme')).toBeNull();
    const section = panel.root.querySelector<HTMLInputElement>('.verify__quote-add-section')!;
    section.click();
    section.focus();
    document.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
    input(panel.root, '.verify__quote-add-section', '  Results  ');
    confirm(panel.root).click();
    expect(panel.root.querySelector('.verify__quote-add')).toBeNull();
    expect(document.getSelection()?.toString()).toBe('');
    expect(onQuoteSetSave.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ source: 'ai', quote: makeEvidence().quote }),
      expect.objectContaining({ source: 'human', evidenceId: null, originAnnotator: null,
        quote: 'in total', documentId: 'doc-1', page: 1, section: 'Results', theme: null, anchorStatus: 'exact' }),
    ]);
    expect(panel.root.querySelectorAll('.verify__quote-source')).toHaveLength(1);
    expect(panel.root.querySelector('.verify__quote-source')?.textContent).toBe('人が追加');
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(2);
    expect(panel.root.querySelector('.pdf-viewer__hl--active')?.classList.contains('pdf-viewer__hl--unverified')).toBe(true);
    await flush();
    click(panel.root, '.verify__action--accept');
    expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ value: '12' }));
    expect(panel.root.querySelectorAll('.pdf-viewer__hl--verified')).toHaveLength(2);
    click(panel.root, '.verify__quote-reset');
    await flush();
    expect(panel.root.querySelector('.verify__quote-source')).toBeNull();
    expect(panel.root.querySelectorAll('.verify__quote-text')).toHaveLength(1);
    panel.dispose();
  });

  test.each([false, true])('引用なしセルへ追加でき、照合失敗も保存する: 失敗=%s', async (failed) => {
    const onQuoteSetSave = jest.fn().mockResolvedValue(undefined);
    const { panel } = await createPanel({ fields: [makeField()], evidence: [] }, { onQuoteSetSave, onRelocateQuote: jest.fn() });
    select(panel.root, failed ? 'unmatched sentence xyz' : 'in total');
    confirm(panel.root).click();
    await flush();
    expect(onQuoteSetSave.mock.calls[0]![0]).toEqual([expect.objectContaining({ source: 'human',
      baseRunId: null, page: 1, section: null, theme: null, anchorStatus: failed ? 'failed' : 'exact' })]);
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(failed ? 0 : 1);
    expect(panel.root.querySelector('.verify__quote-relocate')).toBeNull();
    expect(panel.root.querySelector('.verify__quote-source')?.textContent).toBe('人が追加');
    panel.dispose();
  });

  test('対象なし・長すぎる選択・正規化後の重複・取り消し・読み取り専用', async () => {
    const empty = await createPanel({ fields: [], evidence: [] }, { onQuoteSetSave: jest.fn() });
    select(empty.panel.root, 'text');
    expect(confirm(empty.panel.root).disabled).toBe(true);
    expect(empty.panel.root.querySelector('.verify__quote-add-note')?.textContent).toBe('根拠を付ける項目を選んでください');
    confirm(empty.panel.root).dispatchEvent(new MouseEvent('click'));
    empty.panel.dispose();
    const { panel } = await createPanel({ fields: [makeField()], evidence: [makeEvidence()] }, { onQuoteSetSave: jest.fn() });
    select(panel.root, 'x'.repeat(1001));
    expect(confirm(panel.root).disabled).toBe(true);
    expect(panel.root.querySelector('.verify__quote-add-text')?.textContent).toBe('x'.repeat(80) + '…');
    expect(panel.root.querySelector('.verify__quote-add-note')?.textContent).toContain('1,000');
    select(panel.root, 'mortality was 12 percent');
    expect(confirm(panel.root).disabled).toBe(true);
    expect(panel.root.querySelector('.verify__quote-add-note')?.textContent).toContain('追加済み');
    select(panel.root, 'in total');
    expect(confirm(panel.root).disabled).toBe(false);
    panel.setReadOnly(true);
    expect(confirm(panel.root).disabled).toBe(true);
    panel.setReadOnly(false);
    const staleConfirm = confirm(panel.root);
    click(panel.root, '.verify__quote-add-cancel');
    staleConfirm.dispatchEvent(new MouseEvent('click'));
    expect(panel.root.querySelector('.verify__quote-add')).toBeNull();
    panel.dispose();
  });

  test.each(['choice', 'theme', 'empty'] as const)('選択肢または任意テーマを保存する: %s', async (kind) => {
    const onQuoteSetSave = jest.fn().mockResolvedValue(undefined);
    const field = kind === 'choice'
      ? makeField({ dataType: 'enum', allowedValues: 'A|B', multiSelect: { exclusiveValues: [], freeTextValues: [] } })
      : makeField({ maxQuotes: 3 });
    const { panel } = await createPanel({ fields: [field], evidence: [] }, { onQuoteSetSave });
    select(panel.root, 'in total');
    if (kind === 'choice') {
      expect(confirm(panel.root).disabled).toBe(true);
      const theme = panel.root.querySelector<HTMLSelectElement>('.verify__quote-add-theme')!;
      expect([...theme.options].map((option) => option.value)).toEqual(['', 'A', 'B']);
      theme.value = 'B';
      theme.dispatchEvent(new Event('change'));
    } else {
      input(panel.root, '.verify__quote-add-theme', kind === 'theme' ? '  テーマ  ' : ' ');
    }
    expect(confirm(panel.root).disabled).toBe(false);
    confirm(panel.root).click();
    await flush();
    expect(onQuoteSetSave.mock.calls[0]![0][0].theme).toBe(kind === 'choice' ? 'B' : kind === 'theme' ? 'テーマ' : null);
    panel.dispose();
  });

  test('値の編集中と保存中は追加できず、再描画でも入力を保持する', async () => {
    let finish!: () => void;
    const onQuoteSetSave = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const { panel } = await createPanel({ fields: [makeField({ maxQuotes: 2 })], evidence: [] }, { onQuoteSetSave });
    select(panel.root, 'in total');
    input(panel.root, '.verify__quote-add-theme', 'テーマ');
    input(panel.root, '.verify__quote-add-section', '節');
    click(panel.root, '.verify__action--edit');
    expect(confirm(panel.root).disabled).toBe(true);
    expect(panel.root.querySelector('.verify__quote-add-note')?.textContent).toContain('入力中');
    click(panel.root, '.verify__edit-cancel');
    expect(panel.root.querySelector<HTMLInputElement>('.verify__quote-add-theme')?.value).toBe('テーマ');
    expect(panel.root.querySelector<HTMLInputElement>('.verify__quote-add-section')?.value).toBe('節');
    confirm(panel.root).click();
    select(panel.root, 'intro');
    expect(confirm(panel.root).disabled).toBe(true);
    confirm(panel.root).dispatchEvent(new MouseEvent('click'));
    expect(onQuoteSetSave).toHaveBeenCalledTimes(1);
    finish();
    await flush();
    expect(confirm(panel.root).disabled).toBe(false);
    panel.dispose();
  });

  test.each(['human_with_ai', 'human_independent'] as const)('保存失敗は空のセルへ戻しエラーを表示する: %s', async (annotatorType) => {
    const { panel } = await createPanel({ fields: [makeField()], evidence: [], annotatorType },
      { onQuoteSetSave: jest.fn().mockRejectedValue(new Error('保存失敗')) });
    select(panel.root, 'in total');
    confirm(panel.root).click();
    await flush();
    expect(panel.root.querySelector('.verify__quote-source')).toBeNull();
    expect(panel.root.querySelector('.verify__quote-error')).not.toBeNull();
    expect(panel.root.querySelector('.pdf-viewer__hl')).toBeNull();
    panel.dispose();
  });

  test('独立入力でも選択した二ページ目に近い一致を表示し、ジャンプする', async () => {
    const onQuoteSetSave = jest.fn().mockResolvedValue(undefined);
    const { panel } = await createPanel({
      fields: [makeField()], evidence: [], annotatorType: 'human_independent',
      textPages: [buildPage(1, 'in total'), buildPage(2, 'in total')],
    }, { onQuoteSetSave });
    click(panel.root, '.pdf-viewer__next');
    await flush();
    select(panel.root, 'in total');
    confirm(panel.root).click();
    await flush();
    expect(onQuoteSetSave.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ source: 'human', page: 2, quote: 'in total' }),
    ]);
    expect(panel.root.querySelector('.pdf-viewer__page-indicator')?.textContent).toBe('2 / 2 ページ');
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(1);
    expect(panel.root.querySelector('.verify__quote-cycle')).toBeNull();
    click(panel.root, '.pdf-viewer__prev');
    expect(panel.root.querySelector('.pdf-viewer__hl')).toBeNull();
    click(panel.root, '.verify__quote-jump');
    expect(panel.root.querySelector('.pdf-viewer__page-indicator')?.textContent).toBe('2 / 2 ページ');
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(1);
    panel.dispose();
  });

  test('独立入力では混入した AI 行を除外し、自分の引用だけ追加・表示・削除する', async () => {
    const onQuoteSetSave = jest.fn().mockResolvedValue(undefined);
    const ai = makeEvidence({ quote: 'AI secret', value: 'AI value secret' });
    const human = { ...aiCellQuotes({ evidence: makeEvidence(), quotes: [] })[0]!,
      source: 'human' as const, evidenceId: null, quoteId: 'human-1', quote: 'mortality' };
    const { panel } = await createPanel({ fields: [makeField({ maxQuotes: 3 })], annotatorType: 'human_independent',
      evidence: [ai], quoteEvidence: [ai], quoteSetRows: editedQuotes([ai], {
        annotatorType: 'human_independent', baseRunId: 'old', quotes: [human, ...aiCellQuotes({ evidence: ai, quotes: [] })],
      }) }, { onQuoteSetSave, onRelocateQuote: jest.fn() });
    expect(panel.root.textContent).not.toContain('AI secret');
    expect(panel.root.textContent).not.toContain('AI value secret');
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(1);
    for (const selector of ['.verify__quote-reset', '.verify__quote-newer', '.verify__quote-cycle', '.verify__quote-relocate', '.verify__ai']) {
      expect(panel.root.querySelector(selector)).toBeNull();
    }
    select(panel.root, 'in total');
    confirm(panel.root).click();
    await flush();
    expect(onQuoteSetSave.mock.calls[0]![0].map((row: { source: string }) => row.source)).toEqual(['human', 'human']);
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(2);
    expect(panel.root.querySelectorAll('.verify__quote-source')).toHaveLength(2);
    click(panel.root, '.verify__quote-remove');
    await flush();
    click(panel.root, '.verify__quote-remove');
    await flush();
    expect(panel.root.querySelector('.verify__quote')).toBeNull();
    expect(panel.root.querySelector('.verify__quote-empty')).toBeNull();
    expect(panel.root.querySelector('.pdf-viewer__hl')).toBeNull();
    panel.dispose();
  });

  test('対象セルを切り替えると群の表示とテーマ欄を更新し、節は保持する', async () => {
    const onQuoteSetSave = jest.fn().mockResolvedValue(undefined);
    const { panel } = await createPanel({ fields: [makeField({ maxQuotes: 2 }),
      makeField({ fieldId: 'f-arm', fieldLabel: '群の N', entityLevel: 'arm' })], evidence: [] }, { onQuoteSetSave });
    select(panel.root, 'in total');
    input(panel.root, '.verify__quote-add-theme', '前のテーマ');
    input(panel.root, '.verify__quote-add-section', 'Results');
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[1]!.click();
    expect(panel.root.querySelector('.verify__quote-add')?.textContent).toContain('群の N (群 1)');
    expect(panel.root.querySelector('.verify__quote-add-theme')).toBeNull();
    expect(panel.root.querySelector<HTMLInputElement>('.verify__quote-add-section')?.value).toBe('Results');
    confirm(panel.root).click();
    await flush();
    expect(onQuoteSetSave.mock.calls[0]![0]).toEqual([expect.objectContaining({
      fieldId: 'f-arm', entityKey: 'arm:1', theme: null, section: 'Results',
    })]);
    panel.dispose();
  });

  test('保存経路が未注入なら選択通知も追加バーもない', async () => {
    const spy = jest.spyOn(pdfViewerModule, 'createPdfViewer');
    const { panel } = await createPanel();
    expect(spy.mock.calls.at(-1)![0].onTextSelected).toBeUndefined();
    select(panel.root, 'in total');
    expect(panel.root.querySelector('.verify__quote-add')).toBeNull();
    spy.mockRestore();
    panel.dispose();
  });
});

describe('引用一覧の編集', () => {
  const save = () => jest.fn().mockResolvedValue(undefined);
  const click = (root: HTMLElement, selector: string) => root.querySelector<HTMLButtonElement>(selector)!.click();
  const texts = (root: HTMLElement) => [...root.querySelectorAll('.verify__quote-text')].map((el) => el.textContent);

  test.each(['list', 'focus'] as const)('単独引用の削除・空一覧・リセットと AI 値の保持: %s', async (layoutMode) => {
    const onQuoteSetSave = save();
    const evidence = makeEvidence({ quote: 'mortality', value: '123' });
    const { panel, onDecision } = await createPanel({ fields: [makeField()], evidence: [evidence] },
      { onQuoteSetSave, layoutMode, onRelocateQuote: jest.fn() });
    expect(texts(panel.root)).toEqual(['mortality']);
    expect(panel.root.querySelector('.verify__quote-theme-input')).toBeNull();
    expect(panel.root.querySelector('.verify__quote-theme-select')).toBeNull();
    expect(panel.root.querySelector('.pdf-viewer__hl')?.getAttribute('data-cell-key')).toBeDefined();
    click(panel.root, '.verify__quote-remove');
    expect(texts(panel.root)).toEqual([]);
    expect(panel.root.querySelector('.verify__quote-empty')?.textContent).toBe('引用はすべて外されています');
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(0);
    expect(panel.root.querySelector<HTMLButtonElement>('.verify__quote-reset')!.disabled).toBe(true);
    expect(panel.root.querySelector('.verify__ai-value')?.textContent).toBe('123');
    await flush();
    expect(onQuoteSetSave.mock.calls[0]![0][0]).toMatchObject({ kind: 'empty', baseRunId: 'run-1',
      annotator: ME, savedBy: ME, savedAt: 't1', annotatorType: 'human_with_ai', schemaVersion: 1 });
    click(panel.root, '.verify__quote-reset');
    expect(texts(panel.root)).toEqual(['mortality']);
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(1);
    await flush();
    expect(onQuoteSetSave.mock.calls[1]![0][0].kind).toBe('reset');
    click(panel.root, '.verify__action--accept');
    expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ value: '123' }));
    panel.dispose();
  });

  test('複数引用の削除で引用と一致箇所の選択を捨て、保存失敗も同じ一覧へ戻す', async () => {
    let reject!: (error: Error) => void;
    const onQuoteSetSave = jest.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
    const first = makeEvidence({ quoteSeq: 1, quote: 'mortality' });
    const second = makeEvidence({ evidenceId: 'ev-2', quoteSeq: 2, quote: 'in total' });
    const { panel } = await createPanel({ fields: [makeField({ maxQuotes: 2 })], evidence: [first, second] }, { onQuoteSetSave });
    click(panel.root, '.verify__quote-cycle');
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__quote-jump')[1]!.click();
    const staleButton = panel.root.querySelector<HTMLButtonElement>('.verify__quote-remove')!;
    staleButton.click();
    staleButton.click();
    expect(onQuoteSetSave).toHaveBeenCalledTimes(1);
    expect(texts(panel.root)).toEqual(['in total']);
    expect(panel.root.querySelectorAll('.verify__quotes-item')).toHaveLength(1);
    expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(1);
    expect(panel.root.querySelectorAll('.pdf-viewer__hl--active')).toHaveLength(1);
    expect(panel.root.querySelector<HTMLInputElement>('.verify__quote-theme-input')!.disabled).toBe(true);
    reject(new Error('保存失敗'));
    await flush();
    expect(texts(panel.root)).toEqual(['mortality', 'in total']);
    expect(panel.root.querySelector('.verify__quote-error')?.getAttribute('role')).toBe('alert');
    expect(panel.root.querySelector('.verify__quote-error')?.textContent).toBe('引用の保存に失敗しました。もう一度お試しください');
    expect(panel.root.querySelector('.verify__quote-cycle')?.textContent).toContain('1 / 2');
    expect(panel.root.querySelector<HTMLButtonElement>('.verify__quote-remove')!.disabled).toBe(false);
    panel.dispose();
  });

  test.each(['text', 'enum'] as const)('テーマ変更を保存し、再描画後にも反映する: %s', async (dataType) => {
    const onQuoteSetSave = save();
    const field = dataType === 'enum' ? makeField({ dataType, allowedValues: 'A|B',
      multiSelect: { exclusiveValues: [], freeTextValues: [] } }) : makeField({ dataType, maxQuotes: 2 });
    const { panel } = await createPanel({ fields: [field], evidence: [makeEvidence({ quote: 'mortality', quoteTheme: 'outside' })] }, { onQuoteSetSave });
    const input = panel.root.querySelector<HTMLInputElement | HTMLSelectElement>('.verify__quote-theme-input, .verify__quote-theme-select')!;
    if (dataType === 'enum') expect([...input.querySelectorAll('option')].map((el) => el.value)).toEqual(['A', 'B', 'outside']);
    input.value = 'B';
    input.dispatchEvent(new Event('change'));
    expect(onQuoteSetSave.mock.calls[0]![0][0]).toMatchObject({ theme: 'B', kind: 'quote', seq: 1 });
    await flush();
    expect(panel.root.querySelector('.verify__quotes-theme')?.textContent).toBe('B');
    expect(panel.root.querySelector('.verify__quote-reset')).not.toBeNull();
    panel.dispose();
  });

  test('再抽出後も編集した引用・文書・ハイライトを保ち、リセットで新しい AI へ戻す', async () => {
    const old = makeEvidence({ quote: 'other quote', documentId: 'doc-2' });
    const latest = makeEvidence({ evidenceId: 'new', runId: 'run-2', quote: 'mortality', value: '777' });
    const { panel, onDecision } = await createPanel({ fields: [makeField()], evidence: [latest],
      quoteSetRows: editedQuotes([old]), quoteEvidence: [old, latest],
      documents: [makeDocFixture(), makeDocFixture({ document: makeDocumentRecord({ documentId: 'doc-2' }),
        textPages: [buildPage(1, 'other quote')], })],
    }, { onQuoteSetSave: save() });
    expect(texts(panel.root)).toEqual(['other quote']);
    expect(panel.root.querySelector('.verify__quote-newer')?.getAttribute('role')).toBe('note');
    click(panel.root, '.verify__quote-jump');
    await flush();
    expect(panel.root.querySelectorAll('.verify__doc-tab')[1]?.getAttribute('aria-selected')).toBe('true');
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__view-toggle-btn')[1]!.click();
    expect(panel.root.querySelector('.text-viewer__mark')?.textContent).toBe('other quote');
    click(panel.root, '.verify__action--accept');
    expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ value: '777' }));
    click(panel.root, '.verify__quote-reset');
    await flush();
    expect(texts(panel.root)).toEqual(['mortality']);
    expect(panel.root.querySelector('.verify__quote-newer')).toBeNull();
    panel.dispose();
  });

  test('未報告のセルに人が引用を足しても新しい AI の引用の注記を出さない', async () => {
    const quotes = aiCellQuotes({ evidence: makeEvidence({ quote: 'mortality' }), quotes: [] })
      .map((quote) => ({ ...quote, source: 'human' as const, evidenceId: null }));
    const missing = makeEvidence({ quote: null, notReported: true });
    const { panel } = await createPanel({ fields: [makeField()], evidence: [missing],
      quoteSetRows: editedQuotes([missing], { quotes, baseRunId: null }),
    }, { onQuoteSetSave: save() });
    expect(texts(panel.root)).toEqual(['mortality']);
    expect(panel.root.querySelector('.verify__quote-source')).not.toBeNull();
    expect(panel.root.querySelector('.verify__quote-newer')).toBeNull();
    panel.dispose();
  });

  test.each([false, true])('編集済みセルでは再特定を出さず、保存ハンドラなしなら従来表示: %s', async (editable) => {
    const original = makeEvidence({ quote: 'missing', anchorStatus: 'failed' });
    const { panel } = await createPanel({ fields: [makeField()], evidence: [original], quoteSetRows: editedQuotes([original]) },
      { onRelocateQuote: jest.fn(), ...(editable ? { onQuoteSetSave: save() } : {}) });
    expect(panel.root.querySelector('.verify__quote-relocate') === null).toBe(editable);
    expect(panel.root.querySelector('.verify__quote-remove') !== null).toBe(editable);
    panel.dispose();
  });

  test('引用が無い未編集セルには操作を出さず、独立入力では編集履歴も AI 情報も出さない', async () => {
    const { panel } = await createPanel({ fields: [makeField()], evidence: [makeEvidence({ quote: null })] }, { onQuoteSetSave: save() });
    expect(panel.root.querySelector('.verify__quote-remove')).toBeNull();
    panel.dispose();
    const blind = await createPanel({ annotatorType: 'human_independent', quoteSetRows: editedQuotes([makeEvidence()], { baseRunId: 'old' }) }, { onQuoteSetSave: save() });
    expect(blind.panel.root.querySelector('.verify__quote')).toBeNull();
    expect(blind.panel.root.querySelector('.verify__quote-newer')).toBeNull();
    expect(blind.panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(0);
    blind.panel.dispose();
  });

  test('古い run の座標と confidence を復元し、AI の新しい値を保持する', async () => {
    const old = makeEvidence({ quote: 'scanned', bbox: { xmin: 100, ymin: 100, xmax: 300, ymax: 300 }, bboxPage: 1, confidence: 'low' });
    const latest = makeEvidence({ evidenceId: 'latest', runId: 'run-2', quote: 'latest', value: '999' });
    const { panel } = await createPanel({ fields: [makeField()], evidence: [latest], quoteEvidence: [old, latest],
      quoteSetRows: editedQuotes([old]), textPages: [buildBlankPage(1)], }, { onQuoteSetSave: save() });
    expect(panel.root.querySelectorAll('.pdf-viewer__hl--low')).toHaveLength(1);
    expect(panel.root.querySelector('.verify__quote-jump')).not.toBeNull();
    expect(panel.root.querySelector('.verify__ai-value')?.textContent).toBe('999');
    panel.dispose();
  });

  test('新しい AI 束が空でも編集済み一覧と空一覧を表示できる', async () => {
    for (const quotes of [aiCellQuotes({ evidence: makeEvidence(), quotes: [] }), []]) {
      const { panel } = await createPanel({ fields: [makeField()], evidence: [],
        quoteSetRows: editedQuotes([makeEvidence()], { quotes, baseRunId: null }),
      }, { onQuoteSetSave: save() });
      expect(panel.root.querySelector('.verify__quote-reset')).not.toBeNull();
      expect(panel.root.querySelectorAll('.verify__quote-text')).toHaveLength(quotes.length);
      panel.dispose();
    }
  });
});

test('出所文書のない人の引用も復元し、全削除でも AI の accept 値を保持する', async () => {
  const quotes = aiCellQuotes({ evidence: makeEvidence(), quotes: [] }).map((quote) => ({ ...quote,
    source: 'human' as const, evidenceId: null, documentId: null }));
  const { panel, onDecision } = await createPanel({ fields: [makeField()], evidence: [makeEvidence({ value: '42' })],
    quoteSetRows: editedQuotes([makeEvidence()], { quotes }),
  }, { onQuoteSetSave: jest.fn().mockResolvedValue(undefined) });
  expect(panel.root.querySelector('.verify__quote-source')?.textContent).toBe('人が追加');
  panel.root.querySelector<HTMLButtonElement>('.verify__quote-remove')!.click();
  await flush();
  panel.root.querySelector<HTMLButtonElement>('.verify__action--accept')!.click();
  expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ value: '42' }));
  panel.dispose();
});

test('別セルの引用選択と一致箇所は削除操作で失われない', async () => {
  const { panel } = await createPanel({ fields: [makeField(), makeField({ fieldId: 'f-country' })],
    evidence: [makeEvidence({ quote: 'in total' }), makeEvidence({ evidenceId: 'ev-other', fieldId: 'f-country' })],
  }, { onQuoteSetSave: jest.fn().mockResolvedValue(undefined) });
  const other = () => cellEl(panel.root, KEY_COUNTRY)!;
  other().querySelector<HTMLButtonElement>('.verify__quote-cycle')!.click();
  const before = other().querySelector('.verify__quote-cycle')!.textContent;
  const target = cellEl(panel.root, KEY_TOTAL)!;
  target.querySelector<HTMLButtonElement>('.verify__quote-remove')!.click();
  await flush();
  expect(other().querySelector('.verify__quote-cycle')!.textContent).toBe(before);
  expect(panel.root.querySelectorAll('.pdf-viewer__hl--active')).toHaveLength(1);
  panel.dispose();
});

test('再特定で追記した Evidence の座標を引用編集後にも引き継ぐ', async () => {
  const original = makeEvidence({ quote: 'missing', anchorStatus: 'failed' });
  const relocated = makeEvidence({ evidenceId: 'relocated', quote: 'scanned', confidence: 'low',
    bboxPage: 1, bbox: { xmin: 100, ymin: 100, xmax: 300, ymax: 300 }, relocatedFrom: original.evidenceId });
  const { panel } = await createPanel({ fields: [makeField({ maxQuotes: 2 })], evidence: [original],
    quoteEvidence: [original], textPages: [buildBlankPage(1)],
  }, { onQuoteSetSave: jest.fn().mockResolvedValue(undefined),
    onRelocateQuote: jest.fn().mockResolvedValue({ status: 'relocated', evidence: relocated }) });
  panel.root.querySelector<HTMLButtonElement>('.verify__quote-relocate')!.click();
  await flush();
  const input = panel.root.querySelector<HTMLInputElement>('.verify__quote-theme-input')!;
  input.value = 'scan';
  input.dispatchEvent(new Event('change'));
  await flush();
  expect(panel.root.querySelectorAll('.pdf-viewer__hl--low')).toHaveLength(1);
  expect(panel.root.querySelector('.verify__quote-text')?.textContent).toBe('scanned');
  panel.dispose();
});

test('再特定の実行中に引用を全削除しても、遅れて到着した AI 引用を表示しない', async () => {
  let finish!: (result: RelocateQuoteOutcome) => void;
  const original = makeEvidence({ quote: 'missing', anchorStatus: 'failed' });
  const { panel } = await createPanel({ fields: [makeField()], evidence: [original] }, {
    onQuoteSetSave: jest.fn().mockResolvedValue(undefined),
    onRelocateQuote: () => new Promise((resolve) => { finish = resolve; }),
  });
  panel.root.querySelector<HTMLButtonElement>('.verify__quote-relocate')!.click();
  panel.root.querySelector<HTMLButtonElement>('.verify__quote-remove')!.click();
  await flush();
  finish({ status: 'relocated', evidence: makeEvidence({ evidenceId: 'relocated', quote: 'mortality' }) });
  await flush();
  expect(panel.root.querySelectorAll('.pdf-viewer__hl')).toHaveLength(0);
  expect(panel.root.querySelector('.verify__quote-text')).toBeNull();
  expect(panel.root.querySelector('.verify__quote-empty')).not.toBeNull();
  panel.dispose();
});

test('引用の全削除は AI の群ドラフト・entity・タブのセルを変えない', async () => {
  const onArmConfirm = jest.fn();
  const { panel, onDecision } = await createPanel({ armStructure: null,
    quoteSetRows: editedQuotes([EVIDENCE[2]!], { quotes: [], fieldId: 'f-arm-n', entityKey: 'arm:1' }),
  }, { onQuoteSetSave: jest.fn().mockResolvedValue(undefined), onArmConfirm });
  expect(panel.root.querySelector<HTMLInputElement>('.verify__arm-name')?.value).toBe('群 1');
  panel.root.querySelector<HTMLButtonElement>('#verify-arm-confirm')!.click();
  expect(onArmConfirm).toHaveBeenCalledWith([{ armKey: 'arm:1', armName: '群 1' }]);
  panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[1]!.click();
  const arm = cellEl(panel.root, KEY_ARM)!;
  expect(arm.querySelector('.verify__quote-empty')).not.toBeNull();
  expect(arm.querySelector('.verify__ai-value')?.textContent).toBe('50');
  arm.querySelector<HTMLButtonElement>('.verify__action--accept')!.click();
  expect(onDecision).toHaveBeenCalledWith(expect.objectContaining({ entityKey: 'arm:1', fieldId: 'f-arm-n', value: '50' }));
  panel.dispose();
});


test.each(['edit', 'reject'] as const)('値の %s 入力中は別セルを含め引用操作と直接ハンドラを止める', async (action) => {
  const formSpy = jest.spyOn(verificationFormModule, 'renderVerificationForm');
  const onQuoteSetSave = jest.fn().mockResolvedValue(undefined);
  const evidences = [makeEvidence(), makeEvidence({ evidenceId: 'other', fieldId: 'f-country' })];
  const { panel } = await createPanel({
    fields: [makeField({ maxQuotes: 2 }), makeField({ fieldId: 'f-country', dataType: 'enum', allowedValues: 'A|B',
      multiSelect: { exclusiveValues: [], freeTextValues: [] } })],
    evidence: evidences, quoteSetRows: evidences.flatMap((item) =>
      editedQuotes([item], { setId: item.fieldId, fieldId: item.fieldId })),
  }, { onQuoteSetSave });
  const handlers = formSpy.mock.calls[formSpy.mock.calls.length - 1]![1];
  handlers.onStartEdit(KEY_TOTAL, action);
  const value = panel.root.querySelector<HTMLInputElement>('.verify__edit-input')!;
  const note = panel.root.querySelector<HTMLInputElement>('.verify__note-input')!;
  value.value = '456';
  note.value = '入力途中';
  for (const key of [KEY_TOTAL, KEY_COUNTRY]) {
    const card = cellEl(panel.root, key)!;
    const controls = card.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(
      '.verify__quote-remove, .verify__quote-theme-input, .verify__quote-theme-select, .verify__quote-reset');
    expect(controls).toHaveLength(3);
    for (const control of controls) expect(control.disabled).toBe(true);
    handlers.onQuoteRemove!(key, 'unused');
    handlers.onQuoteTheme!(key, 'unused', 'B');
    handlers.onQuoteReset!(key);
  }
  await flush();
  expect(onQuoteSetSave).not.toHaveBeenCalled();
  expect(panel.root.querySelector('.verify__edit-input')).toBe(value);
  expect(value.value).toBe('456');
  expect(note.value).toBe('入力途中');
  handlers.onCancelEdit();
  expect(panel.root.querySelector<HTMLButtonElement>('.verify__quote-remove')!.disabled).toBe(false);
  panel.dispose();
  formSpy.mockRestore();
});

test.each(['list', 'focus'] as const)('引用保存中は修正・棄却と e / x を止め、保存後に解除する: %s', async (layoutMode) => {
  let resolve!: () => void;
  const onQuoteSetSave = jest.fn(() => new Promise<void>((done) => { resolve = done; }));
  const { panel } = await createPanel({ fields: [makeField()], evidence: [makeEvidence()] }, { onQuoteSetSave, layoutMode });
  const staleEdit = panel.root.querySelector<HTMLButtonElement>('.verify__action--edit')!;
  panel.root.querySelector<HTMLButtonElement>('.verify__quote-remove')!.click();
  for (const action of ['edit', 'reject']) {
    const button = panel.root.querySelector<HTMLButtonElement>('.verify__action--' + action)!;
    expect(button.disabled).toBe(true);
    button.click();
  }
  staleEdit.click();
  pressKey('e');
  pressKey('x');
  expect(panel.root.querySelector('.verify__editor')).toBeNull();
  resolve();
  await flush();
  for (const action of ['edit', 'reject']) {
    expect(panel.root.querySelector<HTMLButtonElement>('.verify__action--' + action)!.disabled).toBe(false);
  }
  pressKey('e');
  expect(panel.root.querySelector('.verify__editor')).not.toBeNull();
  panel.root.querySelector<HTMLButtonElement>('.verify__edit-cancel')!.click();
  pressKey('x');
  expect(panel.root.querySelector('.verify__editor')).not.toBeNull();
  panel.dispose();
});

describe('照合できなかった引用のセルの accept 前の警告（issue #381）', () => {
  const warning = (root: HTMLElement) => root.querySelector('.verify__unanchored-warning');
  const acceptButton = (root: HTMLElement, cellKey: string) =>
    cellEl(root, cellKey)!.querySelector<HTMLButtonElement>('.verify__action--accept')!;

  test('failed の引用は 1 回目の accept で警告し、2 回目で印付きで確定する（ボタン・a キー）', async () => {
    const { panel, onDecision } = await createPanel({
      evidence: [makeEvidence({ anchorStatus: 'failed', quote: 'nowhere' })],
    });
    acceptButton(panel.root, KEY_TOTAL).click();
    expect(onDecision).not.toHaveBeenCalled();
    expect(warning(panel.root)?.getAttribute('role')).toBe('alert');
    expect(warning(panel.root)?.textContent).toContain('PDF の本文で見つかっていません');
    expect(chipOf(panel.root, KEY_TOTAL)).toBe('未検証');
    pressKey('a');
    expect(onDecision).toHaveBeenCalledTimes(1);
    expect(onDecision.mock.calls[0]![0]).toMatchObject({ action: 'accept', value: '12', note: '[unanchored-accept]' });
    expect(warning(panel.root)).toBeNull();
    panel.dispose();
  });

  test.each(['list', 'focus'] as const)('%s: a の自動リピートは警告を通過せず、押し直すと確定する', async (layoutMode) => {
    const { panel, onDecision } = await createPanel(
      { evidence: [makeEvidence({ anchorStatus: 'failed', quote: 'nowhere' })] },
      { layoutMode },
    );
    pressKey('a');
    expect(warning(panel.root)).not.toBeNull();
    expect(onDecision).not.toHaveBeenCalled();
    pressKey('a', { repeat: true });
    expect(warning(panel.root)).not.toBeNull();
    expect(onDecision).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', bubbles: true }));
    pressKey('a');
    expect(onDecision).toHaveBeenCalledTimes(1);
    expect(onDecision.mock.calls[0]![0]).toMatchObject({ action: 'accept', note: '[unanchored-accept]' });
    expect(warning(panel.root)).toBeNull();
    panel.dispose();
  });

  test.each(['a', 'e', 'x', 'n', 'z'])('%s の自動リピートでは判定も編集開始もしない', async (key) => {
    const { panel, onDecision } = await createPanel({ evidence: [makeEvidence()] });
    pressKey(key, { repeat: true });
    expect(onDecision).not.toHaveBeenCalled();
    expect(panel.root.querySelector('.verify__edit-input')).toBeNull();
    expect(warning(panel.root)).toBeNull();
    panel.dispose();
  });

  test('移動の自動リピートを維持し、根拠へのジャンプで判定しない', async () => {
    const { panel, onDecision } = await createPanel();
    pressKey('j', { repeat: true });
    expect(cellEl(panel.root, KEY_COUNTRY)?.classList.contains('verify__cell--focused')).toBe(true);
    pressKey('f', { repeat: true });
    expect(cellEl(panel.root, KEY_COUNTRY)?.classList.contains('verify__cell--focused')).toBe(true);
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('本文と一致した引用は 1 回で確定し、印を付けない', async () => {
    const { panel, onDecision } = await createPanel({ evidence: [makeEvidence()] });
    pressKey('a');
    expect(onDecision.mock.calls[0]![0]).toMatchObject({ action: 'accept', note: null });
    expect(warning(panel.root)).toBeNull();
    panel.dispose();
  });

  test('スキャン PDF（照合なし）は別の文言で警告する', async () => {
    const { panel, onDecision } = await createPanel({
      evidence: [makeEvidence({ anchorStatus: null, bboxPage: 1, bbox: { ymin: 1, xmin: 1, ymax: 2, xmax: 2 } })],
    });
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    expect(warning(panel.root)?.textContent).toContain('スキャン PDF');
    panel.dispose();
  });

  test('別のセルへ移る・修正を始める・タブを切り替えると警告は消え、確定には再び 2 回要る', async () => {
    const { panel, onDecision } = await createPanel({
      evidence: [makeEvidence({ anchorStatus: 'failed', quote: 'nowhere' })],
    });
    pressKey('a');
    expect(warning(panel.root)).not.toBeNull();
    pressKey('j');
    expect(warning(panel.root)).toBeNull();
    pressKey('k');
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    expect(warning(panel.root)).not.toBeNull();
    pressKey('e');
    expect(warning(panel.root)).toBeNull();
    panel.root.querySelector<HTMLButtonElement>('.verify__edit-cancel')!.click();
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[1]!.click();
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[0]!.click();
    expect(warning(panel.root)).toBeNull();
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    pressKey('n');
    expect(onDecision.mock.calls[0]![0]).toMatchObject({ action: 'not_reported', note: null });
    expect(warning(panel.root)).toBeNull();
    panel.dispose();
  });

  test('フォーカスモードの詳細ストリップにも警告を出す', async () => {
    const { panel, onDecision } = await createPanel(
      { evidence: [makeEvidence({ anchorStatus: 'failed', quote: 'nowhere' })] },
      { layoutMode: 'focus' },
    );
    pressKey('a');
    expect(panel.root.querySelector('#verify-focus-detail .verify__unanchored-warning')).not.toBeNull();
    pressKey('a');
    expect(onDecision.mock.calls[0]![0]).toMatchObject({ note: '[unanchored-accept]' });
    panel.dispose();
  });

  test('複数の引用のうち 1 件でも本文で見つからなければ警告する', async () => {
    const { panel, onDecision } = await createPanel({
      fields: [makeField({ maxQuotes: 2 })],
      evidence: [
        makeEvidence({ quoteSeq: 1, quote: 'mortality' }),
        makeEvidence({ quoteSeq: 2, quote: 'missing quote', anchorStatus: 'failed' }),
      ],
    });
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    expect(warning(panel.root)).not.toBeNull();
    panel.dispose();
  });

  test('人が編集した引用一覧では、その一覧の照合状態で判断する', async () => {
    const original = makeEvidence({ quote: 'missing', anchorStatus: 'failed' });
    const { panel, onDecision } = await createPanel(
      { fields: [makeField()], evidence: [original], quoteSetRows: editedQuotes([original]) },
      { onQuoteSetSave: jest.fn().mockResolvedValue(undefined) },
    );
    pressKey('a');
    expect(onDecision).not.toHaveBeenCalled();
    expect(warning(panel.root)).not.toBeNull();
    panel.dispose();
  });
});

const consultButton = (root: ParentNode): HTMLButtonElement =>
  root.querySelector<HTMLButtonElement>('.verify__action--consult')!;
/** 案内を閉じた記録の差し替え。既定は「まだ閉じていない」 */
function hintStore(seen: Promise<boolean> = Promise.resolve(false)) {
  return { isSeen: jest.fn(() => seen), markSeen: jest.fn(() => Promise.resolve()) };
}

describe('要相談の印（issue #401 / #425）', () => {
  test.each(['list', 'focus'] as const)('判定ボタンの列のトグルで付け外しし、付いている間はメモ欄で相談したい点を保存する: %s', async (layoutMode) => {
    const { panel, onDecision } = await createPanel(
      { fields: [makeField({ fieldId: 'f-country', fieldName: 'country' })], decisions: [makeDecision({ note: '判定メモ' })] },
      { layoutMode, consultHint: hintStore(Promise.resolve(true)) },
    );
    panel.root.querySelector<HTMLButtonElement>('.verify__cell--decided')?.click();
    const progress = panel.root.querySelector('#verify-progress')!.textContent;
    // 判定ボタンの列（承認・修正・棄却・未報告・戻す）の右端に並ぶ
    const row = consultButton(panel.root).closest('.verify__actions')!;
    expect([...row.querySelectorAll('.verify__action')].at(-1)!.textContent).toBe('要相談 (q)');
    expect(panel.root.querySelector('.verify__consult-note')).toBeNull();
    expect(panel.root.querySelector('.verify__consult-badge')).toBeNull();
    consultButton(panel.root).click();
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'flag_consult', value: 'Japan', note: null, seenEvidenceIds: ['ev-2'], seenAiValue: 'Japan' }));
    expect(consultButton(panel.root).getAttribute('aria-pressed')).toBe('true');
    expect(consultButton(panel.root).classList.contains('verify__action--consult-on')).toBe(true);
    expect(panel.root.querySelector('.verify__cell-header .verify__consult-badge')?.textContent).toBe('要相談');
    expect(panel.root.querySelector('#verify-progress')!.textContent).toBe(progress);
    // メモ欄は印が付いてから出る（判定メモは引き継がない）
    const note = panel.root.querySelector<HTMLInputElement>('.verify__consult-note')!;
    expect(note.value).toBe('');
    note.value = '表と本文で迷う';
    panel.root.querySelector<HTMLButtonElement>('.verify__consult-save')!.click();
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'flag_consult', note: '表と本文で迷う' }));
    expect(onDecision).toHaveBeenCalledTimes(2);
    // 同じ内容のまま保存しても追記しない
    panel.root.querySelector<HTMLButtonElement>('.verify__consult-save')!.click();
    expect(onDecision).toHaveBeenCalledTimes(2);
    expect(panel.root.querySelector<HTMLInputElement>('.verify__consult-note')!.value).toBe('表と本文で迷う');
    consultButton(panel.root).click();
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'unflag_consult', value: 'Japan', note: null }));
    expect(consultButton(panel.root).getAttribute('aria-pressed')).toBe('false');
    expect(panel.root.querySelector('.verify__consult-note')).toBeNull();
    expect(panel.root.querySelector('#verify-progress')!.textContent).toBe(progress);
    panel.dispose();
  });

  test('メモ欄は Enter で保存し、変換中の Enter・他のキーでは保存しない', async () => {
    const { panel, onDecision } = await createPanel(
      { fields: [makeField({ fieldId: 'f-country', fieldName: 'country' })], decisions: [makeDecision(), makeDecision({ action: 'flag_consult', note: '元' })] },
      { consultHint: hintStore(Promise.resolve(true)) },
    );
    panel.root.querySelector<HTMLButtonElement>('.verify__cell--decided')?.click();
    const note = panel.root.querySelector<HTMLInputElement>('.verify__consult-note')!;
    expect(note.value).toBe('元');
    note.value = '  ';
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }));
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, keyCode: 229 }));
    expect(onDecision).not.toHaveBeenCalled();
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'flag_consult', note: null }));
    panel.dispose();
  });

  test('未検証セルの印は無効で理由を title に出し、undo 後も残る印は解除できる', async () => {
    const { panel, onDecision } = await createPanel({}, { consultHint: hintStore(Promise.resolve(true)) });
    expect(consultButton(panel.root).disabled).toBe(true);
    expect(consultButton(panel.root).title).toBe('値を確定してから付けられます');
    panel.dispose();
    const flagged = await createPanel({ fields: [makeField({ fieldId: 'f-country', fieldName: 'country' })], decisions: [makeDecision({ note: null }), makeDecision({ action: 'flag_consult' }),
      makeDecision({ action: 'undo' })] }, { consultHint: hintStore(Promise.resolve(true)) });
    expect(consultButton(flagged.panel.root).disabled).toBe(false);
    expect(consultButton(flagged.panel.root).hasAttribute('title')).toBe(false);
    consultButton(flagged.panel.root).click();
    expect(flagged.onDecision).toHaveBeenCalledWith(expect.objectContaining({ action: 'unflag_consult', value: null }));
    expect(onDecision).not.toHaveBeenCalled();
    flagged.panel.dispose();
  });

  test('メモ欄の書きかけとフォーカスは、フォームが作り直されても残り、保存すると書きかけを消す', async () => {
    const { panel, onDecision } = await createPanel(
      { decisions: [makeDecision(), makeDecision({ action: 'flag_consult' })] },
      { consultHint: hintStore() },
    );
    // 総 N を確定して初回案内を出し、判定済みの「国」を展開してメモ欄を開く
    pressKey('a');
    expect(panel.root.querySelector('.verify__consult-hint')).not.toBeNull();
    cellEl(panel.root, KEY_COUNTRY)!.click();
    const note = panel.root.querySelector<HTMLInputElement>('.verify__consult-note')!;
    note.focus();
    note.value = '書きかけ';
    note.dispatchEvent(new Event('input'));
    // 案内を閉じるとフォームが作り直される（click() はフォーカスを動かさない）
    panel.root.querySelector<HTMLButtonElement>('.verify__consult-hint-close')!.click();
    const rebuilt = panel.root.querySelector<HTMLInputElement>('.verify__consult-note')!;
    expect(rebuilt).not.toBe(note);
    expect(rebuilt.value).toBe('書きかけ');
    expect(document.activeElement).toBe(rebuilt);
    onDecision.mockClear();
    panel.root.querySelector<HTMLButtonElement>('.verify__consult-save')!.click();
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'flag_consult', note: '書きかけ' }));
    expect(panel.root.querySelector<HTMLInputElement>('.verify__consult-note')!.value).toBe('書きかけ');
    panel.dispose();
  });

  test('作り直した後にメモ欄が無くなっていれば、フォーカスは通常どおりセルへ戻す', async () => {
    const { panel } = await createPanel(
      { decisions: [makeDecision(), makeDecision({ action: 'flag_consult' })] },
      { consultHint: hintStore(Promise.resolve(true)) },
    );
    cellEl(panel.root, KEY_COUNTRY)!.click();
    const note = panel.root.querySelector<HTMLInputElement>('.verify__consult-note')!;
    note.focus();
    // 印を外すとメモ欄が消える
    consultButton(cellEl(panel.root, KEY_COUNTRY)!).click();
    expect(panel.root.querySelector('.verify__consult-note')).toBeNull();
    panel.dispose();
  });

  test('キー q は確定済みのフォーカスセル、未検証なら直前に確定したセルの印を付け外し、どちらも無ければ何もしない', async () => {
    const { panel, onDecision } = await createPanel({}, { consultHint: hintStore(Promise.resolve(true)) });
    // 未検証で直近判定も無い。割り当ての無いキーも何もしない
    pressKey('q');
    pressKey('w');
    expect(onDecision).not.toHaveBeenCalled();
    pressKey('a');
    expect(onDecision).toHaveBeenCalledTimes(1);
    const decided = onDecision.mock.calls[0][0] as Decision;
    // フォーカスは次の未検証セルへ移るので、直前に確定したセルが対象になる
    pressKey('q');
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'flag_consult', fieldId: decided.fieldId }));
    // 押しっぱなしでは繰り返さない
    pressKey('q', { repeat: true });
    expect(onDecision).toHaveBeenCalledTimes(2);
    // 確定済みのセルへフォーカスを戻すと、そのセルが対象になる
    pressKey('k');
    pressKey('q');
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'unflag_consult', fieldId: decided.fieldId }));
    panel.dispose();
  });

  test('キー q: 直前に確定したセルが別のタブにあるときは何もしない', async () => {
    const { panel, onDecision } = await createPanel({}, { consultHint: hintStore(Promise.resolve(true)) });
    pressKey('a');
    panel.root.querySelectorAll<HTMLButtonElement>('.verify__tab')[1]?.click();
    onDecision.mockClear();
    pressKey('q');
    expect(onDecision).not.toHaveBeenCalled();
    panel.dispose();
  });

  test('印のあるセルは判定済みの行・項目の表に札を出し、読み上げ名にも含める', async () => {
    const decisions = [makeDecision(), makeDecision({ action: 'flag_consult' })];
    const list = await createPanel({ decisions }, { consultHint: hintStore(Promise.resolve(true)) });
    const row = cellEl(list.panel.root, KEY_COUNTRY)!;
    expect(row.classList.contains('verify__cell--decided')).toBe(true);
    expect(row.querySelector('.verify__consult-badge')?.textContent).toBe('要相談');
    expect(cellEl(list.panel.root, KEY_TOTAL)!.querySelector('.verify__consult-badge')).toBeNull();
    list.panel.dispose();
    const focus = await createPanel({ decisions }, { layoutMode: 'focus', consultHint: hintStore(Promise.resolve(true)) });
    const buttons = [...focus.panel.root.querySelectorAll<HTMLButtonElement>('.focus-card__matrix-btn')];
    const marked = buttons.filter((button) => button.querySelector('.verify__consult-badge') !== null);
    expect(marked).toHaveLength(1);
    expect(marked[0]!.getAttribute('aria-label')).toMatch(/（要相談）$/);
    focus.panel.dispose();
  });

  test('フォーカスモードは直近判定の帯にもトグルを置き、確定したばかりのセルに印を付けられる', async () => {
    const { panel, onDecision } = await createPanel({}, { layoutMode: 'focus', consultHint: hintStore(Promise.resolve(true)) });
    expect(panel.root.querySelector('#verify-focus-recent')).toBeNull();
    pressKey('a');
    const decided = onDecision.mock.calls[0][0] as Decision;
    const recent = panel.root.querySelector('#verify-focus-recent')!;
    const toggle = recent.querySelector<HTMLButtonElement>('.verify__action--consult')!;
    expect(toggle.disabled).toBe(false);
    toggle.click();
    expect(onDecision).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'flag_consult', fieldId: decided.fieldId }));
    // 帯の直下にメモ欄が出る
    expect(panel.root.querySelector('#verify-focus-recent + .verify__consult .verify__consult-note')).not.toBeNull();
    panel.dispose();
  });
});

describe('要相談の初回案内（issue #425）', () => {
  const hint = (root: ParentNode): HTMLElement | null => root.querySelector('.verify__consult-hint');

  test('初めて値を確定したら直近判定セルのトグルの横に出し、閉じるまで付いて回り、閉じたら記録する', async () => {
    const store = hintStore();
    const { panel } = await createPanel({}, { consultHint: store });
    expect(hint(panel.root)).toBeNull();
    pressKey('a');
    const first = hint(panel.root)!;
    expect(first.getAttribute('role')).toBe('status');
    expect(first.textContent).toContain('迷ったらここで印を付けると、あとでまとめて相談できます');
    // 直近判定セル（元の位置に残るカード）のトグルの直後に出る
    expect(first.previousElementSibling?.querySelector('.verify__action--consult')).not.toBeNull();
    const firstCell = first.closest<HTMLElement>('.verify__cell')!.dataset['cellKey'];
    pressKey('n');
    const second = hint(panel.root)!;
    expect(second.closest<HTMLElement>('.verify__cell')!.dataset['cellKey']).not.toBe(firstCell);
    expect(panel.root.querySelectorAll('.verify__consult-hint')).toHaveLength(1);
    second.querySelector<HTMLButtonElement>('.verify__consult-hint-close')!.click();
    expect(hint(panel.root)).toBeNull();
    expect(store.markSeen).toHaveBeenCalledTimes(1);
    pressKey('n');
    expect(hint(panel.root)).toBeNull();
    panel.dispose();
  });

  test('トグルを押したら案内は消え、閉じた記録を残す（2 回目以降は記録し直さない）', async () => {
    const store = hintStore();
    const { panel } = await createPanel({}, { consultHint: store });
    pressKey('a');
    expect(hint(panel.root)).not.toBeNull();
    pressKey('q');
    expect(hint(panel.root)).toBeNull();
    pressKey('q');
    expect(store.markSeen).toHaveBeenCalledTimes(1);
    panel.dispose();
  });

  test('閉じた記録があれば出さない。記録を読めないときも出さない', async () => {
    const seen = await createPanel({}, { consultHint: hintStore(Promise.resolve(true)) });
    pressKey('a');
    expect(hint(seen.panel.root)).toBeNull();
    seen.panel.dispose();
    const failed = await createPanel({}, { consultHint: hintStore(Promise.reject(new Error('x'))) });
    pressKey('a');
    expect(hint(failed.panel.root)).toBeNull();
    failed.panel.dispose();
  });

  test('記録の保存に失敗しても操作は続けられる', async () => {
    const store = { isSeen: jest.fn(() => Promise.resolve(false)), markSeen: jest.fn(() => Promise.reject(new Error('x'))) };
    const { panel } = await createPanel({}, { consultHint: store });
    pressKey('a');
    hint(panel.root)!.querySelector<HTMLButtonElement>('.verify__consult-hint-close')!.click();
    await flush();
    expect(hint(panel.root)).toBeNull();
    panel.dispose();
  });

  test('フォーカスモードは直近判定の帯の直下に出し、詳細で同じセルを開いているときは詳細側に出す', async () => {
    const { panel } = await createPanel({}, { layoutMode: 'focus', consultHint: hintStore() });
    pressKey('a');
    expect(panel.root.querySelector('#verify-focus-recent + .verify__consult-hint')).not.toBeNull();
    expect(panel.root.querySelector('#verify-focus-detail .verify__consult-hint')).toBeNull();
    // 直近判定セルを詳細で開くと、帯のトグルは消えて詳細側に案内が移る
    pressKey('k');
    expect(panel.root.querySelector('#verify-focus-recent .verify__action--consult')).toBeNull();
    expect(panel.root.querySelector('#verify-focus-detail .verify__consult-hint')).not.toBeNull();
    expect(panel.root.querySelectorAll('.verify__consult-hint')).toHaveLength(1);
    panel.dispose();
  });

  test('既定の記録先は chrome.storage.local のユーザーごとの記録', async () => {
    const chromeMock = (globalThis as unknown as { chrome: { storage: { local: { data: Record<string, unknown> } } } }).chrome;
    delete chromeMock.storage.local.data['consultHintSeenBy'];
    const { panel } = await createPanel();
    pressKey('a');
    hint(panel.root)!.querySelector<HTMLButtonElement>('.verify__consult-hint-close')!.click();
    await flush();
    expect(chromeMock.storage.local.data['consultHintSeenBy']).toEqual([ME]);
    panel.dispose();
    const again = await createPanel();
    pressKey('a');
    expect(hint(again.panel.root)).toBeNull();
    again.panel.dispose();
    delete chromeMock.storage.local.data['consultHintSeenBy'];
  });
});

test('相談一覧のセルキーを指定したディープリンクは同じ entity の該当項目へ移動する', async () => {
  const { panel } = await createPanel({ fields: [makeField(), makeField({ fieldId: 'f-second', fieldLabel: '第二項目', fieldIndex: 2 })] },
    { focusEntityKey: cellKeyOf('f-second', '-'), layoutMode: 'focus' });
  panel.focusEntity(cellKeyOf('f-second', '-'));
  expect(panel.root.querySelector('#verify-focus-detail .verify__cell')?.getAttribute('data-cell-key')).toBe(cellKeyOf('f-second', '-'));
  panel.dispose();
});
