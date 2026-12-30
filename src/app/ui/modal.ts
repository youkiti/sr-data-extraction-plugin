import { el } from './dom';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([hidden]):not([type="radio"]), input[type="radio"]:checked:not([disabled])';

/** 本体にフォーカスを移し、閉じると元の要素に戻す。 */
export function showModal(doc: Document, panel: HTMLElement, cancel: () => void): () => void {
  const previousFocus = doc.activeElement as HTMLElement | null;
  const overlay = el('div', { className: 'ai-consent' }, [panel]);

  const close = (): void => {
    overlay.remove();
    doc.removeEventListener('keydown', onKeydown, true);
    if (previousFocus?.isConnected) {
      previousFocus.focus();
    }
  };
  function onKeydown(event: KeyboardEvent): void {
    // モーダルの間は背後の画面のショートカット（検証画面の判定キー等）へキーを渡さない。
    // ボタン上の Enter / Space などの既定動作は止めない
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = doc.activeElement;
    if (event.shiftKey && (active === first || active === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    } else if (!panel.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  // capture で先に受ける（背後の画面の keydown より前）
  doc.addEventListener('keydown', onKeydown, true);
  doc.body.append(overlay);
  panel.focus();
  return close;
}
