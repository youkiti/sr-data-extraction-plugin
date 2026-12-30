import { openEarlyDialog } from '../../../../src/app/ui/openEarlyDialog';

function setup() {
  const trigger = document.createElement('button');
  document.body.append(trigger);
  trigger.focus();
  const now = () => new Date('2026-12-30T14:30').toISOString();
  const counts = jest.fn((at: string) => at === now() ? { usable: 3, rest: 1 } : { usable: 1, rest: 3 });
  const result = openEarlyDialog(document, { studyLabel: 'Smith', counts, now });
  const panel = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const [current, past] = panel.querySelectorAll<HTMLInputElement>('input[type="radio"]');
  const date = panel.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
  const [confirm, cancel] = panel.querySelectorAll('button');
  const enter = (value: string) => {
    date.value = value;
    date.dispatchEvent(new Event('input'));
  };
  return { trigger, result, counts, panel, current: current!, past: past!, date, confirm: confirm!, cancel: cancel!, enter };
}

afterEach(() => document.body.replaceChildren());

test('既定は今から。記録時に時刻を決める', async () => {
  const { panel, current, date, confirm, result, trigger } = setup();
  expect(panel.querySelector('h2')?.textContent).toBe('Smith を途中で開きますか？');
  expect(document.activeElement).toBe(panel);
  expect(current.checked).toBe(true);
  expect(date.parentElement!.hidden).toBe(true);
  expect([...panel.querySelectorAll('strong')].map((node) => node.textContent)).toEqual(['3', '1', '取り消せません。']);
  confirm.click();
  await expect(result).resolves.toEqual({ openedAt: null });
  expect(document.activeElement).toBe(trigger);
});

test('過去を選ぶと空・不正・未来は確定不可。現地日時で再集計し、入力中のフォーカスを保つ', async () => {
  const { panel, past, current, date, enter, confirm, result, counts } = setup();
  past.click();
  expect(date.parentElement!.hidden).toBe(false);
  expect(date.max).toBe('2026-12-30T14:30');
  expect(confirm.disabled).toBe(true);
  date.focus();
  enter('invalid');
  expect(confirm.disabled).toBe(true);
  enter('2026-12-30T14:31');
  expect(confirm.disabled).toBe(true);
  expect(panel.textContent).toContain('今より前の日時を入れてください');
  const local = '2026-12-29T12:00';
  enter(local);
  const openedAt = new Date(local).toISOString();
  expect(counts).toHaveBeenLastCalledWith(openedAt);
  expect(document.activeElement).toBe(date);
  expect(panel.querySelector('[aria-live="polite"]')?.textContent).toContain('値を入れたセル 1 個');
  expect(panel.textContent).toContain('まだ 2 人の判定がそろっていない 3 セル');
  expect(panel.textContent).not.toContain('今より前');
  current.click();
  expect(panel.textContent).toContain('まだ 2 人の判定がそろっていない 1 セル');
  past.click();
  expect(confirm.disabled).toBe(false);
  confirm.click();
  await expect(result).resolves.toEqual({ openedAt });
});

test.each(['やめる', 'Esc'])('%s で記録せずに戻る', async (action) => {
  const { trigger, result, past, cancel } = setup();
  past.click();
  cancel.focus();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
  expect(document.activeElement).toBe(past);
  if (action === 'Esc') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  else cancel.click();
  await expect(result).resolves.toBeNull();
  expect(document.activeElement).toBe(trigger);
});
