// 押した要素が離す前に付け直されると click が失われる。
// select やスクロールバーでは pointerup が届かないことがあるため、対象を絞る。
const PRESS_TARGET = 'button, a[href], label, summary, input, [role="button"], [role="option"]';

export function createPressGate(doc: Document, render: () => void): { defer(): boolean } {
  let pressed = false;
  let pending = false;

  doc.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !(event.target instanceof Element) || !event.target.closest(PRESS_TARGET)) return;
    pressed = true;
  }, true);

  const finish = (): void => {
    pressed = false;
    if (!pending) return;
    // click を先に通し、次の押下が始まっていればその終了まで持ち越す。
    window.setTimeout(() => {
      if (!pending || pressed) return;
      pending = false;
      render();
    }, 0);
  };
  doc.addEventListener('pointerup', finish, true);
  doc.addEventListener('pointercancel', finish, true);
  doc.defaultView?.addEventListener('blur', finish);
  doc.addEventListener('pointermove', (event) => {
    if (event.buttons === 0) finish();
  }, true);

  return {
    defer() {
      // 押下で前の入力欄に change が起きたときなど、イベント処理中の更新は遅らせない。
      // 遅らせると、古い画面のハンドラが古い値で click を処理しうる。
      pending = pressed && window.event === undefined;
      return pending;
    },
  };
}
