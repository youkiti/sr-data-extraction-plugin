import { aiCellQuotes } from '../../../../src/features/verification/cellQuotes';
import type { QuoteEditState } from '../../../../src/app/views/verificationCellCard';
// flow 図（mermaid）の描画プレビュー（issue #109 PR5）のセルカード統合テスト。
// renderCell の従来挙動は verificationForm.test.ts / verificationFocusCard.test.ts /
// verificationPanel.test.ts が担うため、ここではプレビュートグルと保存時警告の分岐だけを
// 検証する。mermaid 本体とフロー図プラグインは jest では実体をロードできないため jest.mock で差し替え、
// ラッパー（mermaidPreview.ts）経由の実コードパスを通す
import {
  renderCell,
  renderConsultNote,
  type CellCardHandlers,
  type CellCardModel,
} from '../../../../src/app/views/verificationCellCard';
import { NOT_REPORTED_TOKEN } from '../../../../src/domain/annotation';
import type { Decision } from '../../../../src/domain/decision';
import type { Evidence } from '../../../../src/domain/evidence';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { VerificationCell } from '../../../../src/features/verification/cells';
import { cellKeyOf, emptyCellState } from '../../../../src/features/verification/cellState';
import { quoteKeyOf } from '../../../../src/features/verification/evidenceBundles';
import { setUiLanguage } from '../../../../src/lib/i18n';
import { SQ_TRANSLATIONS_JA } from '../../../../src/lib/rob/sqTranslationsJa';

describe('要相談のメモの保存ボタン', () => {
  afterEach(() => {
    jest.useRealTimers();
    document.body.replaceChildren();
  });

  test.each(['pointerup', 'pointercancel'])('ボタンの外で %s した押下を、後の操作に持ち越さない', (type) => {
    jest.useFakeTimers();
    const cell = makeCell();
    const onConsultNote = jest.fn();
    const root = renderConsultNote(cell,
      { consultFlags: new Map([[cell.cellKey, { note: null } as Decision]]) }, { onConsultNote })!;
    document.body.append(root);
    root.querySelector('input')!.value = '相談内容';
    const save = root.querySelector('button')!;
    save.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true }));
    document.body.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    save.dispatchEvent(new MouseEvent('pointerup', { button: 0, bubbles: true }));
    jest.runOnlyPendingTimers();
    expect(onConsultNote).not.toHaveBeenCalled();
  });

  test.each([
    ['click が届かなくても保存する', 0, false, 1],
    ['click が届けば二重に保存しない', 0, true, 1],
    ['主ボタン以外では保存しない', 2, false, 0],
    ['pointerup だけでは保存しない', null, false, 0],
  ] as const)('%s', (_, button, click, count) => {
    jest.useFakeTimers();
    const cell = makeCell();
    const onConsultNote = jest.fn();
    const consultFlags = new Map([[cell.cellKey, { note: null } as Decision]]);
    const root = renderConsultNote(cell, { consultFlags }, { onConsultNote })!;
    document.body.append(root);
    root.querySelector('input')!.value = '相談内容';
    const save = root.querySelector('button')!;
    if (button !== null) save.dispatchEvent(new MouseEvent('pointerdown', { button, bubbles: true }));
    save.dispatchEvent(new MouseEvent('pointerup', { button: button ?? 0, bubbles: true }));
    expect(onConsultNote).not.toHaveBeenCalled();
    if (click) save.click();
    jest.runOnlyPendingTimers();
    expect(onConsultNote).toHaveBeenCalledTimes(count);
  });
});

test.each([
  ['integer', 'v1/2', '1', 'mismatch'], ['float', 'v1/2', '1.2', 'match'],
  // 1.2 を有効数字 1 桁の 1 に丸めた値は、粗すぎる丸めとして不一致にする
  ['float', 'v1/2', '1', 'mismatch'],
  ['float', 'v1/2', '1.00', 'mismatch'], ['integer', 'v1', '2', 'match'],
  ['float', 'v1', 'text', 'mismatch'], ['float', 'v1/0', '2', 'error'],
] as const)('計算セルの型別比較・再計算表示: %s %s %s', (dataType, formula, value, comparison) => {
  const derivation = { derivationId: 'calc', formula,
    inputs: [{ id: 'v1', label: '人数', value: '2.4' }] };
  if (formula === 'v1') derivation.inputs[0]!.value = '2';
  const evidence = makeEvidence({ value, derivation, quoteSeq: 1 });
  const cell = makeCell({ field: makeField({ fieldName: 'numeric', dataType }), evidence, quotes: [evidence] });
  const root = renderCell(cell, makeModel(), makeHandlers());
  expect(root.querySelector('.verify__badge--calculated')?.textContent).toBe('計算値');
  expect(root.querySelector('.verify__derivation')?.textContent).toContain(`式: ${formula}`);
  expect(root.querySelector('.verify__quotes-theme')?.textContent).toBe(`v1 人数: ${derivation.inputs[0]!.value}`);
  expect(root.querySelector('.verify__derivation--warning') !== null).toBe(comparison !== 'match');
  if (comparison === 'error') expect(root.textContent).toContain('式を評価できません: division_by_zero');
  else if (comparison === 'mismatch') expect(root.textContent).toContain('再計算結果が AI 値と一致しません');
  else expect(root.querySelector('.verify__derivation')?.textContent).toContain(formula === 'v1' ? ' = 2' : ' = 1.2');
});

test('計算入力の失敗・破損を区別し、引用編集を隠し、画像引用はページへジャンプする', () => {
  const derivation = { derivationId: 'calc', formula: 'v1', inputs: [{ id: 'v1', label: '人数', value: '2' }] };
  const evidence = makeEvidence({ derivation, value: '2', quoteSeq: 1, anchorStatus: null });
  const cell = makeCell({ field: makeField({ fieldName: 'numeric', dataType: 'integer' }), evidence, quotes: [evidence] });
  const handlers = makeHandlers();
  const state: QuoteEditState = { quotes: aiCellQuotes({ evidence, quotes: [evidence] }), evidence: [evidence],
    edited: true, newerAiAvailable: true, baseRunId: 'old', saving: false, error: null };
  const model = makeModel({ quoteEdit: new Map([[cell.cellKey, state]]) });
  const root = renderCell(cell, model, handlers);
  expect(root.querySelector('.verify__derivation--warning')).toBeNull();
  expect(root.querySelector('.verify__quote-remove, .verify__quote-reset, .verify__quote-theme-input')).toBeNull();
  root.querySelector<HTMLButtonElement>('.verify__quote-jump')!.click();
  expect(handlers.onJump).toHaveBeenCalledWith(quoteKeyOf(evidence));
  evidence.anchorStatus = 'failed';
  expect(renderCell(cell, model, handlers).querySelector('.verify__derivation--warning')?.textContent)
    .toContain('入力の引用を本文で確認できません');
  evidence.derivationBroken = true;
  expect(renderCell(cell, model, handlers).querySelector('.verify__derivation--warning')?.textContent).toBe('計算の記録を読めません');
  const independent = renderCell(cell, { ...model, quoteEdit: undefined, mode: 'independent', unanchoredAcceptWarning: { cellKey: cell.cellKey, reason: 'derivation' } }, handlers);
  expect(independent.querySelector('.verify__badge--calculated, .verify__derivation, .verify__quote, .verify__unanchored-warning')).toBeNull();
});

test('ページ不明の未照合計算入力にはジャンプボタンを出さない', () => {
  const evidence = makeEvidence({ anchorStatus: null, page: null, quoteSeq: 1,
    derivation: { derivationId: 'calc', formula: 'v1', inputs: [{ id: 'v1', label: '人数', value: '2' }] },
  });
  const root = renderCell(makeCell({ evidence, quotes: [evidence] }), makeModel(), makeHandlers());
  expect(root.querySelector('.verify__quote-jump')).toBeNull();
});

test('引用位置が壊れている計算記録は入力名の代わりに従来の見出しへ戻す', () => {
  const evidence = makeEvidence({ derivation: { derivationId: 'calc', formula: 'v1', inputs: [] }, quoteSeq: 1 });
  const root = renderCell(makeCell({ evidence, quotes: [evidence] }), makeModel(), makeHandlers());
  expect(root.querySelector('.verify__quotes-theme')?.textContent).toBe('（テーマ名なし）');
  evidence.quoteSeq = null;
  expect(renderCell(makeCell({ evidence, quotes: [evidence] }), makeModel(), makeHandlers())
    .querySelector('.verify__quotes-theme')?.textContent).toBe('（テーマ名なし）');
});

test('引用一覧はテーマ・全文・引用別ジャンプと失敗時検索を持ち、再特定は出さない', () => {
  const first = makeEvidence({ quoteSeq: 1, quoteTheme: 'テーマ', quote: 'first' });
  const second = makeEvidence({ quoteSeq: 2, quote: 'second', anchorStatus: 'failed' });
  const third = makeEvidence({ quoteSeq: 3, quote: null, anchorStatus: 'failed' });
  const cell = makeCell({ field: makeField({ fieldName: 'themes', maxQuotes: 3 }), evidence: first, quotes: [first, second, third] });
  const model = makeModel({
    canRelocateQuote: true,
    highlightInfo: new Map([[quoteKeyOf(first), { matchCount: 2, matchIndex: 0 }]]),
  });
  const handlers = makeHandlers();
  const root = renderCell(cell, model, handlers);
  expect(root.textContent).toContain('引用 3 件');
  expect(root.querySelectorAll('ol.verify__quotes > li.verify__quotes-item')).toHaveLength(3);
  expect(root.querySelectorAll('.verify__quotes-theme')[1]?.textContent).toBe('（テーマ名なし）');
  expect(root.textContent).toContain('照合できませんでした');
  root.querySelector<HTMLButtonElement>('.verify__quote-jump')!.click();
  expect(handlers.onJump).toHaveBeenCalledWith(quoteKeyOf(first));
  root.querySelector<HTMLButtonElement>('.verify__quote-cycle')!.click();
  expect(handlers.onCycleMatch).toHaveBeenCalledWith(quoteKeyOf(first));
  root.querySelector<HTMLButtonElement>('.verify__quote-search')!.click();
  expect(handlers.onSearchQuote).toHaveBeenCalledWith('second', quoteKeyOf(second));
  expect(root.querySelector('.verify__quote-relocate')).toBeNull();
  expect(renderCell(cell, { ...model, mode: 'independent' }, handlers).querySelector('.verify__quotes')).toBeNull();
});

const mockInitialize = jest.fn();

test('複数選択はテーマと節と整形値を表示し、メモ欄 Enter で選択全体を保存する', () => {
  const field = makeField({ fieldName: 'sources', dataType: 'enum', allowedValues: 'A|B|Other',
    multiSelect: { exclusiveValues: [], freeTextValues: ['Other'] } });
  const evidence = makeEvidence({ value: 'A|Other: 初期', quoteSeq: 1, quoteTheme: 'A', section: 'Methods' });
  const cell = makeCell({ field, evidence, quotes: [evidence], state: { ...emptyCellState(), status: 'edit', value: 'A|Other: 初期' } });
  const handlers = makeHandlers();
  const root = renderCell(cell, makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }), handlers);
  expect(root.querySelector('.verify__ai-value')!.textContent).toBe('A | Other: 初期');
  expect(root.querySelector('.verify__current-value')!.textContent).toContain('A | Other: 初期');
  expect(root.querySelector('.verify__quotes-theme')!.textContent).toBe('A');
  expect(root.querySelector('.verify__quote-section')!.textContent).toBe('節: Methods');
  const note = root.querySelector<HTMLInputElement>('.verify__note-input')!;
  root.querySelector<HTMLInputElement>('.verify__multi-free-text')!.value = '説明';
  note.value = 'メモ';
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ...init }));
  }
  note.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
  expect(handlers.onConfirmEdit).not.toHaveBeenCalled();
  const parentKey = jest.fn();
  root.addEventListener('keydown', parentKey);
  const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  note.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(true);
  expect(parentKey).not.toHaveBeenCalled();
  expect(handlers.onConfirmEdit).toHaveBeenLastCalledWith(cell.cellKey, 'edit', 'A|Other: 説明', 'メモ');
  note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  root.querySelector<HTMLButtonElement>('.verify__edit-cancel')!.click();
  expect(handlers.onCancelEdit).toHaveBeenCalledTimes(2);
  const blank = renderCell(makeCell({ field, evidence: null }), makeModel({ mode: 'independent', editing: { cellKey: cell.cellKey, action: 'edit' } }), handlers);
  blank.querySelector('.verify__note-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(handlers.onConfirmEdit).toHaveBeenCalledTimes(1);
  expect(renderCell(cell, makeModel({ mode: 'independent' }), handlers).querySelector('.verify__quote-section')).toBeNull();
});

test.each([null, 2])('引用一覧のテーマ名は項目定義が複数引用のときだけ表示する: %j', (maxQuotes) => {
  const quotes = [
    makeEvidence({ evidenceId: 'first', quoteSeq: 1, quote: 'Sleep efficiency (%)' }),
    makeEvidence({ evidenceId: 'second', quoteSeq: 2, quote: 'CBT-I 66.12 (1.37)', page: 5 }),
  ];
  const cell = makeCell({ field: makeField({ maxQuotes }), evidence: quotes[0]!, quotes });
  const handlers = makeHandlers();
  const root = renderCell(cell, makeModel({
    canRelocateQuote: true,
    highlightInfo: new Map(quotes.map((quote) => [quoteKeyOf(quote), { matchCount: 1, matchIndex: 0 }])),
  }), handlers);
  expect(root.querySelectorAll('.verify__quotes-theme')).toHaveLength(maxQuotes === null ? 0 : 2);
  expect(root.textContent).toContain('引用 2 件');
  const buttons = root.querySelectorAll<HTMLButtonElement>('.verify__quote-jump');
  expect(buttons).toHaveLength(2);
  buttons.forEach((button, index) => {
    button.click();
    expect(handlers.onJump).toHaveBeenLastCalledWith(quoteKeyOf(quotes[index]!));
  });
  expect(root.querySelector('.verify__quote-relocate')).toBeNull();
});
const mockParse = jest.fn();
const mockRender = jest.fn();

jest.mock('@mermaid-js/diagram-flowchart', () => ({
  __esModule: true,
  flowchart: {},
}));

jest.mock('@mermaid-js/mermaid-base', () => ({
  __esModule: true,
  default: {
    initialize: mockInitialize,
    registerPlugins: jest.fn(),
    parse: mockParse,
    render: mockRender,
  },
}));

const FLOW_SOURCE = 'flowchart TD\n  A[Enrolled 100] --> B[Analyzed 90]';

function makeField(overrides: Partial<SchemaField> = {}): SchemaField {
  return {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldId: 'f-flow',
    fieldIndex: 1,
    section: 'risk_of_bias_quadas3',
    fieldName: 'quadas3_flow_diagram',
    fieldLabel: 'QUADAS-3 フロー図（mermaid）',
    entityLevel: 'study',
    dataType: 'text',
    unit: null,
    allowedValues: null,
    required: false,
    extractionInstruction: 'mermaid flowchart TD ソースを構成する',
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
    evidenceId: 'ev-flow',
    runId: 'run-1',
    studyId: 'study-1',
    documentId: 'doc-1',
    fieldId: 'f-flow',
    entityKey: '-',
    value: FLOW_SOURCE,
    notReported: false,
    quote: 'Figure 1. Participant flow',
    page: 1,
    confidence: 'high',
    anchorStatus: 'exact',
    bboxPage: null,
    bbox: null,
    relocatedFrom: null,
    ...overrides,
  };
}

function makeCell(overrides: Partial<VerificationCell> = {}): VerificationCell {
  const field = overrides.field ?? makeField();
  const entityKey = overrides.entityKey ?? '-';
  return {
    quotes: [],
    cellKey: cellKeyOf(field.fieldId, entityKey),
    field,
    entityKey,
    evidence: makeEvidence({ fieldId: field.fieldId }),
    state: emptyCellState(),
    ...overrides,
  };
}

function makeModel(overrides: Partial<CellCardModel> = {}): CellCardModel {
  return {
    focusedCellKey: null,
    editing: null,
    expandedDecidedKey: null,
    highlightInfo: new Map(),
    canSearchText: true,
    consistencyWarnings: new Map(),
    robAlgorithmInfo: new Map(),
    ...overrides,
  };
}

function makeHandlers(): jest.Mocked<CellCardHandlers> {
  return {
    onFocusCell: jest.fn(),
    onAccept: jest.fn(),
    onStartEdit: jest.fn(),
    onConfirmEdit: jest.fn(),
    onCancelEdit: jest.fn(),
    onNotReported: jest.fn(),
    onUndo: jest.fn(),
    onJump: jest.fn(),
    onSearchQuote: jest.fn(),
    onCycleMatch: jest.fn(),
    onRelocateQuote: jest.fn(),
    onCollapseDecided: jest.fn(),
  };
}

function render(cell: VerificationCell, model: CellCardModel = makeModel()): HTMLElement {
  const node = renderCell(cell, model, makeHandlers());
  document.body.replaceChildren(node);
  return node;
}

/** details のプレビュートグルを開いて toggle イベントを発火する（jsdom はクリック開閉を模さない） */
function openToggle(root: HTMLElement): HTMLDetailsElement {
  const details = root.querySelector<HTMLDetailsElement>('.verify__mermaid-toggle') as HTMLDetailsElement;
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  return details;
}

/** 遅延ロード（dynamic import 相当）→ 描画 → then の非同期チェーンを全部流す */
async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  document.body.replaceChildren();
  setUiLanguage('ja');
});

describe('SQ の設問と回答の表示', () => {
  const question = 'Was the allocation sequence random?';
  const instruction = `Review context: trial. RoB 2 signaling question 1.1: "${question}" Answer with exactly one of: y / py / pn / n / ni / na.`;
  const field = makeField({
    fieldName: 'rob2_sq1_1', dataType: 'enum',
    allowedValues: 'y|py|pn|n|ni|na', extractionInstruction: instruction,
  });

  test('ヘッダ直後に原文・参考訳・条件を出し、抽出指示は畳んだまま残す', () => {
    const condition = 'SQ 1.1 が y のときのみ回答する';
    const root = render(makeCell({ field: { ...field, extractionInstruction:
      `${instruction} この設問は条件付きです（${condition}）。条件を満たさない場合は na と回答してください。`,
    } }));
    const block = root.querySelector('.verify__sq-question');
    expect(root.children[1]).toBe(block);
    expect(block?.nextElementSibling?.classList.contains('verify__ai')).toBe(true);
    expect(block?.querySelector('[lang="en"]')?.textContent).toBe(question);
    expect(block?.querySelector('[lang="ja"]')?.textContent).toContain(SQ_TRANSLATIONS_JA[question]);
    expect(block?.querySelector('small')?.textContent).toBe('（参考訳。公式の日本語版ではありません）');
    expect(block?.querySelector('.verify__sq-question-condition')?.textContent).toBe(`条件付き: ${condition}`);
    expect(root.querySelector<HTMLDetailsElement>('.verify__instruction-toggle')?.open).toBe(false);
  });

  test('英語 UI では訳を出さず、条件の見出しは英語にする', () => {
    setUiLanguage('en');
    const root = render(makeCell({ field: { ...field, extractionInstruction:
      `${instruction} この設問は条件付きです（条件）。条件を満たさない場合は na`,
    } }));
    expect(root.querySelector('.verify__sq-question-original')?.textContent).toBe(question);
    expect(root.querySelector('.verify__sq-question-translation')).toBeNull();
    expect(root.querySelector('.verify__sq-question-condition')?.textContent).toBe('Conditional: 条件');
  });

  test('未知の原文には訳を出さず、条件なしなら条件の行も出さない', () => {
    const root = render(makeCell({ field: { ...field, extractionInstruction: instruction.replace(question, 'Edited question?') } }));
    expect(root.querySelector('.verify__sq-question-original')?.textContent).toBe('Edited question?');
    expect(root.querySelector('.verify__sq-question-translation')).toBeNull();
    expect(root.querySelector('.verify__sq-question-condition')).toBeNull();
  });

  test('SQ 以外はブロックも略号の補足も出さない', () => {
    const root = render(makeCell({ evidence: makeEvidence({ value: 'y' }) }));
    expect(root.querySelector('.verify__sq-question')).toBeNull();
    expect(root.querySelector('.verify__ai-value')?.textContent).toBe('y');
  });

  test.each([
    ['y', 'はい', 'Yes'], ['py', 'おそらくはい', 'Probably yes'],
    ['pn', 'おそらくいいえ', 'Probably no'], ['n', 'いいえ', 'No'],
    ['ni', '情報なし', 'No information'], ['na', '該当なし', 'Not applicable'],
  ])('AI 値と確定値の %s に両言語の意味を添え、元の値を保持する', (value, ja, en) => {
    const cell = makeCell({ field, evidence: makeEvidence({ value }), state: { status: 'edit', value, stack: [] } });
    for (const language of ['ja', 'en'] as const) {
      setUiLanguage(language);
      const root = render(cell);
      const expected = language === 'ja' ? `${value}（${ja}）` : `${value} (${en})`;
      expect(root.querySelector('.verify__ai-value')?.textContent).toBe(expected);
      expect(root.querySelector('.verify__current-value')?.textContent).toContain(expected);
      expect(cell.evidence?.value).toBe(value);
      expect(cell.state.value).toBe(value);
    }
  });

  test.each(['custom', 'toString', null])('SQ でも既定の略号以外は従来の表示: %s', (value) => {
    const root = render(makeCell({ field, evidence: makeEvidence({ value }) }));
    expect(root.querySelector('.verify__ai-value')?.textContent).toBe(value ?? '（値なし）');
  });

  test('独立入力でも設問と全文の指示を表示し、AI 値は出さない', () => {
    const root = render(makeCell({ field }), makeModel({ mode: 'independent' }));
    expect(root.querySelector('.verify__sq-question-original')?.textContent).toBe(question);
    expect(root.querySelector('.verify__sq-question-translation')?.textContent).toContain(SQ_TRANSLATIONS_JA[question]);
    expect(root.querySelector('.verify__instruction')?.textContent).toContain(instruction);
    expect(root.querySelector('.verify__ai')).toBeNull();
  });
});

describe('flow 図（mermaid）プレビュートグルの表示条件', () => {
  test('対象フィールド + AI 値あり: 既定で畳んだトグルと描画中プレースホルダを出す', () => {
    const root = render(makeCell());
    const details = root.querySelector<HTMLDetailsElement>('.verify__mermaid-toggle');
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(details?.querySelector('summary')?.textContent).toBe('図をプレビュー');
    expect(details?.querySelector('.verify__mermaid-preview')?.textContent).toBe(
      '図を描画しています…',
    );
  });

  test('非対象フィールドには出ない', () => {
    const root = render(
      makeCell({ field: makeField({ fieldId: 'f-total', fieldName: 'mortality_pct' }) }),
    );
    expect(root.querySelector('.verify__mermaid-toggle')).toBeNull();
  });

  test('表示値なし（AI 抽出なし + 未判定）には出ない', () => {
    const root = render(makeCell({ evidence: null }));
    expect(root.querySelector('.verify__mermaid-toggle')).toBeNull();
  });

  test('AI 値が未報告のときは出ない', () => {
    const root = render(makeCell({ evidence: makeEvidence({ notReported: true, value: null }) }));
    expect(root.querySelector('.verify__mermaid-toggle')).toBeNull();
  });

  test('判定確定値が未報告トークンのときは出ない', () => {
    const root = render(
      makeCell({
        evidence: null,
        state: { status: 'not_reported', value: NOT_REPORTED_TOKEN, stack: [] },
      }),
    );
    expect(root.querySelector('.verify__mermaid-toggle')).toBeNull();
  });

  test('独立入力モード: AI 値しか無いセルには出ず、人間の入力値には出る（AI 値非表示の原則）', () => {
    const withAiOnly = render(makeCell(), makeModel({ mode: 'independent' }));
    expect(withAiOnly.querySelector('.verify__mermaid-toggle')).toBeNull();

    const withHumanValue = render(
      makeCell({ state: { status: 'edit', value: FLOW_SOURCE, stack: [] } }),
      makeModel({ mode: 'independent' }),
    );
    expect(withHumanValue.querySelector('.verify__mermaid-toggle')).not.toBeNull();
  });
});

describe('flow 図（mermaid）プレビューの描画', () => {
  test('開くと表示値（判定確定値 > AI 値）で描画し、SVG に項目ラベルの aria-label を与える', async () => {
    mockRender.mockResolvedValue({ svg: '<svg><g>flow</g></svg>' });
    const decided = 'flowchart TD\n  X --> Y';
    const root = render(makeCell({ state: { status: 'edit', value: decided, stack: [] } }));
    openToggle(root);
    await flush();
    // 判定確定値が AI 値より優先される
    expect(mockRender).toHaveBeenCalledTimes(1);
    expect(mockRender.mock.calls[0]?.[1]).toBe(decided);
    const svg = root.querySelector('.verify__mermaid-preview svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('aria-label')).toBe('QUADAS-3 フロー図（mermaid）');
  });

  test('SVG 要素を含まない描画結果でも落ちない（防御）', async () => {
    mockRender.mockResolvedValue({ svg: '<div>svg なし</div>' });
    const root = render(makeCell());
    openToggle(root);
    await flush();
    expect(root.querySelector('.verify__mermaid-preview')?.textContent).toBe('svg なし');
  });

  test('描画は開いた 1 回だけ走る（再度の toggle・閉じた状態の toggle では走らない）', async () => {
    mockRender.mockResolvedValue({ svg: '<svg></svg>' });
    const root = render(makeCell());
    const details = root.querySelector<HTMLDetailsElement>('.verify__mermaid-toggle') as HTMLDetailsElement;
    // 閉じたままの toggle（open=false）は何もしない
    details.dispatchEvent(new Event('toggle'));
    expect(mockRender).not.toHaveBeenCalled();
    openToggle(root);
    details.dispatchEvent(new Event('toggle'));
    await flush();
    expect(mockRender).toHaveBeenCalledTimes(1);
  });

  test('構文エラー: エラーメッセージ表示へフォールバックする', async () => {
    mockRender.mockRejectedValue(new Error('No diagram type detected'));
    const root = render(makeCell({ evidence: makeEvidence({ value: 'not mermaid' }) }));
    openToggle(root);
    await flush();
    const error = root.querySelector('.verify__mermaid-error');
    expect(error?.textContent).toBe(
      'mermaid の構文エラーのため描画できません: No diagram type detected',
    );
  });
});

describe('mermaid 対象フィールドの複数行編集入力（issue #170）', () => {
  test('mermaid 対象フィールドの edit では textarea.verify__edit-input が描画される', () => {
    const cell = makeCell();
    const root = render(
      cell,
      makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }),
    );
    const textarea = root.querySelector('.verify__edit-input');
    expect(textarea?.tagName).toBe('TEXTAREA');
    expect(textarea?.classList.contains('verify__edit-input--multiline')).toBe(true);
    expect(textarea?.getAttribute('rows')).toBe('6');
    expect(textarea?.getAttribute('aria-label')).toBe('QUADAS-3 フロー図（mermaid） の値');
    const hint = root.querySelector('.verify__edit-hint');
    expect(hint?.textContent).toBe('Enter で改行 / Ctrl+Enter（Mac は Cmd+Enter）で確定');
    // ヒントは textarea と aria-describedby で紐付き、DOM 順も textarea 直後（読み上げ順）
    expect(hint?.id).toBe('verify-edit-hint');
    expect(textarea?.getAttribute('aria-describedby')).toBe('verify-edit-hint');
    const editor = root.querySelector('.verify__editor');
    const order = Array.from(editor?.children ?? []).map((node) => node.className);
    expect(order).toEqual([
      'verify__note-input',
      'verify__edit-input verify__edit-input--multiline',
      'verify__edit-hint',
      'verify__edit-confirm',
      'verify__edit-cancel',
    ]);
  });

  test('非対象フィールドでは input.verify__edit-input のまま（ヒント・aria-describedby も出ない）', () => {
    const cell = makeCell({ field: makeField({ fieldId: 'f-total', fieldName: 'mortality_pct' }) });
    const root = render(
      cell,
      makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }),
    );
    const input = root.querySelector('.verify__edit-input');
    expect(input?.tagName).toBe('INPUT');
    expect(input?.classList.contains('verify__edit-input--multiline')).toBe(false);
    expect(input?.getAttribute('aria-describedby')).toBeNull();
    expect(root.querySelector('.verify__edit-hint')).toBeNull();
  });

  test('複数行値を入れて Ctrl+Enter → onConfirmEdit が改行入りの値で呼ばれる', () => {
    const cell = makeCell();
    const handlers = makeHandlers();
    const node = renderCell(cell, makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }), handlers);
    document.body.replaceChildren(node);
    const textarea = node.querySelector<HTMLTextAreaElement>('.verify__edit-input') as HTMLTextAreaElement;
    const multiline = 'flowchart TD\n  A --> B\n  B --> C';
    textarea.value = multiline;
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    expect(handlers.onConfirmEdit).toHaveBeenCalledWith(cell.cellKey, 'edit', multiline, null);
  });

  test('Cmd(Meta)+Enter でも確定する', () => {
    const cell = makeCell();
    const handlers = makeHandlers();
    const node = renderCell(cell, makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }), handlers);
    document.body.replaceChildren(node);
    const textarea = node.querySelector<HTMLTextAreaElement>('.verify__edit-input') as HTMLTextAreaElement;
    textarea.value = 'flowchart TD\n  A --> B';
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
    expect(handlers.onConfirmEdit).toHaveBeenCalledWith(
      cell.cellKey,
      'edit',
      'flowchart TD\n  A --> B',
      null,
    );
  });

  test('Enter 単独では onConfirmEdit が呼ばれず、preventDefault もされない（改行を許す）', () => {
    const cell = makeCell();
    const handlers = makeHandlers();
    const node = renderCell(cell, makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }), handlers);
    document.body.replaceChildren(node);
    const textarea = node.querySelector<HTMLTextAreaElement>('.verify__edit-input') as HTMLTextAreaElement;
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    textarea.dispatchEvent(event);
    expect(handlers.onConfirmEdit).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  test('Escape → onCancelEdit（1 行 input と同じ）', () => {
    const cell = makeCell();
    const handlers = makeHandlers();
    const node = renderCell(cell, makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }), handlers);
    document.body.replaceChildren(node);
    const textarea = node.querySelector<HTMLTextAreaElement>('.verify__edit-input') as HTMLTextAreaElement;
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(handlers.onCancelEdit).toHaveBeenCalledTimes(1);
  });

  test('reject アクションでも textarea になり、白紙から手入力を確定できる', () => {
    const cell = makeCell();
    const handlers = makeHandlers();
    const node = renderCell(cell, makeModel({ editing: { cellKey: cell.cellKey, action: 'reject' } }), handlers);
    document.body.replaceChildren(node);
    const textarea = node.querySelector<HTMLTextAreaElement>('.verify__edit-input') as HTMLTextAreaElement;
    expect(textarea.value).toBe('');
    textarea.value = 'flowchart TD\n  X --> Y';
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    expect(handlers.onConfirmEdit).toHaveBeenCalledWith(
      cell.cellKey,
      'reject',
      'flowchart TD\n  X --> Y',
      null,
    );
  });
});

describe('flow 図（mermaid）の保存時構文チェック警告', () => {
  test('警告マップに載ったセルへ role=note の警告を出す', () => {
    const cell = makeCell();
    const root = render(
      cell,
      makeModel({ mermaidWarnings: new Map([[cell.cellKey, 'Parse error on line 2']]) }),
    );
    const warning = root.querySelector('.verify__mermaid-warning');
    expect(warning?.getAttribute('role')).toBe('note');
    expect(warning?.textContent).toBe(
      '⚠ 保存した値に mermaid の構文エラーがあります: Parse error on line 2',
    );
  });

  test('警告が無ければ出さない（警告マップ省略時も含む）', () => {
    expect(render(makeCell()).querySelector('.verify__mermaid-warning')).toBeNull();
    expect(
      render(makeCell(), makeModel({ mermaidWarnings: new Map() })).querySelector(
        '.verify__mermaid-warning',
      ),
    ).toBeNull();
  });
});

describe('enum 項目の許容値チップ（issue #254）', () => {
  const ENUM_FIELD: Partial<SchemaField> = {
    fieldId: 'f-rob',
    fieldName: 'rob_d1_judgement',
    fieldLabel: 'D1 判定',
    dataType: 'enum',
    allowedValues: 'low|some_concerns|high',
  };

  function makeEnumCell(overrides: Partial<VerificationCell> = {}): VerificationCell {
    const field = makeField(ENUM_FIELD);
    return makeCell({
      field,
      evidence: makeEvidence({ fieldId: field.fieldId, value: 'low' }),
      ...overrides,
    });
  }

  test('修正モードでは自由入力ではなく許容値チップ列が出る', () => {
    const cell = makeEnumCell();
    const root = render(cell, makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }));
    expect(root.querySelector('.verify__enum-choices')).not.toBeNull();
    expect(root.querySelector('.verify__edit-input')).toBeNull();
  });

  test('チップのクリックで onConfirmEdit がその値で呼ばれる', () => {
    const cell = makeEnumCell();
    const handlers = makeHandlers();
    const node = renderCell(
      cell,
      makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }),
      handlers,
    );
    document.body.replaceChildren(node);
    (node.querySelectorAll('.verify__enum-chip')[2] as HTMLButtonElement).click();
    expect(handlers.onConfirmEdit).toHaveBeenCalledWith(cell.cellKey, 'edit', 'high', null);
  });

  test('キャンセルボタンは onCancelEdit を呼ぶ', () => {
    const cell = makeEnumCell();
    const handlers = makeHandlers();
    const node = renderCell(
      cell,
      makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }),
      handlers,
    );
    document.body.replaceChildren(node);
    (node.querySelector('.verify__edit-cancel') as HTMLButtonElement).click();
    expect(handlers.onCancelEdit).toHaveBeenCalled();
  });

  test('「その他」の候補は model.enumCandidates の許容値外だけを載せる', () => {
    const cell = makeEnumCell();
    const root = render(
      cell,
      makeModel({
        editing: { cellKey: cell.cellKey, action: 'edit' },
        // 'low' は許容値内なので候補に出さない
        enumCandidates: new Map([['f-rob', ['low', 'low risk']]]),
      }),
    );
    (root.querySelector('.verify__enum-chip--other') as HTMLButtonElement).click();
    const listId = (root.querySelector('.verify__edit-input') as HTMLInputElement).getAttribute(
      'list',
    ) as string;
    const options = [
      ...(root.querySelector(`#${listId}`) as HTMLElement).querySelectorAll('option'),
    ].map((option) => option.value);
    expect(options).toEqual(['low risk']);
  });

  test('mermaid 対象フィールドが enum でも複数行 textarea を優先する（issue #170 の保護）', () => {
    const field = makeField({ ...ENUM_FIELD, fieldName: 'quadas3_flow_diagram' });
    const cell = makeCell({ field, evidence: makeEvidence({ fieldId: field.fieldId }) });
    const root = render(cell, makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }));
    expect(root.querySelector('.verify__enum-choices')).toBeNull();
    expect(root.querySelector('.verify__edit-input--multiline')).not.toBeNull();
  });

  test('確定値が許容値外なら role=note の警告を出す（owner には `#/schema` 導線つき）', () => {
    const cell = makeEnumCell({
      state: { ...emptyCellState(), status: 'edit', value: 'low risk' },
    });
    const root = render(cell, makeModel({ canEditSchema: true }));
    const note = root.querySelector('.verify__enum-out-of-range');
    expect(note?.getAttribute('role')).toBe('note');
    expect(note?.querySelector('a')?.getAttribute('href')).toBe('#/schema');
  });

  test('確定値が許容値内・未判定なら警告を出さない', () => {
    const decided = makeEnumCell({ state: { ...emptyCellState(), status: 'accept', value: 'low' } });
    expect(render(decided).querySelector('.verify__enum-out-of-range')).toBeNull();
    // 未判定セルは AI 値が許容値外でも警告しない（人の確定値ではないため）
    const unverified = makeEnumCell({ evidence: makeEvidence({ fieldId: 'f-rob', value: 'low risk' }) });
    expect(render(unverified).querySelector('.verify__enum-out-of-range')).toBeNull();
  });
});

test.each(['edit', 'reject'] as const)(
  'メモをすべての確定経路で渡し、Escape で破棄する（%s）',
  (action) => {
    const cell = makeCell({ field: makeField({ fieldName: 'value' }) });
    const handlers = makeHandlers();
    const node = renderCell(
      cell,
      makeModel({ editing: { cellKey: cell.cellKey, action } }),
      handlers,
    );
    const note = node.querySelector<HTMLInputElement>('.verify__note-input')!;
    const input = node.querySelector<HTMLInputElement>('.verify__edit-input')!;
    expect(note.getAttribute('aria-label')).toBe('判定メモ（任意）');
    expect(note.getAttribute('placeholder')).toBe('判定の理由や、抽出指示の改善点（任意）');
    note.value = '  判定メモ  ';
    input.value = '値';
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(handlers.onConfirmEdit).not.toHaveBeenCalled();
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(handlers.onConfirmEdit).toHaveBeenLastCalledWith(cell.cellKey, action, '値', '判定メモ');
    (node.querySelector('.verify__edit-confirm') as HTMLButtonElement).click();
    expect(handlers.onConfirmEdit).toHaveBeenLastCalledWith(cell.cellKey, action, '値', '判定メモ');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(handlers.onConfirmEdit).toHaveBeenLastCalledWith(cell.cellKey, action, '値', '判定メモ');
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(handlers.onCancelEdit).toHaveBeenCalledTimes(1);
  },
);

test('enum のメモはチップ・自由入力の切替後も保持し、Enter と Escape を扱う', () => {
  const cell = makeCell({
    field: makeField({ fieldName: 'value', dataType: 'enum', allowedValues: 'low|high' }),
    evidence: makeEvidence({ value: 'low' }),
  });
  const handlers = makeHandlers();
  const node = renderCell(
    cell,
    makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }),
    handlers,
  );
  const note = node.querySelector<HTMLInputElement>('.verify__note-input')!;
  note.value = ' チップのメモ ';
  note.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
  expect(handlers.onConfirmEdit).not.toHaveBeenCalled();
  const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
  note.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(true);
  expect(handlers.onConfirmEdit).not.toHaveBeenCalled();
  (node.querySelector('.verify__enum-chip') as HTMLButtonElement).click();
  expect(handlers.onConfirmEdit).toHaveBeenLastCalledWith(
    cell.cellKey,
    'edit',
    'low',
    'チップのメモ',
  );
  (node.querySelector('.verify__enum-chip--other') as HTMLButtonElement).click();
  expect(node.querySelector('.verify__note-input')).toBe(note);
  node.querySelector<HTMLInputElement>('.verify__edit-input')!.value = 'custom';
  note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(handlers.onConfirmEdit).toHaveBeenLastCalledWith(
    cell.cellKey,
    'edit',
    'custom',
    'チップのメモ',
  );
  note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(handlers.onCancelEdit).toHaveBeenCalledTimes(1);
  const emptyCell = makeCell({ field: cell.field, evidence: null });
  const empty = renderCell(
    emptyCell,
    makeModel({ editing: { cellKey: emptyCell.cellKey, action: 'edit' } }),
    handlers,
  );
  empty
    .querySelector('.verify__note-input')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(handlers.onConfirmEdit).toHaveBeenCalledTimes(2);
});

test.each([true, false])(
  'IME の変換確定 Enter はメモと値の保存操作にしない（列挙値: %s）',
  (enumMode) => {
    const cell = makeCell({
      evidence: null,
      field: makeField({
        fieldName: 'value',
        dataType: enumMode ? 'enum' : 'text',
        allowedValues: enumMode ? 'low|high' : null,
      }),
    });
    const handlers = makeHandlers();
    const node = renderCell(
      cell,
      makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }),
      handlers,
    );
    if (enumMode) (node.querySelector('.verify__enum-chip--other') as HTMLButtonElement).click();
    const note = node.querySelector<HTMLInputElement>('.verify__note-input')!;
    const input = node.querySelector<HTMLInputElement>('.verify__edit-input')!;
    note.value = '理由';
    input.value = '値';
    for (const target of [note, input]) {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229 }));
    }
    expect(handlers.onConfirmEdit).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(handlers.onConfirmEdit).toHaveBeenCalledWith(cell.cellKey, 'edit', '値', '理由');
  },
);

test.each([null, 'A', 'outside'])('引用の選択肢は現在値を保持し、変更・削除を引用 ID で通知する: %s', (theme) => {
  const evidence = makeEvidence({ quote: 'text', quoteTheme: theme });
  const cell = makeCell({ field: makeField({ dataType: 'enum', allowedValues: 'A|B',
    multiSelect: { exclusiveValues: [], freeTextValues: [] } }), evidence });
  const state: QuoteEditState = { quotes: aiCellQuotes({ evidence, quotes: [] }), evidence: [evidence],
    edited: false, newerAiAvailable: false, saving: false, error: null, baseRunId: 'run-1' };
  const onQuoteTheme = jest.fn();
  const onQuoteRemove = jest.fn();
  const root = renderCell(cell, makeModel({ quoteEdit: new Map([[cell.cellKey, state]]) }),
    { ...makeHandlers(), onQuoteTheme, onQuoteRemove });
  const select = root.querySelector<HTMLSelectElement>('.verify__quote-theme-select')!;
  expect(select.value).toBe(theme ?? '');
  select.value = 'B';
  select.dispatchEvent(new Event('change'));
  expect(onQuoteTheme).toHaveBeenCalledWith(cell.cellKey, evidence.evidenceId, 'B');
  root.querySelector<HTMLButtonElement>('.verify__quote-remove')!.click();
  expect(onQuoteRemove).toHaveBeenCalledWith(cell.cellKey, evidence.evidenceId);
});

test('人が追加した引用のバッジとテーマ入力を表示する', () => {
  const evidence = makeEvidence({ quote: 'human text', quoteSeq: 1 });
  const cell = makeCell({ field: makeField({ maxQuotes: 3 }), evidence });
  const quotes = aiCellQuotes({ evidence, quotes: [] }).map((quote) => ({ ...quote, source: 'human' as const }));
  const state: QuoteEditState = { quotes, evidence: [evidence], edited: true,
    newerAiAvailable: false, saving: false, error: null, baseRunId: null };
  const onQuoteTheme = jest.fn();
  const root = renderCell(cell, makeModel({ quoteEdit: new Map([[cell.cellKey, state]]) }),
    { ...makeHandlers(), onQuoteTheme });
  expect(root.querySelector('.verify__quote-source')?.textContent).toBe('人が追加');
  const input = root.querySelector<HTMLInputElement>('.verify__quote-theme-input')!;
  expect(input.value).toBe('');
  input.value = 'theme';
  input.dispatchEvent(new Event('change'));
  expect(onQuoteTheme).toHaveBeenCalledWith(cell.cellKey, evidence.evidenceId, 'theme');
});

test('空の未編集引用モデルは従来どおり引用領域を出さない', () => {
  const cell = makeCell({ evidence: null });
  const state: QuoteEditState = { quotes: [], evidence: [], edited: false,
    newerAiAvailable: false, saving: false, error: null, baseRunId: null };
  const root = renderCell(cell, makeModel({ quoteEdit: new Map([[cell.cellKey, state]]) }), makeHandlers());
  expect(root.querySelector('.verify__quote')).toBeNull();
  expect(root.querySelector('.verify__quote-remove')).toBeNull();
});


test('boolean の AI 値と判定値を読み替え、編集入力と保存は元の形式を保つ', () => {
  const cell = makeCell({ field: makeField({ dataType: 'boolean', fieldName: 'term_defined' }),
    evidence: makeEvidence({ value: 'FALSE' }),
    state: { ...emptyCellState(), status: 'edit', value: 'TRUE' } });
  const handlers = makeHandlers();
  const root = renderCell(cell, makeModel({ editing: { cellKey: cell.cellKey, action: 'edit' } }), handlers);
  expect(root.querySelector('.verify__ai-value')?.textContent).toBe('いいえ');
  expect(root.querySelector('.verify__current-value')?.textContent).toContain('はい');
  const input = root.querySelector<HTMLInputElement>('.verify__edit-input')!;
  expect(input.value).toBe('TRUE');
  input.value = 'FALSE';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  expect(handlers.onConfirmEdit).toHaveBeenCalledWith(cell.cellKey, 'edit', 'FALSE', null);
  expect(cell.evidence!.value).toBe('FALSE');
  expect(cell.state.value).toBe('TRUE');
});
