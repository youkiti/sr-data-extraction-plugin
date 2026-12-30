import { t } from '../../lib/i18n';
import { el } from './dom';
import { showModal } from './modal';

interface Options {
  studyLabel: string;
  counts: (openedAt: string) => { usable: number; rest: number };
  now: () => string;
}

type Result = { openedAt: string | null } | null;

export function openEarlyDialog(doc: Document, { studyLabel, counts, now }: Options): Promise<Result> {
  return new Promise((resolve) => {
    const radio = () => el('input', { attributes: { type: 'radio', name: 'discussion-time' } });
    const current = radio();
    current.checked = true;
    const past = radio();
    const date = el('input', { attributes: { type: 'datetime-local', 'aria-describedby': 'discussion-error' } });
    const label = el('label', {}, [t('adjudicate.discussionDate'), date]);
    const error = el('p', { id: 'discussion-error', attributes: { role: 'alert' } });
    const confirm = el('button', { text: t('adjudicate.recordOpening'), attributes: { type: 'button' } });
    const cancel = el('button', { text: t('adjudicate.cancelOpening'), attributes: { type: 'button' } });
    const usable = el('strong');
    const rest = el('strong');
    const item = (key: 'adjudicate.usable' | 'adjudicate.rest', number: HTMLElement) => {
      const [before, after] = t(key).split('{n}');
      return el('li', {}, [before!, number, after!]);
    };
    const panel = el('div', {
      id: 'open-early', className: 'ai-consent__panel',
      attributes: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'open-early-title',
        'aria-describedby': 'open-early-body', tabindex: '-1' },
    }, [
      el('h2', { id: 'open-early-title', text: t('adjudicate.openTitle', { studyLabel }) }),
      el('div', { id: 'open-early-body', className: 'ai-consent__body' }, [
        el('p', { text: t('adjudicate.reveal') }),
        el('ul', { attributes: { 'aria-live': 'polite' } }, [
          item('adjudicate.usable', usable), item('adjudicate.rest', rest),
          el('li', {}, [t('adjudicate.recordActor'), el('strong', { text: t('adjudicate.irreversible') })]),
        ]),
      ]),
      el('fieldset', { className: 'open-early__time' }, [
        el('legend', { text: t('adjudicate.when') }),
        el('label', {}, [current, t('adjudicate.now')]),
        el('label', {}, [past, t('adjudicate.past')]), label, error,
      ]),
      el('div', { className: 'ai-consent__actions' }, [confirm, cancel]),
    ]);
    let openedAt: string | null = null;
    function update(): void {
      const time = new Date(now());
      date.max = new Date(time.getTime() - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      label.hidden = current.checked;
      date.disabled = current.checked;
      const selected = new Date(date.value);
      const future = past.checked && selected > time;
      error.textContent = future ? t('adjudicate.future') : '';
      confirm.disabled = past.checked && (!Number.isFinite(selected.getTime()) || !date.validity.valid || future);
      if (confirm.disabled) return;
      openedAt = past.checked ? selected.toISOString() : null;
      const result = counts(openedAt ?? time.toISOString());
      usable.textContent = String(result.usable);
      rest.textContent = String(result.rest);
    }
    update();
    current.addEventListener('change', update);
    past.addEventListener('change', update);
    date.addEventListener('input', update);
    const dismiss = showModal(doc, panel, () => close(null));
    function close(result: Result): void {
      dismiss();
      resolve(result);
    }
    confirm.addEventListener('click', () => close({ openedAt }));
    cancel.addEventListener('click', () => close(null));
  });
}
