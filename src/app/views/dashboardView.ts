// #/dashboard: ダッシュボード（S9 / ui-states.md §3。v0.10 フェーズ 3 = study 単位）。
// 状態: 読み込み中 / 読み込み失敗 / 0 件 / 通常（サマリ + study × section マトリクス）。
// セルクリックは `#/verify?study={study_id}&entity={entity_key}` へのハッシュ遷移
// （ui-flow.md §3 のセル単位ディープリンク）で、コールバックを介さない
import { compareReviewSetIds } from '../../domain/reviewSet';
import { countCompletedAnnotators } from '../../features/adjudication/gate';
import type {
  AccuracyBreakdown,
  DashboardData,
  DashboardRow,
  DashboardSectionCell,
  RateCount,
} from '../../features/verification/dashboard';
import { currentReviewSets } from '../../features/review/reviewSets';
import { resolveReviewSetStudies } from '../../features/documents/studyRepository';
import { t, type MessageKey } from '../../lib/i18n';
import { el } from '../ui/dom';
import { headingWithHelp } from '../ui/helpButton';
import type { AppState } from '../store';
import { renderDashboardUsage } from './dashboardUsage';
import { renderDashboardComparison } from './dashboardComparison';
import type { ViewContext } from './types';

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

function verifyHref(studyId: string, entityKey: string): string {
  return `#/verify?study=${encodeURIComponent(studyId)}&entity=${encodeURIComponent(entityKey)}`;
}

/** AI 採用率（人が無修正で承認した割合）= accept / decided。判定 0 件は「—」 */
export function acceptRateText(accuracy: AccuracyBreakdown): string {
  return rateText({ numerator: accuracy.accept, denominator: accuracy.decided });
}

/** AI 精度の内訳（承認 / 修正 / 棄却 / 報告なし）を人向け文字列に。判定 0 件は「—」（issue #381） */
export function accuracyBreakdownText(accuracy: AccuracyBreakdown): string {
  if (accuracy.decided === 0) {
    return '—';
  }
  return t('dashboard.accuracyBreakdown', {
    accept: accuracy.accept,
    edit: accuracy.edit,
    reject: accuracy.reject,
    notReported: accuracy.notReported,
  });
}

function renderSummary(data: DashboardData): HTMLElement {
  const { totals } = data;
  const item = (label: string, value: string): HTMLElement[] => [
    el('dt', { text: label }),
    el('dd', { text: value }),
  ];
  return el('dl', { id: 'dashboard-summary', className: 'dashboard__summary' }, [
    ...item(
      t('dashboard.summaryProgress'),
      rateText({ numerator: totals.progress.decided, denominator: totals.progress.total }),
    ),
    ...item(t('dashboard.summaryAcceptRate'), acceptRateText(totals.accuracy)),
    ...item(t('dashboard.summaryAccuracy'), accuracyBreakdownText(totals.accuracy)),
    ...item(t('dashboard.summaryAnchor'), rateText(totals.anchor)),
    ...item(t('dashboard.summaryNotReported'), rateText(totals.notReported)),
  ]);
}

function renderSectionCell(row: DashboardRow, cell: DashboardSectionCell | null): HTMLElement {
  const td = el('td', { className: 'dashboard__cell' });
  if (cell === null || cell.entityKey === null) {
    // 当該 study のスキーマにない section / セル 0 件はリンクなし
    td.textContent = '—';
    return td;
  }
  td.append(
    el('a', {
      className: 'dashboard__cell-link',
      text: `${cell.decided} / ${cell.total}`,
      attributes: {
        href: verifyHref(row.studyId, cell.entityKey),
        'aria-label': t('dashboard.cellAria', {
          study: row.studyLabel,
          section: cell.section,
          decided: cell.decided,
          total: cell.total,
        }),
      },
    }),
  );
  return td;
}

function renderMatrix(data: DashboardData, state: AppState): HTMLElement {
  const owner = (state.role.role ?? 'owner') === 'owner';
  const headRow = el('tr', {}, [
    el('th', { text: t('dashboard.headStudy'), attributes: { scope: 'col' } }),
    ...data.sections.map((section) => el('th', { text: section, attributes: { scope: 'col' } })),
    el('th', { text: t('dashboard.headAcceptRate'), attributes: { scope: 'col' } }),
    el('th', { text: t('dashboard.summaryAnchor'), attributes: { scope: 'col' } }),
    el('th', { text: t('dashboard.summaryNotReported'), attributes: { scope: 'col' } }),
    ...(owner ? [el('th', { text: t('dashboard.completedReviewers'), attributes: { scope: 'col' } })] : []),
  ]);
  const bodyRows = data.rows.map((row) =>
    el('tr', { className: 'dashboard__row' }, [
      el('th', {
        className: 'dashboard__doc',
        text: `${row.studyLabel}（${row.progress.decided} / ${row.progress.total}）`,
        attributes: { scope: 'row' },
      }),
      ...row.cells.map((cell) => renderSectionCell(row, cell)),
      el('td', {
        className: 'dashboard__rate',
        text: acceptRateText(row.accuracy),
        attributes: { title: accuracyBreakdownText(row.accuracy) },
      }),
      el('td', { className: 'dashboard__rate', text: rateText(row.anchor) }),
      el('td', { className: 'dashboard__rate', text: rateText(row.notReported) }),
      ...(owner ? [renderCompletedReviewers(state, row.studyId)] : []),
    ]),
  );
  return el('table', { id: 'dashboard-matrix', className: 'dashboard__matrix', attributes: { 'data-tour': 'export-data-progress' } }, [
    el('caption', {
      className: 'dashboard__matrix-caption',
      text: t('dashboard.caption'),
    }),
    el('thead', {}, [headRow]),
    el('tbody', {}, bodyRows),
  ]);
}

function renderCompletedReviewers(state: AppState, studyId: string): HTMLElement {
  const td = el('td', { className: 'dashboard__completed-reviewers' });
  const row = state.adjudicate.rows?.find((item) => item.study.studyId === studyId);
  if (state.adjudicate.loading || state.adjudicate.loadError !== null || row === undefined) {
    td.textContent = '—';
  } else {
    td.append(el('a', {
      text: String(countCompletedAnnotators(row.annotatorProgress)),
      attributes: { href: `#/adjudicate?study=${encodeURIComponent(studyId)}` },
    }));
  }
  return td;
}

/** 担当していない組み合わせを横棒で示す reviewer × セット表 */
function renderReviewSetProgress(state: AppState): HTMLElement | null {
  const progress = state.dashboard.reviewSetProgress;
  if (progress === null) return null;
  const emails = [...new Set(progress.map((row) => row.email))].sort();
  const studies = resolveReviewSetStudies(
    state.documents.studies ?? [],
    state.documents.records ?? [],
  );
  const sets = currentReviewSets(studies, state.reviewSets.sets ?? [])
    .map((set) => set.setId)
    .sort(compareReviewSetIds);
  return el('table', { id: 'dashboard-review-sets', className: 'reviewers__table' }, [
    el('caption', { text: t('dashboard.reviewSetsTitle') }),
    el('thead', {}, [
      el('tr', {}, [
        el('th', { text: t('reviewSets.headReviewers'), attributes: { scope: 'col' } }),
        ...sets.map((setId) => el('th', { text: setId, attributes: { scope: 'col' } })),
      ]),
    ]),
    el(
      'tbody',
      {},
      emails.map((email) =>
        el('tr', {}, [
          el('th', { text: email, attributes: { scope: 'row' } }),
          ...sets.map((setId) => {
            const row = progress.find((entry) => entry.email === email && entry.setId === setId);
            return el('td', {
              text:
                row === undefined
                  ? '—'
                  : t('dashboard.reviewSetsCell', { m: row.done, n: row.total }),
            });
          }),
        ]),
      ),
    ),
  ]);
}

// 要相談の一覧の「判定者」の絞り込み（issue #424）。'' = すべて。再描画をまたいで保つため
// モジュールに持つ（画面の表示だけの状態で、保存はしない）
let consultReviewerFilter = '';

function renderConsults(data: DashboardData): HTMLElement {
  const entries = data.rows.flatMap((row) => (row.consults ?? []).map((cell) => ({ row, cell })));
  const reviewers = [...new Set(entries.map(({ cell }) => cell.flag.annotator))].sort();
  if (!reviewers.includes(consultReviewerFilter)) {
    consultReviewerFilter = '';
  }
  const rows = entries.map(({ row, cell }) => {
    // 自分の印は検証画面の該当セルへ移る。他人の印はその人の値を直せないため閲覧だけにし、
    // リンクの代わりに担当者を添える
    const study = cell.own
      ? el('td', {}, [el('a', { text: row.studyLabel, attributes: { href: verifyHref(row.studyId, cell.cellKey) } })])
      : el('td', {}, [
        el('span', { text: row.studyLabel }),
        el('span', {
          className: 'dashboard__consult-assignee',
          text: ` ${t('dashboard.consultAssignee', { email: cell.flag.annotator })}`,
        }),
      ]);
    const tr = el('tr', {}, [
      study,
      el('td', { text: `${cell.fieldLabel} (${cell.entityKey})` }),
      el('td', { text: cell.value ?? '' }),
      el('td', { text: cell.flag.note ?? '' }),
      el('td', { text: cell.flag.decidedBy }),
    ]);
    tr.dataset['reviewer'] = cell.flag.annotator;
    tr.hidden = consultReviewerFilter !== '' && consultReviewerFilter !== cell.flag.annotator;
    return tr;
  });
  const children: HTMLElement[] = [headingWithHelp('h3', t('verify.consult'), 'consult')];
  if (reviewers.length > 1) {
    const select = el('select', { id: 'dashboard-consults-reviewer' }, [
      el('option', { text: t('dashboard.consultReviewerAll'), attributes: { value: '' } }),
      ...reviewers.map((email) => el('option', { text: email, attributes: { value: email } })),
    ]);
    select.value = consultReviewerFilter;
    select.addEventListener('change', () => {
      consultReviewerFilter = select.value;
      for (const tr of rows) {
        tr.hidden = consultReviewerFilter !== '' && consultReviewerFilter !== tr.dataset['reviewer'];
      }
    });
    children.push(el('p', { className: 'dashboard__consult-filter' }, [
      el('label', { text: `${t('dashboard.consultReviewerFilter')} `, attributes: { for: 'dashboard-consults-reviewer' } }),
      select,
    ]));
  }
  if (entries.some(({ cell }) => !cell.own)) {
    children.push(el('p', { id: 'dashboard-consults-others', text: t('dashboard.consultOthersNote') }));
  }
  children.push(el('table', {}, [
    el('thead', {}, [el('tr', {}, (['dashboard.headStudy', 'dashboard.consultField', 'dashboard.consultValue',
      'verify.noteAria', 'dashboard.consultReviewer'] satisfies MessageKey[]).map((key) => el('th', {
        text: t(key), attributes: { scope: 'col' },
      })))]),
    el('tbody', {}, rows),
  ]));
  return el('section', { id: 'dashboard-consults' }, children);
}

function renderWarnings(data: DashboardData, role: AppState['role']['role']): HTMLElement {
  const independent = role === 'reviewer_independent';
  const children: HTMLElement[] = [
    headingWithHelp('h3', t('dashboard.warningsHeading'), 'dashboardWarnings'),
    el('p', { id: 'dashboard-warnings-note',
      text: t(independent ? 'dashboard.warningsNoteIndependent' : 'dashboard.warningsNote') }),
  ];
  const headers: MessageKey[] = ['dashboard.headStudy', 'dashboard.warningsConsistency', 'dashboard.warningsOutOfRange'];
  if (!independent) headers.push('dashboard.warningsAnchorFailed', 'dashboard.warningsDerivation');
  const rows: HTMLElement[] = [];
  for (const { studyId, studyLabel, warnings } of data.rows) {
    const counts = [warnings.consistency, warnings.outOfRange];
    if (!independent) counts.push(warnings.anchorFailed, warnings.derivation);
    if (warnings.firstCellKey === null || counts.every((count) => count === 0)) continue;
    rows.push(el('tr', {}, [
      el('td', {}, [el('a', { text: studyLabel, attributes: { href: verifyHref(studyId, warnings.firstCellKey) } })]),
      ...counts.map((count) => el('td', { text: count === 0 ? '—' : String(count) })),
    ]));
  }
  if (rows.length === 0) {
    children.push(el('p', { id: 'dashboard-warnings-empty', text: t('dashboard.warningsEmpty') }));
  } else {
    children.push(el('table', {}, [
      el('thead', {}, [el('tr', {}, headers.map((key) => el('th', { text: t(key), attributes: { scope: 'col' } })))]),
      el('tbody', {}, rows),
    ]));
  }
  return el('section', { id: 'dashboard-warnings' }, children);
}

export function renderDashboardView(state: AppState, ctx: ViewContext): HTMLElement {
  const children: HTMLElement[] = [
    headingWithHelp('h2', t('app.navDashboard'), 'dashboard'),
    el('p', {
      className: 'view__lead',
      text: t('dashboard.lead'),
    }),
  ];
  const dashboard = state.dashboard;
  const finish = (): HTMLElement => {
    const role = state.role.role ?? 'owner';
    if (role === 'owner' || role === 'adjudicator') {
      children.push(renderDashboardComparison(dashboard.comparison, ctx.dashboard));
    }
    if ((state.role.role ?? 'owner') === 'owner') {
      children.push(renderDashboardUsage(dashboard.usage, ctx.dashboard));
    }
    return el('section', { className: 'view view--dashboard' }, children);
  };

  if (dashboard.loadError !== null) {
    const reload = el('button', {
      id: 'dashboard-reload',
      text: t('common.reload'),
      attributes: { type: 'button' },
    });
    reload.addEventListener('click', () => ctx.dashboard.onReload());
    children.push(
      el('p', {
        id: 'dashboard-load-error',
        className: 'dashboard__error',
        attributes: { role: 'alert' },
        text: t('dashboard.loadError', { reason: dashboard.loadError }),
      }),
      reload,
    );
    return finish();
  }

  if (dashboard.data === null || dashboard.loading) {
    children.push(el('p', { id: 'dashboard-loading', text: t('dashboard.loading') }));
    return finish();
  }

  const reviewSets = renderReviewSetProgress(state);
  if (reviewSets !== null) children.push(reviewSets);

  if (dashboard.data.rows.length === 0) {
    children.push(
      el('div', { id: 'dashboard-empty', className: 'dashboard__empty' }, [
        el('p', { text: t('dashboard.emptyBody') }),
        el('a', { text: t('dashboard.emptyLink'), attributes: { href: '#/extract' } }),
      ]),
    );
    return finish();
  }

  children.push(
    renderSummary(dashboard.data),
    renderMatrix(dashboard.data, state),
    renderConsults(dashboard.data),
    renderWarnings(dashboard.data, state.role.role),
  );
  return finish();
}
