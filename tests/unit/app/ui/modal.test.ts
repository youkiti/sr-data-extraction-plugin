import { showModal } from '../../../../src/app/ui/modal';

test('無効な入力を飛ばして循環し、呼び出し元が消えていても閉じられる', () => {
  const trigger = document.createElement('button');
  document.body.append(trigger);
  trigger.focus();
  const panel = document.createElement('div');
  panel.tabIndex = -1;
  const first = document.createElement('input');
  const last = document.createElement('button');
  const disabled = document.createElement('input');
  disabled.disabled = true;
  panel.append(disabled, first, last);
  const close = showModal(document, panel, jest.fn());
  expect(document.activeElement).toBe(panel);
  const tab = (shiftKey: boolean) => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey }));
  tab(true);
  expect(document.activeElement).toBe(last);
  tab(false);
  expect(document.activeElement).toBe(first);
  tab(true);
  expect(document.activeElement).toBe(last);
  trigger.focus();
  tab(false);
  expect(document.activeElement).toBe(first);
  trigger.remove();
  close();
  expect(panel.isConnected).toBe(false);
});
