// ストア再描画をまたぐ入力中（未コミット）の値・キャレット位置の退避・復元（issue #232）。
// preserveScroll.test.ts と同じ体裁: モジュール単体の分岐を全部踏む
import { captureFocusState, restoreFocusState, type FocusSnapshot } from '../../../../src/app/ui/preserveFocus';

afterEach(() => {
  document.body.replaceChildren();
});

describe('captureFocusState', () => {
  test('activeElement が無い document では null を返す', () => {
    const detachedDoc = document.implementation.createHTMLDocument('t');
    detachedDoc.body.remove();
    expect(captureFocusState(detachedDoc)).toBeNull();
  });

  test('フォーカス対象が無ければ（body がアクティブ）null を返す', () => {
    document.body.focus();
    expect(captureFocusState(document)).toBeNull();
  });

  test('チェックボックス（テキスト系でない input）はフォーカス中でも対象外', () => {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.id = 'cb';
    document.body.append(checkbox);
    checkbox.focus();
    expect(captureFocusState(document)).toBeNull();
  });

  test('type 未指定の input はテキスト系として扱う', () => {
    const input = document.createElement('input');
    input.id = 'no-type';
    input.value = 'abc';
    document.body.append(input);
    input.focus();
    const snapshot = captureFocusState(document);
    expect(snapshot).not.toBeNull();
    expect(snapshot?.tagName).toBe('INPUT');
    expect(snapshot?.value).toBe('abc');
  });

  test('textarea はテキスト系として対象になる', () => {
    const textarea = document.createElement('textarea');
    textarea.id = 'ta';
    textarea.value = 'メモ';
    document.body.append(textarea);
    textarea.setSelectionRange(1, 2, 'forward');
    textarea.focus();
    const snapshot = captureFocusState(document);
    expect(snapshot).toEqual({
      element: textarea,
      tagName: 'TEXTAREA',
      keyType: 'id',
      restoreKey: 'ta',
      value: 'メモ',
      selectionStart: 1,
      selectionEnd: 2,
      selectionDirection: 'forward',
    });
  });

  test('id があれば id を復元キーにする', () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'with-id';
    input.setAttribute('aria-label', '無視されるはずのラベル');
    document.body.append(input);
    input.focus();
    const snapshot = captureFocusState(document);
    expect(snapshot?.keyType).toBe('id');
    expect(snapshot?.restoreKey).toBe('with-id');
  });

  test('id が無く aria-label があればそれを復元キーにする', () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.setAttribute('aria-label', '1 行目の field_name');
    document.body.append(input);
    input.focus();
    const snapshot = captureFocusState(document);
    expect(snapshot?.keyType).toBe('ariaLabel');
    expect(snapshot?.restoreKey).toBe('1 行目の field_name');
  });

  test('id も aria-label も無ければ復元できないため null', () => {
    const input = document.createElement('input');
    input.type = 'text';
    document.body.append(input);
    input.focus();
    expect(captureFocusState(document)).toBeNull();
  });

  test('type="search" もテキスト系として対象になる（issue #235）', () => {
    const input = document.createElement('input');
    input.type = 'search';
    input.id = 'search-input';
    input.value = 'query';
    document.body.append(input);
    input.setSelectionRange(1, 3, 'forward');
    input.focus();
    const snapshot = captureFocusState(document);
    expect(snapshot).toEqual({
      element: input,
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'search-input',
      value: 'query',
      selectionStart: 1,
      selectionEnd: 3,
      selectionDirection: 'forward',
    });
  });

  test('type="email" は selection API 非対応のため selectionStart / selectionEnd / selectionDirection が null で退避される（issue #235）', () => {
    const input = document.createElement('input');
    input.type = 'email';
    input.id = 'email-input';
    input.value = 'a@example.com';
    document.body.append(input);
    input.focus();
    const snapshot = captureFocusState(document);
    expect(snapshot).toEqual({
      element: input,
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'email-input',
      value: 'a@example.com',
      selectionStart: null,
      selectionEnd: null,
      selectionDirection: null,
    });
  });
});

describe('restoreFocusState', () => {
  test('snapshot が null なら何もしない', () => {
    expect(() => restoreFocusState(document, null)).not.toThrow();
  });

  test('id 検索で該当ノードが無ければ何もしない', () => {
    const snapshot: FocusSnapshot = {
      element: document.createElement('input'),
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'missing-id',
      value: 'x',
      selectionStart: 0,
      selectionEnd: 0,
      selectionDirection: 'none',
    };
    expect(() => restoreFocusState(document, snapshot)).not.toThrow();
  });

  test('id 検索でタグ名が一致しなければ復元しない', () => {
    const div = document.createElement('div');
    div.id = 'mismatch';
    document.body.append(div);
    const snapshot: FocusSnapshot = {
      element: document.createElement('input'),
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'mismatch',
      value: 'x',
      selectionStart: 0,
      selectionEnd: 0,
      selectionDirection: 'none',
    };
    restoreFocusState(document, snapshot);
    expect(div.textContent).toBe('');
  });

  test('aria-label 検索で該当ノードが無ければ何もしない', () => {
    const snapshot: FocusSnapshot = {
      element: document.createElement('textarea'),
      tagName: 'TEXTAREA',
      keyType: 'ariaLabel',
      restoreKey: 'no-such-label',
      value: 'x',
      selectionStart: 0,
      selectionEnd: 0,
      selectionDirection: 'none',
    };
    expect(() => restoreFocusState(document, snapshot)).not.toThrow();
  });

  test('aria-label 検索はタグ名が一致しない候補を読み飛ばし、一致する候補を復元する', () => {
    const wrongTag = document.createElement('input');
    wrongTag.type = 'text';
    wrongTag.setAttribute('aria-label', 'dup-label');
    const rightTag = document.createElement('textarea');
    rightTag.setAttribute('aria-label', 'dup-label');
    rightTag.value = 'from-store';
    document.body.append(wrongTag, rightTag);

    const snapshot: FocusSnapshot = {
      element: document.createElement('textarea'), // 退避時の別インスタンス
      tagName: 'TEXTAREA',
      keyType: 'ariaLabel',
      restoreKey: 'dup-label',
      value: 'typed value',
      selectionStart: 2,
      selectionEnd: 4,
      selectionDirection: 'none',
    };
    restoreFocusState(document, snapshot);
    expect(rightTag.value).toBe('typed value');
    expect(wrongTag.value).toBe(''); // 触れられていない
  });

  test('付け直した入力欄の値を変えずに選択範囲とフォーカスを戻し、blur で合成 change を送らない', () => {
    const input = document.createElement('input');
    input.id = 'memo';
    input.value = 'draft';
    document.body.append(input);
    input.focus();
    input.setSelectionRange(1, 3, 'backward');
    const snapshot = captureFocusState(document);
    input.remove();
    input.value = 'updated';
    document.body.append(input);
    const change = jest.fn();
    input.addEventListener('change', change);
    const focus = jest.spyOn(input, 'focus');
    restoreFocusState(document, snapshot);
    expect(document.activeElement).toBe(input);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(input.value).toBe('updated');
    expect([input.selectionStart, input.selectionEnd, input.selectionDirection]).toEqual([1, 3, 'backward']);
    input.blur();
    expect(change).not.toHaveBeenCalled();
  });

  test('同じ aria-label の 2 番目を付け直しても先頭の値とフォーカスに触れない', () => {
    const first = document.createElement('input');
    const second = document.createElement('input');
    first.setAttribute('aria-label', 'メモ');
    second.setAttribute('aria-label', 'メモ');
    first.value = 'one';
    second.value = 'two';
    document.body.append(first, second);
    const focus = jest.spyOn(first, 'focus');
    second.focus();
    const snapshot = captureFocusState(document);
    second.remove();
    document.body.append(second);
    restoreFocusState(document, snapshot);
    expect(first.value).toBe('one');
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(second);
  });

  test('付け直した email 欄は選択範囲を設定せずにフォーカスを戻す', () => {
    const input = document.createElement('input');
    input.type = 'email';
    input.id = 'email';
    document.body.append(input);
    input.focus();
    const snapshot = captureFocusState(document);
    input.remove();
    document.body.append(input);
    const select = jest.spyOn(input, 'setSelectionRange');
    restoreFocusState(document, snapshot);
    expect(document.activeElement).toBe(input);
    expect(select).not.toHaveBeenCalled();
  });

  test('フォーカスが残っていれば focus を呼ばない', () => {
    const input = document.createElement('input');
    input.id = 'memo';
    document.body.append(input);
    input.focus();
    const focus = jest.spyOn(input, 'focus');
    restoreFocusState(document, captureFocusState(document));
    expect(focus).not.toHaveBeenCalled();
  });

  test('復元先が退避時と同一インスタンスなら値を上書きしない', () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'same-instance';
    input.value = 'original';
    document.body.append(input);
    const snapshot: FocusSnapshot = {
      element: input, // 同一参照
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'same-instance',
      value: 'typed',
      selectionStart: 0,
      selectionEnd: 0,
      selectionDirection: 'none',
    };
    restoreFocusState(document, snapshot);
    expect(input.value).toBe('original'); // 上書きされない
  });

  test('現在値がスナップショットと同じなら値は上書きせず、合成 change も仕掛けない', () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'same-value';
    input.value = 'kept';
    document.body.append(input);
    const changeSpy = jest.fn();
    input.addEventListener('change', changeSpy);

    const snapshot: FocusSnapshot = {
      element: document.createElement('input'), // 別インスタンス（作り直された想定）
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'same-value',
      value: 'kept',
      selectionStart: 0,
      selectionEnd: 0,
      selectionDirection: 'none',
    };
    restoreFocusState(document, snapshot);
    input.dispatchEvent(new Event('blur'));
    expect(changeSpy).not.toHaveBeenCalled();
    expect(input.value).toBe('kept');
  });

  test('値・キャレット位置・フォーカスを復元し、無変更で blur すると合成 change でコミットされる', () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'target';
    input.value = 'from-store';
    document.body.append(input);
    const changeSpy = jest.fn();
    input.addEventListener('change', changeSpy);

    const snapshot: FocusSnapshot = {
      element: document.createElement('input'),
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'target',
      value: 'typed-in-progress',
      selectionStart: 3,
      selectionEnd: 6,
      selectionDirection: 'backward',
    };
    restoreFocusState(document, snapshot);
    expect(input.value).toBe('typed-in-progress');
    expect(input.selectionStart).toBe(3);
    expect(input.selectionEnd).toBe(6);
    expect(input.selectionDirection).toBe('backward');
    expect(document.activeElement).toBe(input);

    input.dispatchEvent(new Event('blur'));
    expect(changeSpy).toHaveBeenCalledTimes(1);
  });

  test('native の change が先に飛べば合成 change を追加送出しない（二重コミット防止）', () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'target2';
    input.value = 'from-store';
    document.body.append(input);

    const snapshot: FocusSnapshot = {
      element: document.createElement('input'),
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'target2',
      value: 'typed',
      selectionStart: 0,
      selectionEnd: 0,
      selectionDirection: 'none',
    };
    restoreFocusState(document, snapshot);

    const changeSpy = jest.fn();
    input.addEventListener('change', changeSpy);
    input.value = 'typed-more'; // ユーザーが追加入力した想定
    input.dispatchEvent(new Event('change', { bubbles: true })); // native change が先に来る
    input.dispatchEvent(new Event('blur'));
    expect(changeSpy).toHaveBeenCalledTimes(1); // 合成 change の追加送出なし
  });

  test('selectionStart が数値でも selectionDirection が null な組み合わせでは undefined に変換して setSelectionRange へ渡す（issue #235。Safari 系ブラウザで selection API 対応の型でも selectionDirection が null になる実装がある防御）', () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'direction-null';
    input.value = 'from-store';
    document.body.append(input);
    const setSelectionRangeSpy = jest.fn();
    input.setSelectionRange = setSelectionRangeSpy;

    const snapshot: FocusSnapshot = {
      element: document.createElement('input'),
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'direction-null',
      value: 'typed',
      selectionStart: 2,
      selectionEnd: 4,
      selectionDirection: null,
    };
    restoreFocusState(document, snapshot);
    expect(setSelectionRangeSpy).toHaveBeenCalledWith(2, 4, undefined);
    expect(document.activeElement).toBe(input);
  });

  test('type="search" は値・キャレット位置・フォーカスを復元する（issue #235）', () => {
    const input = document.createElement('input');
    input.type = 'search';
    input.id = 'search-target';
    input.value = 'from-store';
    document.body.append(input);

    const snapshot: FocusSnapshot = {
      element: document.createElement('input'),
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'search-target',
      value: 'typed-in-progress',
      selectionStart: 3,
      selectionEnd: 6,
      selectionDirection: 'backward',
    };
    restoreFocusState(document, snapshot);
    expect(input.value).toBe('typed-in-progress');
    expect(input.selectionStart).toBe(3);
    expect(input.selectionEnd).toBe(6);
    expect(input.selectionDirection).toBe('backward');
    expect(document.activeElement).toBe(input);
  });

  test('type="email" は値・フォーカスは復元するが setSelectionRange は呼ばない（selection API 非対応。issue #235）', () => {
    const input = document.createElement('input');
    input.type = 'email';
    input.id = 'email-target';
    input.value = 'from-store@example.com';
    document.body.append(input);
    const setSelectionRangeSpy = jest.fn();
    input.setSelectionRange = setSelectionRangeSpy;

    const snapshot: FocusSnapshot = {
      element: document.createElement('input'),
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'email-target',
      value: 'typed@example.com',
      selectionStart: null,
      selectionEnd: null,
      selectionDirection: null,
    };
    restoreFocusState(document, snapshot);
    expect(input.value).toBe('typed@example.com');
    expect(document.activeElement).toBe(input);
    expect(setSelectionRangeSpy).not.toHaveBeenCalled();
  });

  test('setSelectionRange が throw しても復元処理は継続し、フォーカスは戻る', () => {
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'throwing';
    input.value = 'kept';
    document.body.append(input);
    input.setSelectionRange = jest.fn(() => {
      throw new Error('unsupported');
    });
    const focusSpy = jest.spyOn(input, 'focus');

    const snapshot: FocusSnapshot = {
      element: document.createElement('input'),
      tagName: 'INPUT',
      keyType: 'id',
      restoreKey: 'throwing',
      value: 'typed',
      selectionStart: 1,
      selectionEnd: 2,
      selectionDirection: 'none',
    };
    expect(() => restoreFocusState(document, snapshot)).not.toThrow();
    expect(input.value).toBe('typed');
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
  });
});

describe('印つきボタンのフォーカス保持', () => {
  function makeButton(): HTMLButtonElement {
    const button = document.createElement('button');
    button.setAttribute('data-preserve-focus', '');
    button.setAttribute('aria-label', '1 行目を下へ移動 "引用符"');
    return button;
  }

  test.each(['aria-label', 'id'])('%s で別インスタンスへフォーカスだけを復元する', (key) => {
    const button = makeButton();
    if (key === 'id') button.id = 'move-button';
    button.value = '退避前';
    document.body.append(button);
    button.focus();
    const snapshot = captureFocusState(document);
    expect(snapshot).not.toBeNull();
    expect(snapshot?.value).toBeUndefined();
    const replacement = button.cloneNode() as HTMLButtonElement;
    replacement.value = '再描画後';
    if (key === 'id') replacement.setAttribute('aria-label', '別のラベル');
    const input = document.createElement('input');
    input.setAttribute('aria-label', button.getAttribute('aria-label') as string);
    const otherButton = makeButton();
    otherButton.setAttribute('aria-label', '別のボタン');
    document.body.replaceChildren(input, otherButton, replacement);
    const focus = jest.spyOn(replacement, 'focus');
    const change = jest.fn();
    replacement.addEventListener('change', change);
    restoreFocusState(document, snapshot);
    expect(document.activeElement).toBe(replacement);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(replacement.value).toBe('再描画後');
    replacement.blur();
    expect(change).not.toHaveBeenCalled();
  });

  test.each(['印なし', 'キーなし'])('%s のボタンは退避しない', (condition) => {
    const button = makeButton();
    if (condition === '印なし') button.removeAttribute('data-preserve-focus');
    else button.removeAttribute('aria-label');
    document.body.append(button);
    button.focus();
    expect(captureFocusState(document)).toBeNull();
  });

  test.each(['disabled', '印なし', '見つからない', '同一インスタンス', 'id のタグ不一致'])(
    '復元先が %s なら何もしない', (condition) => {
      const button = makeButton();
      if (condition === 'id のタグ不一致') button.id = 'move-button';
      document.body.append(button);
      button.focus();
      const snapshot = captureFocusState(document);
      expect(snapshot).not.toBeNull();
      const replacement = condition === '同一インスタンス' ? button : button.cloneNode() as HTMLButtonElement;
      if (condition === 'disabled') replacement.disabled = true;
      if (condition === '印なし') replacement.removeAttribute('data-preserve-focus');
      if (condition === '見つからない') replacement.setAttribute('aria-label', '別のラベル');
      if (condition === 'id のタグ不一致') {
        const input = document.createElement('input');
        input.id = button.id;
        document.body.replaceChildren(input);
      } else {
        document.body.replaceChildren(replacement);
      }
      const focus = jest.spyOn(replacement, 'focus');
      restoreFocusState(document, snapshot);
      expect(focus).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(document.body);
    },
  );
});
