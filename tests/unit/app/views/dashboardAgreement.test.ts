import { renderDashboardAgreement } from '../../../../src/app/views/dashboardAgreement';
import type { AgreementOverview } from '../../../../src/features/adjudication/agreementOverview';
import { setUiLanguage } from '../../../../src/lib/i18n';

function sample(): AgreementOverview {
  const totals = {
    excludedAfterOpening: { aiHuman: 0, humanHuman: 0 },
    aiBefore: { accept: 6, decided: 10, edit: 1, reject: 2, notReported: 1, ownAccept: 2, ownDecided: 5 },
    aiAfter: { compared: 5, same: 3, different: 1, notReported: 1, unresolved: 1 },
    humanBefore: { pairCount: 22, agreementCount: 18, kappa: 0.617, oneSided: 1 },
    humanAfter: { same: 18, corrected: 2, opened: 0, adjudicated: 2, unresolved: 1, later: 2, differed: 5, differedResolved: 4 },
  };
  return {
    mode: 'pair', openedStudies: [], totals, rows: [{ opened: false, studyId: 'a b', studyLabel: 'Smith', ...totals }],
    withAiStudyCount: 1, incompleteCount: 2, selectableCount: 3, calibrationCount: 4,
    excludedStudies: [{ studyId: 'x', studyLabel: 'X' }, { studyId: 'y', studyLabel: 'Y' }],
  };
}

function render(data: AgreementOverview): HTMLElement {
  const root = document.createElement('section');
  root.append(...renderDashboardAgreement(data));
  return root;
}

test('相談前後の母数、内訳、注記と裁定へのリンクを示す', () => {
  const root = render(sample());
  const cells = [...root.querySelectorAll('#dashboard-agreement-table td')].map((td) => td.textContent);
  expect(cells).toHaveLength(4);
  expect(cells[0]).toContain('6 / 10（60%）人が AI の値を無修正で承認した判定');
  expect(cells[0]).toContain('修正 1・削除（棄却と報告なし） 3');
  expect(cells[0]).toContain('うち自分の判定: 2 / 5（40%）');
  expect(cells[1]).toContain('3 / 5（60%）最終値が AI の値と同じセル');
  expect(cells[1]).toContain('違う値になった 1・報告なしになった 1');
  expect(cells[1]).toContain('未解消の 1 セルは含みません');
  expect(cells[2]).toContain('18 / 22（82%）2 人の値が同じセル κ 0.62');
  expect(cells[2]).toContain('値が違った 4');
  expect(cells[2]).toContain('片方だけが値を入れた 1');
  expect(cells[2]).toContain('2 人とも AI の値を見ているため、独立した一致ではありません');
  expect(cells[3]).toContain('未解消 1 セル');
  expect(cells[3]).toContain('値が違ったか片方だけだった 5 セルのうち、4 セルは解消済み');
  expect(cells[3]).not.toMatch(/[κ%]/);
  expect([...root.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['Smith', '#/adjudicate?study=a%20b'], ['1', '#/adjudicate?study=a%20b'],
  ]);
  const bar = root.querySelector('[role="img"]')!;
  expect(bar.getAttribute('aria-label')).toBe('最初から同じ 18、判定を直してそろった 2、裁定で決めた 2、未解消 1、後から足したセル 2');
  expect([...bar.querySelectorAll('span')].map((part) => [part.style.width, part.textContent])).toEqual([
    ['72%', '18'], ['8%', '2'], ['8%', '2'], ['4%', ''], ['8%', '2'],
  ]);
  expect(root.querySelectorAll('#dashboard-agreement-notes li')).toHaveLength(4);
  expect([...root.querySelectorAll('b')].slice(-2).map((b) => b.textContent)).toEqual(['相談前', '相談後']);
  const excluded = root.querySelector('#dashboard-agreement-excluded')!.textContent;
  for (const text of ['2 人とも検証を終えておらず、途中で開いてもいない 2', '3 人以上が判定した 3', 'キャリブレーションの 4', '除外済みの 2 件の研究（X、Y）']) {
    expect(excluded).toContain(text);
  }
  const studies = root.querySelector('#dashboard-agreement-studies')!;
  expect([...studies.querySelectorAll('tbody tr:first-child td')].map((td) => td.textContent))
    .toEqual(['6 / 10（60%）', '3 / 5（60%）', '18 / 22（82%）', '5', '4', '1']);
  expect(studies.querySelectorAll('.dashboard__row--excluded')).toHaveLength(2);
  expect(studies.querySelector('tbody tr:last-child')?.textContent).toBe('Y除外済み・集計外' + '—'.repeat(6));
});

test('一部だけが AI を参照し、片側入力や未解消がない場合', () => {
  const data = sample();
  data.totals.aiBefore.ownDecided = 0;
  data.totals.aiAfter.unresolved = 0;
  Object.assign(data.totals.humanBefore!, { oneSided: 0, kappa: null });
  Object.assign(data.totals.humanAfter!, { later: 0, unresolved: 0, differed: 4 });
  data.rows.push({ ...data.rows[0]!, studyId: 'b', studyLabel: 'B' });
  const root = render(data);
  expect(root.textContent).toContain('1 件の研究は 2 人とも AI');
  expect(root.textContent).toContain('κ —');
  expect(root.textContent).toContain('値が違った 4 セルのうち、4 セルは解消済み');
  expect(root.textContent).not.toMatch(/うち自分|片方だけ(?:が|だった)|未解消の|後から足した/);
  expect(root.querySelectorAll('a')).toHaveLength(0);
  expect(root.querySelectorAll('.dashboard__bar span')).toHaveLength(3);
  expect(root.querySelectorAll('.dashboard__legend li')).toHaveLength(4);
  data.totals.humanAfter!.unresolved = 1;
  data.rows[1]!.humanAfter = { ...data.totals.humanAfter!, unresolved: 0 };
  expect(render(data).querySelectorAll('#dashboard-agreement-table a')).toHaveLength(1);
});

test('比較セルがないときは棒・凡例を出さず、対象外がなければ注記を省く', () => {
  const data = sample();
  data.incompleteCount = data.selectableCount = data.calibrationCount = data.withAiStudyCount = 0;
  data.excludedStudies = [];
  data.totals.humanAfter = { same: 0, corrected: 0, opened: 0, adjudicated: 0, later: 0, unresolved: 0, differed: 0, differedResolved: 0 };
  data.totals.humanBefore = { pairCount: 0, agreementCount: 0, kappa: null, oneSided: 0 };
  const root = render(data);
  expect(root.querySelector('.dashboard__bar, .dashboard__legend, #dashboard-agreement-excluded')).toBeNull();
  expect(root.textContent).not.toMatch(/独立した一致|セルのうち/);
});

test('1 人なら人同士の列を省き、初回と現在の値を示す', () => {
  const data = sample();
  data.mode = 'single';
  data.totals.humanBefore = data.totals.humanAfter = null;
  data.rows[0]!.humanBefore = data.rows[0]!.humanAfter = null;
  const root = render(data);
  expect(root.querySelector('thead')?.textContent).toBe('比べるもの最初の判定今の値');
  expect(root.querySelector('td[colspan="2"]')?.textContent).toContain('判定した人が 1 人だけ');
  expect(root.querySelectorAll('#dashboard-agreement-notes li')).toHaveLength(2);
  expect(root.querySelectorAll('#dashboard-agreement-studies thead th')).toHaveLength(3);
  expect(root.querySelector('#dashboard-agreement-studies thead')?.textContent).toContain('（今の値）');
  expect(root.textContent).not.toContain('相談前');
});

test.each(['single', 'pair'] as const)('対象なしでも含まない研究を示す %s', (mode) => {
  const root = render({ ...sample(), mode, rows: [] });
  expect(root.querySelector('table, #dashboard-agreement-notes')).toBeNull();
  expect(root.querySelector('#dashboard-agreement-empty')?.textContent).toBe(mode === 'pair'
    ? '2 人とも検証を終えた研究がまだありません。終えた研究か途中で開いた研究から順に、ここに入ります。'
    : '検証を終えた研究がまだありません。終えた研究から順に、ここに入ります。');
  expect(root.querySelector('#dashboard-agreement-excluded')?.textContent?.startsWith(mode === 'pair'
    ? '2 人とも検証を終えておらず、途中で開いてもいない 2' : '検証を終えていない 2')).toBe(true);
});

test('英語では除外研究名をコンマで区切る', () => {
  setUiLanguage('en');
  try {
    expect(render(sample()).textContent).toContain('2 (X, Y)');
  } finally {
    setUiLanguage('ja');
  }
});

test('途中で開いた研究の名前・除外数・集計時点を明示し、該当セルだけ棒と凡例に加える', () => {
  const data = sample();
  const before = render(data);
  expect(before.querySelector('#dashboard-agreement-opened, .dashboard__part--opened')).toBeNull();
  expect(before.querySelector('#dashboard-agreement-notes')?.textContent).not.toContain('途中で開いた');
  data.rows[0]!.opened = true;
  data.openedStudies = [data.rows[0]!];
  data.totals.excludedAfterOpening = { aiHuman: 5, humanHuman: 3 };
  data.totals.humanAfter!.opened = 3;
  const root = render(data);
  expect(root.querySelector('#dashboard-agreement-opened strong')?.textContent).toBe('途中で開いた研究: 1 件（Smith）');
  expect(root.querySelector('#dashboard-agreement-opened')?.textContent).toContain('AI と人から 5 件、人と人から 3 セル');
  expect(root.querySelector('#dashboard-agreement-notes li')?.textContent).toContain('途中で開いた研究は、開いた時点の判定です。');
  expect(root.querySelector('.dashboard__bar')?.getAttribute('aria-label')).toContain('未解消 1、途中で開いた後の判定 3、後から');
  expect(root.querySelector('.dashboard__bar .dashboard__part--opened')?.textContent).toBe('3');
  expect(root.querySelector('.dashboard__legend')?.textContent).toContain('途中で開いた後の判定 3');
  expect(root.querySelector('#dashboard-agreement-studies tbody th')?.textContent).toBe('Smith途中で開いた');
});
