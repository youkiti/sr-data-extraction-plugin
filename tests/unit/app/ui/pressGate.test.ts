import { createPressGate } from '../../../../src/app/ui/pressGate';

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  document.body.replaceChildren();
});

function setup(doc = document.implementation.createHTMLDocument()) {
  const render = jest.fn();
  const gate = createPressGate(doc, render);
  const button = doc.createElement('button');
  doc.body.append(button);
  const down = (): void => {
    button.dispatchEvent(new MouseEvent('pointerdown'));
  };
  const up = (): void => {
    button.dispatchEvent(new MouseEvent('pointerup'));
  };
  return { doc, gate, render, button, down, up };
}

test('押した直後からの複数の更新を、離した後にまとめて描く', () => {
  const { gate, render, down, up } = setup();
  down();
  expect(gate.defer()).toBe(true);
  expect(gate.defer()).toBe(true);
  up();
  expect(render).not.toHaveBeenCalled();
  jest.runAllTimers();
  expect(render).toHaveBeenCalledTimes(1);
  up();
  jest.runAllTimers();
  expect(render).toHaveBeenCalledTimes(1);
});

test.each([
  '<button><span></span></button>', '<a href="#"></a>', '<label></label>', '<summary></summary>',
  '<input>', '<div role="button"></div>', '<div role="option"></div>',
])('対象とその子要素の押下を検出する（%s）', (html) => {
  const { doc, gate } = setup();
  doc.body.innerHTML = html;
  const target = doc.body.querySelector('span') ?? doc.body.firstElementChild!;
  target.dispatchEvent(new MouseEvent('pointerdown'));
  jest.runAllTimers();
  expect(gate.defer()).toBe(true);
});

test('右ボタンと対象外の要素、Element 以外の押下では保留しない', () => {
  const { doc, gate, button } = setup();
  button.dispatchEvent(new MouseEvent('pointerdown', { button: 2 }));
  const select = doc.createElement('select');
  const div = doc.createElement('div');
  const label = doc.createElement('label');
  const labelledSelect = doc.createElement('select');
  label.append(labelledSelect);
  doc.body.append(select, div, label);
  for (const target of [doc, select, div, labelledSelect]) {
    target.dispatchEvent(new MouseEvent('pointerdown'));
  }
  jest.runAllTimers();
  expect(gate.defer()).toBe(false);
});

test('押下中でも、イベント処理中の同期更新は遅らせず保留も消す', () => {
  const { doc, gate, render, down, up } = setup(document);
  const input = doc.createElement('input');
  doc.body.append(input);
  const deferred: boolean[] = [];
  input.addEventListener('change', () => deferred.push(gate.defer()));
  down();
  expect(gate.defer()).toBe(true);
  input.dispatchEvent(new Event('change'));
  expect(deferred).toEqual([false]);
  up();
  jest.runAllTimers();
  expect(render).not.toHaveBeenCalled();
});

test('IndexedDB のように画面の要素でないイベントの処理中に届いた更新は遅らせる', () => {
  const { gate, down } = setup(document);
  const events: unknown[] = [];
  const deferred: boolean[] = [];
  window.addEventListener('success', () => {
    events.push(window.event?.type);
    deferred.push(gate.defer());
  }, { once: true });
  down();
  window.dispatchEvent(new Event('success'));
  expect(events).toEqual(['success']);
  expect(deferred).toEqual([true]);
});

test('離すと押下が残らず、保留がなければ描画しない', () => {
  const { gate, render, down, up } = setup();
  down();
  up();
  jest.runAllTimers();
  expect(gate.defer()).toBe(false);
  expect(render).not.toHaveBeenCalled();
});

test.each(['pointercancel', 'blur', 'pointermove'])('%s で押下を解除し保留を描く', (type) => {
  const { doc, gate, render, down } = setup(type === 'blur' ? document : undefined);
  down();
  jest.runAllTimers();
  doc.dispatchEvent(new MouseEvent('pointermove', { buttons: 1 }));
  expect(gate.defer()).toBe(true);
  if (type === 'blur') window.dispatchEvent(new Event('blur'));
  else doc.dispatchEvent(new MouseEvent(type, { buttons: 0 }));
  jest.runAllTimers();
  expect(render).toHaveBeenCalledTimes(1);
  expect(gate.defer()).toBe(false);
});

test.each(['pointerup', 'click'])('%s 内の同期描画で保留が消える', (type) => {
  const { button, gate, render, down, up } = setup();
  down();
  jest.runAllTimers();
  expect(gate.defer()).toBe(true);
  button.addEventListener(type, () => {
    if (!gate.defer()) render();
  });
  up();
  button.click();
  expect(render).toHaveBeenCalledTimes(1);
  jest.runAllTimers();
  expect(render).toHaveBeenCalledTimes(1);
});

test('描画の前に次の押下が始まれば、その終わりまで保留を持ち越す', () => {
  const { gate, render, down, up } = setup();
  down();
  jest.runAllTimers();
  expect(gate.defer()).toBe(true);
  up();
  down();
  jest.runAllTimers();
  expect(render).not.toHaveBeenCalled();
  up();
  jest.runAllTimers();
  expect(render).toHaveBeenCalledTimes(1);
});
