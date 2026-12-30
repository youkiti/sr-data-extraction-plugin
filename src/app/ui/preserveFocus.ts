// 入力中（未コミット）の値・キャレット位置を再描画をまたいで保持する（issue #232）。
// schemaView 等のセル入力は change イベントでしかストアへコミットされない
// （input.addEventListener('change', ...)）。ストア更新のたびに bootstrap の
// store.subscribe が route 全体を replaceChildren で作り直すため、入力中の <input> /
// <textarea> は毎回新しいノードに差し替わり、value がストア由来の値へ巻き戻る
// = 入力途中の文字が消える。preserveScroll.ts（issue #192）と同じ seam に、
// 同じ流儀でテキスト系入力と data-preserve-focus 付きボタンのフォーカスを退避・復元する

/** 復元キーの種別。id があれば id、無ければ aria-label を使う */
type RestoreKeyType = 'id' | 'ariaLabel';

/** 値・キャレット位置の保持対象にするテキスト系要素 */
type TextEditableElement = HTMLInputElement | HTMLTextAreaElement;

interface FocusSnapshotBase {
  /** 退避時の要素参照。復元時に「同一インスタンスが再接続されただけ」かどうかの判定に使う */
  element: Element;
  /** 復元時にタグ名の一致を要求する（id 流用・aria-label 重複による誤復元を防ぐ） */
  tagName: string;
  keyType: RestoreKeyType;
  restoreKey: string;
}

interface TextFocusSnapshot extends FocusSnapshotBase {
  kind?: 'text';
  value: string;
  selectionStart: number | null;
  selectionEnd: number | null;
  /**
   * selection API 非対応の input type（email 等）では selectionDirection が
   * null になる（issue #235）。この場合 selectionStart / selectionEnd も null になり、
   * restoreFocusState 側は setSelectionRange 自体をスキップする（値とフォーカスは復元する）
   */
  selectionDirection: SelectionDirection | null;
}

interface ButtonFocusSnapshot extends FocusSnapshotBase {
  kind: 'button';
  value?: never;
}

export type FocusSnapshot = TextFocusSnapshot | ButtonFocusSnapshot;

/** 明示的にフォーカス保持を指定したボタンだけを対象にする */
function isPreservedButton(element: Element): element is HTMLButtonElement {
  return element instanceof HTMLButtonElement && element.hasAttribute('data-preserve-focus');
}

/**
 * 保護対象にする input type（issue #235）。selection API 対応の text 系
 * （text / search / url / tel / password）に加えて、selection API 非対応
 * （setSelectionRange が InvalidStateError を throw する）だが値・フォーカスの
 * 保持に価値がある email も含める。input.type は type 属性未指定時に 'text' を
 * 返すため、この Set で判定するだけで「type 未指定も対象」という既存挙動も維持される
 */
const TEXT_EDITABLE_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'password', 'email']);

/** textarea、または保護対象 type の input だけを対象にする */
function isTextEditable(element: Element): element is TextEditableElement {
  if (element instanceof HTMLTextAreaElement) {
    return true;
  }
  return element instanceof HTMLInputElement && TEXT_EDITABLE_INPUT_TYPES.has(element.type);
}

/** 再描画前に呼ぶ: テキスト系入力の値・キャレット位置、対象ボタンの復元キーを退避する */
export function captureFocusState(doc: Document): FocusSnapshot | null {
  const active = doc.activeElement;
  if (active === null || (!isTextEditable(active) && !isPreservedButton(active))) {
    return null;
  }
  const id = active.id;
  const ariaLabel = active.getAttribute('aria-label');
  if (id === '' && ariaLabel === null) {
    // 復元キーが無い要素は復元先を特定できないため退避しない
    return null;
  }
  const base: FocusSnapshotBase = {
    element: active,
    tagName: active.tagName,
    keyType: id !== '' ? 'id' : 'ariaLabel',
    restoreKey: id !== '' ? id : (ariaLabel as string),
  };
  if (isPreservedButton(active)) {
    return { ...base, kind: 'button' };
  }
  return {
    ...base,
    value: active.value,
    selectionStart: active.selectionStart,
    selectionEnd: active.selectionEnd,
    selectionDirection: active.selectionDirection,
  };
}

/**
 * 復元先ノードを探す。CSS セレクタ文字列は組み立てない
 * （aria-label は日本語で引用符等が入りうるためエスケープ事故になる）。
 * id は doc.getElementById、aria-label は対象種別の要素を総当たりして属性値を文字列比較する。
 * どちらもタグ名が一致しないものは対象外
 */
function findRestoreTarget(doc: Document, snapshot: FocusSnapshot): TextEditableElement | HTMLButtonElement | null {
  if (snapshot.keyType === 'id') {
    const node = doc.getElementById(snapshot.restoreKey);
    if (node === null || node.tagName !== snapshot.tagName) {
      return null;
    }
    return node as TextEditableElement | HTMLButtonElement;
  }
  const candidates = doc.querySelectorAll<TextEditableElement | HTMLButtonElement>(
    snapshot.kind === 'button' ? 'button' : 'input, textarea',
  );
  for (const candidate of Array.from(candidates)) {
    if (
      candidate.tagName === snapshot.tagName &&
      candidate.getAttribute('aria-label') === snapshot.restoreKey
    ) {
      return candidate;
    }
  }
  return null;
}

/**
 * .value をプログラムから代入すると、ブラウザ内部の「前回の change 以降にユーザーが
 * 変更した」フラグがクリアされる。そのため復元後に 1 文字も追加入力せずフォーカスを外すと
 * native の change が発火せず、値が一度もストアへ入らないまま次の再描画で静かに消える。
 * change が一度も来ないまま blur したときだけ、合成 change を発火してコミット経路
 * （onCommit 配線）へ載せる。native の change が先に来ていれば二重コミットしない
 */
function armCommitGuarantee(node: TextEditableElement, originalValue: string): void {
  let committed = false;
  const handleChange = (): void => {
    committed = true;
  };
  const handleBlur = (): void => {
    node.removeEventListener('change', handleChange);
    if (!committed && node.value !== originalValue) {
      node.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  node.addEventListener('change', handleChange, { once: true });
  node.addEventListener('blur', handleBlur, { once: true });
}

/** 再接続でフォーカスだけが失われても、同じラベルの別の入力欄に復元しない。 */
export function restoreFocusState(doc: Document, snapshot: FocusSnapshot | null): void {
  if (snapshot === null) {
    return;
  }
  if (snapshot.element.isConnected) {
    if (snapshot.kind !== 'button' && doc.activeElement !== snapshot.element) {
      restoreTextFocus(snapshot.element as TextEditableElement, snapshot);
    }
    return;
  }
  const target = findRestoreTarget(doc, snapshot);
  if (target === null) {
    return;
  }
  if (snapshot.kind === 'button') {
    if (isPreservedButton(target) && !target.disabled) {
      target.focus({ preventScroll: true });
    }
    return;
  }
  const node = target as TextEditableElement;
  const originalValue = node.value;
  if (originalValue !== snapshot.value) {
    node.value = snapshot.value;
    armCommitGuarantee(node, originalValue);
  }
  restoreTextFocus(node, snapshot);
}

function restoreTextFocus(node: TextEditableElement, snapshot: TextFocusSnapshot): void {
  // selection API 非対応の input type（email 等）では selectionStart が null で退避されている。
  // その型は毎回 setSelectionRange が InvalidStateError を throw するだけなので、
  // キャレット復元は諦めて値とフォーカスの復元だけ行う（issue #235）
  if (snapshot.selectionStart !== null) {
    try {
      // selectionStart が non-null（= selection API 対応の型）でも、selectionDirection は
      // null になりうる（Safari 系ブラウザ実装の実例あり）。setSelectionRange の第 3 引数は
      // SelectionDirection | undefined しか受け付けないため null → undefined に変換する
      node.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd, snapshot.selectionDirection ?? undefined);
    } catch {
      // 環境によっては setSelectionRange が対応外で throw しうるため握りつぶす
    }
  }
  node.focus({ preventScroll: true });
}
