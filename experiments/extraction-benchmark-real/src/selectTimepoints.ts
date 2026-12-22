import type { RunItem } from './metrics';

const month = 30.4375;
const units: Record<string, number> = { day: 1, week: 7, month, year: 365.25 };
type Offset = { kind: 'baseline' } | { kind: 'offset'; days: number };

export function timeOffset(token: string, treatmentDays: number | null): Offset | null {
  const text = token.trim().toLowerCase().replace(/[-_\s]+/g, '_');
  if (['baseline', 'pre_treatment', 'pretreatment', 'pre'].includes(text)) return { kind: 'baseline' };
  if (['post_treatment', 'posttreatment', 'post', 'end_of_treatment'].includes(text)) {
    return { kind: 'offset', days: 0 };
  }
  const prefix = /^follow_?up_/;
  const suffix = /_(follow_?up|post_treatment|after_treatment)$/;
  const duration = prefix.test(text) ? text.replace(prefix, '') : text.replace(suffix, '');
  const forward = /^(\d+(?:\.\d+)?)_(day|week|month|year)s?$/.exec(duration);
  const reverse = /^(day|week|month|year)s?_(\d+(?:\.\d+)?)$/.exec(duration);
  if (!forward && !reverse) return null;
  const days = Number(forward ? forward[1] : reverse![2]) * units[(forward ? forward[2] : reverse![1])!]!;
  if (!Number.isFinite(days)) return null;
  if (duration !== text) return { kind: 'offset', days };
  if (!days) return { kind: 'baseline' };
  return treatmentDays === null ? null : { kind: 'offset', days: days - treatmentDays };
}

type Item = Pick<RunItem, 'fieldId' | 'entityKey' | 'value' | 'notReported'>;
type State = 'selected' | 'no_candidate' | 'unreadable' | 'tie';
const slugs = ['severity', 'sleep_efficiency', 'tst', 'sol', 'waso', 'remission'];
const epsilon = 1e-8;
const present = (item: Item) => !item.notReported && item.value !== null;

function comparable(item: Item) {
  const text = item.value!.trim();
  return text && Number.isFinite(Number(text)) ? Number(text) : text;
}

export function selectTimepoints<T extends Item>(items: readonly T[]) {
  const weeks = items.find((i) => i.fieldId === 'treatment_weeks' && i.entityKey === '-' && present(i))?.value?.trim();
  const days = weeks && Number(weeks) >= 0 && Number.isFinite(Number(weeks) * 7) ? Number(weeks) * 7 : null;
  const output: T[] = [];
  const states: Record<string, State> = {};
  let unreadableTokens = 0, conflict = 0;
  for (const slug of slugs) {
    const rows = items.flatMap((item) => {
      const match = /^outcome:([^|]+)\|arm:(\d+)\|time:([^|]+)$/.exec(item.entityKey);
      if (!match || match[1] !== slug || !/^or_(mean|sd|n|events)$/.test(item.fieldId)) return [];
      const token = match[3]!;
      return [{ item, arm: match[2]!, token, offset: timeOffset(token, days) }];
    });
    const candidates = rows.filter(({ item }) => present(item));
    unreadableTokens += new Set(candidates.filter((r) => !r.offset).map((r) => r.token)).size;
    const readable = candidates.flatMap(({ offset }) => offset ? [offset] : []);
    const offsets = readable.flatMap((o) => o.kind === 'offset' ? [o.days] : []);
    const missing = candidates.length && !readable.length ? 'unreadable' : 'no_candidate';

    function select(slot: string, target: number | 'baseline' | 'tie' | undefined) {
      states[slug + '.' + slot] = target === undefined ? missing : target === 'tie' ? 'tie' : 'selected';
      if (target === undefined || target === 'tie') return;
      const cells = new Map<string, T[]>();
      for (const { item, arm, offset } of rows) {
        if (!offset || (target === 'baseline' ? offset.kind !== 'baseline' :
          offset.kind !== 'offset' || Math.abs(offset.days - target) > epsilon)) continue;
        const key = item.fieldId + ':' + arm;
        const entityKey = 'outcome:' + slug + '|arm:' + arm + '|time:' + slot;
        const cell = cells.get(key) ?? [];
        cell.push({ ...item, entityKey });
        cells.set(key, cell);
      }
      for (const cell of cells.values()) {
        const values = cell.filter(present);
        if (new Set(values.map(comparable)).size > 1) conflict++;
        else output.push(values[0] ?? cell[0]!);
      }
    }

    if (slug === 'severity') select('baseline', readable.some((o) => o.kind === 'baseline') ? 'baseline' : undefined);
    const nearest = offsets.sort((a, b) => Math.abs(a) - Math.abs(b))[0];
    const tie = nearest !== undefined && offsets.some((d) =>
      Math.abs(d - nearest) > epsilon && Math.abs(Math.abs(d) - Math.abs(nearest)) <= epsilon);
    select('post', tie ? 'tie' : nearest);
    if (slug === 'severity' || slug === 'remission') {
      const later = offsets.filter((d) => !tie && nearest !== undefined && d > nearest + epsilon &&
        d >= 3 * month * 0.95 - epsilon && d <= 12 * month * 1.05 + epsilon);
      select('long', later.length ? Math.max(...later) : undefined);
    }
  }
  return { items: output, selection: { states, unreadableTokens, conflict } };
}
