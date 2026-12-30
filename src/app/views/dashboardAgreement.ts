import type {
  AgreementOverview, AgreementOverviewRow, HumanHumanAfter, HumanHumanBefore,
} from '../../features/adjudication/agreementOverview';
import type { RateCount } from '../../features/verification/dashboard';
import { t, type MessageKey } from '../../lib/i18n';
import { el } from '../ui/dom';

/** 率の表示（分母 0 は「—」。ui-states.md §3 `#/dashboard`） */
export function rateText(rate: RateCount): string {
  if (rate.denominator === 0) {
    return '—';
  }
  const percent = Math.round((rate.numerator / rate.denominator) * 100);
  return t('dashboard.rate', {
    numerator: rate.numerator,
    denominator: rate.denominator,
    percent,
  });
}

export function formatKappa(kappa: number | null): string {
  return kappa === null ? '—' : kappa.toFixed(2);
}

export function scrollTable(table: HTMLTableElement): HTMLElement {
  return el('div', { className: 'dashboard__compare-scroll', attributes: { 'data-preserve-scroll': table.id } }, [table]);
}

export function excludedBadge(): HTMLElement {
  return el('span', { className: 'dashboard__excluded', text: t('dashboard.excluded') });
}

function head(keys: MessageKey[]): HTMLElement {
  return el('thead', {}, [el('tr', {}, keys.map((key) => el('th', { text: t(key), attributes: { scope: 'col' } })))]);
}

function rowHeading(label: MessageKey, hint: MessageKey): HTMLElement {
  return el('th', { text: t(label), attributes: { scope: 'row' } }, [el('small', { text: t(hint) })]);
}

function metric(text: string): HTMLElement {
  return el('td', {}, [el('strong', { className: 'dashboard__metric', text })]);
}

function aiRates({ aiBefore, aiAfter }: AgreementOverview['totals']): [string, string] {
  return [
    rateText({ numerator: aiBefore.accept, denominator: aiBefore.decided }),
    rateText({ numerator: aiAfter.same, denominator: aiAfter.compared }),
  ];
}

function aiRow(totals: AgreementOverview['totals']): HTMLElement {
  const { aiBefore: a, aiAfter: b } = totals;
  const [initial, final] = aiRates(totals);
  const before = metric(initial);
  before.append(t('dashboard.accepted'), el('small', { text: t('dashboard.changes', {
    edit: a.edit, removed: a.reject + a.notReported,
  }) }));
  if (a.ownDecided > 0) {
    before.append(el('small', { text: t('dashboard.own', {
      rate: rateText({ numerator: a.ownAccept, denominator: a.ownDecided }),
    }) }));
  }
  const after = metric(final);
  after.append(t('dashboard.finalSame'), el('small', { text: t('dashboard.finalChanges', {
    different: b.different, notReported: b.notReported,
  }) }));
  if (b.unresolved > 0) after.append(el('small', { text: t('dashboard.omitted', { n: b.unresolved }) }));
  return el('tr', {}, [rowHeading('dashboard.aiHuman', 'dashboard.aiHint'), before, after]);
}

function humanRate(before: HumanHumanBefore): string {
  return rateText({ numerator: before.agreementCount, denominator: before.pairCount });
}

function humanInitial(before: HumanHumanBefore, { withAiStudyCount: n, rows }: AgreementOverview): HTMLElement {
  const cell = metric(humanRate(before));
  cell.append(t('dashboard.agreed'), el('b', { text: ' κ ' + formatKappa(before.kappa) }),
    el('small', { text: t('dashboard.different', { n: before.pairCount - before.agreementCount }) }));
  if (before.oneSided > 0) cell.append(el('small', { text: t('dashboard.oneSided', { n: before.oneSided }) }));
  if (n > 0) cell.append(el('small', { text: t(n === rows.length ? 'dashboard.bothAi' : 'dashboard.someAi', { n }) }));
  return cell;
}

function breakdown(counts: HumanHumanAfter): HTMLElement[] {
  const keys = ['same', 'corrected', 'adjudicated', 'unresolved', 'opened', 'later'] as const;
  const total = keys.reduce((sum, key) => sum + counts[key], 0);
  if (total === 0) return [];
  const bar = el('div', { className: 'dashboard__bar', attributes: { role: 'img' } });
  const legend = el('ul', { className: 'dashboard__legend' });
  const labels: string[] = [];
  for (const key of keys) {
    const count = counts[key];
    if ((key === 'later' || key === 'opened') && count === 0) continue;
    const label = t(`dashboard.${key}`) + ' ' + count;
    labels.push(label);
    const className = 'dashboard__part dashboard__part--' + key;
    legend.append(el('li', {}, [el('span', { className: className + ' dashboard__swatch' }), label]));
    if (count > 0) {
      const share = count / total;
      const part = el('span', { className, text: share >= 0.08 ? String(count) : '' });
      part.style.width = share * 100 + '%';
      bar.append(part);
    }
  }
  bar.setAttribute('aria-label', labels.join(t('dashboard.separator')));
  return [bar, legend];
}

function link(row: AgreementOverviewRow, text: string): HTMLElement {
  return el('a', { text, attributes: { href: '#/adjudicate?study=' + encodeURIComponent(row.studyId) } });
}

function humanFinal(after: HumanHumanAfter, oneSided: number, rows: AgreementOverviewRow[]): HTMLElement {
  const cell = metric(t('dashboard.openCount', { n: after.unresolved }));
  if (after.differed > 0) {
    cell.append(t(oneSided > 0 ? 'dashboard.resolvedEither' : 'dashboard.resolvedBoth', {
      differed: after.differed, resolved: after.differedResolved,
    }));
  }
  if (after.unresolved > 0) {
    const links = el('div', { text: t('dashboard.openStudies') });
    for (const row of rows) {
      if (row.humanAfter!.unresolved > 0) links.append(link(row, row.studyLabel), ' ');
    }
    cell.append(links);
  }
  cell.append(...breakdown(after));
  return cell;
}

function overviewTable(data: AgreementOverview): HTMLElement {
  const { mode, totals, rows } = data;
  const single = mode === 'single';
  const human = el('tr', {}, [rowHeading('dashboard.humanHuman', 'dashboard.humanHint')]);
  if (single) {
    human.append(el('td', { text: t('dashboard.single'), attributes: { colspan: '2' } }));
  } else {
    // ペア集計では合計・研究別ともに人同士の集計がある。
    const before = totals.humanBefore!;
    human.append(humanInitial(before, data), humanFinal(totals.humanAfter!, before.oneSided, rows));
  }
  return el('table', { id: 'dashboard-agreement-table', className: 'dashboard__matrix dashboard__agreement' }, [
    head(['dashboard.compareWhat', single ? 'dashboard.initial' : 'dashboard.before', single ? 'dashboard.current' : 'dashboard.after']),
    el('tbody', {}, [aiRow(totals), human]),
  ]);
}

function notes(single: boolean, opened: boolean): HTMLElement {
  const term = (label: MessageKey, body: MessageKey) => el('li', {}, [el('b', { text: t(label) }), t(body)]);
  return el('ul', { id: 'dashboard-agreement-notes' }, single ? [
    term('dashboard.initial', 'dashboard.initialNote'), term('dashboard.current', 'dashboard.currentNote'),
  ] : [
    el('li', {}, [el('b', { text: t('dashboard.beforeTerm') }), t('dashboard.beforeNote'),
      opened ? t('dashboard.openedNote') : '']), term('dashboard.afterTerm', 'dashboard.afterNote'),
    el('li', { text: t('dashboard.report') }), el('li', { text: t('dashboard.units') }),
  ]);
}

function studies(data: AgreementOverview): HTMLElement {
  const pair = data.mode === 'pair';
  const keys: MessageKey[] = ['dashboard.headStudy', pair ? 'dashboard.acceptedBefore' : 'dashboard.acceptedInitial',
    pair ? 'dashboard.sameAfter' : 'dashboard.sameCurrent'];
  if (pair) keys.push('dashboard.agreedBefore', 'dashboard.differed', 'dashboard.resolved', 'dashboard.unresolved');
  const body = el('tbody');
  for (const row of data.rows) {
    const heading = el('th', { text: row.studyLabel, attributes: { scope: 'row' } });
    if (row.opened) heading.append(el('span', { className: 'dashboard__excluded', text: t('dashboard.openedBadge') }));
    const tr = el('tr', {}, [heading,
      ...aiRates(row).map((text) => el('td', { text }))]);
    if (pair) {
      const { differed, differedResolved, unresolved } = row.humanAfter!;
      tr.append(el('td', { text: humanRate(row.humanBefore!) }), el('td', { text: String(differed) }),
        el('td', { text: String(differedResolved) }), unresolved > 0
          ? el('td', { className: 'dashboard__unresolved' }, [link(row, String(unresolved))])
          : el('td', { text: '0' }));
    }
    body.append(tr);
  }
  for (const row of data.excludedStudies) {
    body.append(el('tr', { className: 'dashboard__row--excluded' }, [
      el('th', { text: row.studyLabel, attributes: { scope: 'row' } }, [excludedBadge()]),
      ...keys.slice(1).map(() => el('td', { text: '—' })),
    ]));
  }
  return scrollTable(el('table', { id: 'dashboard-agreement-studies', className: 'dashboard__matrix' }, [
    el('caption', { className: 'dashboard__matrix-caption', text: t('dashboard.byStudy') }), head(keys), body,
  ]));
}

export function renderDashboardAgreement(data: AgreementOverview): HTMLElement[] {
  const { rows, openedStudies, incompleteCount, selectableCount, calibrationCount, excludedStudies } = data;
  const single = data.mode === 'single';
  const children: HTMLElement[] = rows.length === 0
    ? [el('p', { id: 'dashboard-agreement-empty', text: t(single ? 'dashboard.emptySingle' : 'dashboard.emptyPair') })]
    : [overviewTable(data)];
  if (openedStudies.length) {
    const { aiHuman, humanHuman } = data.totals.excludedAfterOpening;
    children.push(el('p', { id: 'dashboard-agreement-opened' }, [
      el('strong', { text: t('dashboard.openedStudies', {
        n: openedStudies.length, names: openedStudies.map((row) => row.studyLabel).join(t('dashboard.separator')),
      }) }),
      t('dashboard.openedExcluded', { x: aiHuman, y: humanHuman }),
    ]));
  }
  if (rows.length) children.push(notes(single, openedStudies.length > 0));
  const excluded: string[] = [];
  if (incompleteCount) excluded.push(t(single ? 'dashboard.incompleteSingle' : 'dashboard.incompletePair', { n: incompleteCount }));
  if (selectableCount) excluded.push(t('dashboard.selectable', { n: selectableCount }));
  if (calibrationCount) excluded.push(t('dashboard.calibration', { n: calibrationCount }));
  if (excludedStudies.length) excluded.push(t('dashboard.excludedStudies', {
    n: excludedStudies.length, names: excludedStudies.map((row) => row.studyLabel).join(t('dashboard.separator')),
  }));
  if (excluded.length) children.push(el('p', { id: 'dashboard-agreement-excluded', text: excluded.join(' ') }));
  if (rows.length) children.push(studies(data));
  return children;
}
