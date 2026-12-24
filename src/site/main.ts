import { analyze, groupBy } from '../analyze/report.ts';
import { UNTAGGED } from '../analyze/rules.ts';
import {
  daysBetween,
  formatDate,
  formatRange,
  isValidDate,
  localDate,
  PRESET_LABELS,
  PRESETS,
  resolvePreset,
} from '../time.ts';
import type { PeriodReport, PersonStats, SiteData, WorkItem } from '../types.ts';
import { attachTooltip, horizontalBars, legend, type Series, weekLabel, weeklyColumns } from './charts.ts';
import { clear, fmt, fmtHours, h, plural } from './dom.ts';
import { dataBounds, findSummary, type Selection, selectionFromSearch } from './period.ts';

const OTHER_COLOR = 'var(--series-other)';
const SLOTS = 7;
const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el;
};

let data: SiteData;
let selection: Selection;
let colorOf: (login: string) => { color: string; slot: number | null } = () => ({ color: OTHER_COLOR, slot: null });
let tableSort: { key: keyof PersonStats; dir: 1 | -1 } = { key: 'mergedPrs', dir: -1 };
let closedGrouping: 'type' | 'person' = 'type';
let chartObservers: ResizeObserver[] = [];

// ---------- theme ----------

const THEME_KEY = 'team-report-theme';
function readTheme(): string {
  try {
    return localStorage.getItem(THEME_KEY) ?? 'system';
  } catch {
    return 'system';
  }
}
function applyTheme(theme: string): void {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* storage may be blocked */
  }
}
function setupTheme(): void {
  const select = $('theme') as HTMLSelectElement;
  select.value = readTheme();
  applyTheme(select.value);
  select.addEventListener('change', () => applyTheme(select.value));
}

// ---------- selection & URL ----------

function today(): string {
  return localDate(Date.now(), data.options.timezone);
}

function writeUrl(sel: Selection): void {
  const params = new URLSearchParams(location.search);
  params.delete('range');
  params.delete('from');
  params.delete('to');
  if (sel.preset === 'custom') {
    params.set('from', sel.range.from);
    params.set('to', sel.range.to);
  } else params.set('range', sel.preset);
  history.replaceState(null, '', `${location.pathname}?${params.toString()}${location.hash}`);
}

function select(sel: Selection): void {
  selection = sel;
  writeUrl(sel);
  syncPicker();
  render();
}

// ---------- period picker ----------

function setupPicker(): void {
  const presets = $('presets');
  for (const p of PRESETS) {
    presets.append(
      h(
        'button',
        {
          type: 'button',
          'data-preset': p,
          'aria-pressed': 'false',
          onclick: () => {
            select({
              preset: p,
              range: resolvePreset(p, Date.now(), data.options.timezone, data.options.weekStartsOn),
            });
          },
        },
        PRESET_LABELS[p],
      ),
    );
  }
  const from = $('from') as HTMLInputElement;
  const to = $('to') as HTMLInputElement;
  const bounds = dataBounds(data);
  for (const input of [from, to]) {
    input.min = bounds.from;
    input.max = today();
  }
  $('custom').addEventListener('submit', (e) => {
    e.preventDefault();
    const error = $('custom-error');
    if (!isValidDate(from.value) || !isValidDate(to.value)) {
      error.textContent = 'Choose both dates.';
      return;
    }
    if (daysBetween(from.value, to.value) < 0) {
      error.textContent = 'The start date must be on or before the end date.';
      return;
    }
    error.textContent = '';
    select({ preset: 'custom', range: { from: from.value, to: to.value } });
  });
}

function syncPicker(): void {
  for (const b of $('presets').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-preset') === selection.preset));
  }
  ($('from') as HTMLInputElement).value = selection.range.from;
  ($('to') as HTMLInputElement).value = selection.range.to;
}

// ---------- shared bits ----------

function section(id: string, title: string, ...children: Array<Node | null | false>): HTMLElement {
  const el = $(id);
  clear(el);
  el.append(h('h2', null, title), ...children.filter((c): c is Node => Boolean(c)));
  return el;
}

/** Redrawing a section replaces its buttons, so move focus to the new copy of the one just pressed. */
function refocus(sectionId: string, key: string): void {
  $(sectionId).querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
}

function tableView(caption: string, head: string[], rows: Array<Array<string | number>>): HTMLElement {
  return h(
    'details',
    { class: 'table-view' },
    h('summary', null, 'Show as table'),
    h(
      'div',
      { class: 'table-scroll' },
      h(
        'table',
        null,
        h('caption', { class: 'visually-hidden' }, caption),
        h('thead', null, h('tr', null, ...head.map((c, i) => h('th', { scope: 'col', class: i ? 'num' : null }, c)))),
        h(
          'tbody',
          null,
          ...rows.map((r) =>
            h(
              'tr',
              null,
              ...r.map((c, i) =>
                i
                  ? h('td', { class: 'num' }, typeof c === 'number' ? fmt(c) : c)
                  : h('th', { scope: 'row' }, String(c)),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

function chartBox(title: string, description: string, chart: (width: number) => Node, extra: Node[] = []): HTMLElement {
  const box = h(
    'figure',
    { class: 'card chart' },
    h('figcaption', null, h('h3', null, title), h('p', { class: 'muted' }, description)),
  );
  const holder = h('div', { class: 'chart-holder' });
  box.append(...extra, holder);
  // Charts are drawn at their real width so text stays legible on phones,
  // and redrawn whenever their container changes size.
  let lastWidth = 0;
  const observer = new ResizeObserver((entries) => {
    const width = Math.floor(entries[0]?.contentRect.width ?? 0);
    if (width <= 0 || width === lastWidth) return;
    lastWidth = width;
    clear(holder);
    holder.append(chart(Math.max(240, width)));
  });
  observer.observe(holder);
  chartObservers.push(observer);
  return box;
}

function link(item: WorkItem): HTMLElement {
  const ref = `${item.repo.split('/')[1] ?? item.repo}#${item.number}`;
  return h('a', { href: item.url, rel: 'noopener', target: '_blank' }, ref);
}

// ---------- sections ----------

function renderHeader(report: PeriodReport): void {
  $('period-label').textContent = `${formatRange(report.range)} · ${data.options.timezone}`;
  const bounds = dataBounds(data);
  const warn = $('range-warning');
  const notes: string[] = [];
  if (daysBetween(bounds.from, report.range.from) < 0)
    notes.push(`Data starts on ${formatDate(bounds.from)}; earlier days are not included.`);
  if (daysBetween(report.range.to, bounds.to) < 0) notes.push(`Data was last refreshed on ${formatDate(bounds.to)}.`);
  warn.textContent = notes.join(' ');
  warn.hidden = notes.length === 0;
}

function renderTotals(r: PeriodReport): void {
  const t = r.totals;
  const tiles: Array<[string, number, string]> = [
    ['Merged PRs', t.mergedPrs, 'Pull requests merged into working branches'],
    ['Tickets', t.tickets, 'Unique issues closed or referenced by merged PRs'],
    ['Commits', t.commits, 'Sum of commits in merged PRs'],
    ['Contributors', t.contributors, 'People with at least one merged PR'],
    ['Issues created', t.issuesCreated, 'Opened by people (bots excluded)'],
    ['Issues closed', t.issuesClosed, 'Closed by people (bots excluded)'],
  ];
  const extras: string[] = [];
  if (t.promotions)
    extras.push(
      `${plural(t.promotions, 'promotion PR')} into ${data.options.releaseBranches.join(', ')} counted separately`,
    );
  if (t.botPrs) extras.push(`${plural(t.botPrs, 'bot PR')} excluded`);
  if (t.botIssuesCreated || t.botIssuesClosed)
    extras.push(`${fmt(t.botIssuesCreated)} bot-created and ${fmt(t.botIssuesClosed)} bot-closed issues excluded`);
  extras.push(`+${fmt(t.additions)} / −${fmt(t.deletions)} lines`, `${plural(t.reviewsGiven, 'PR review')}`);
  section(
    'totals',
    'Headline totals',
    h(
      'dl',
      { class: 'tiles' },
      ...tiles.map(([label, value, hint]) =>
        h('div', { class: 'tile', title: hint }, h('dt', null, label), h('dd', null, fmt(value))),
      ),
    ),
    h('p', { class: 'muted small' }, extras.join(' · ')),
  );
}

function renderSummary(r: PeriodReport): void {
  const el = $('summary');
  const summary = data.hideTitles ? null : findSummary(data, r.range);
  el.hidden = !summary;
  if (!summary) {
    clear(el);
    return;
  }
  const body = h('div', { class: 'summary-text' });
  let list: HTMLElement | null = null;
  for (const line of summary.text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)) {
    if (/^[-*•]\s+/.test(line)) {
      if (!list) {
        list = h('ul');
        body.append(list);
      }
      list.append(h('li', null, line.replace(/^[-*•]\s+/, '')));
    } else {
      list = null;
      body.append(h('p', null, line));
    }
  }
  section(
    'summary',
    'What shipped',
    body,
    h(
      'p',
      { class: 'muted small' },
      `AI-written summary of the ${summary.kind} ${formatRange(summary.range)}, generated ${formatDate(summary.generatedAt.slice(0, 10))} with ${summary.model}. Check the list below for the full record.`,
    ),
  );
}

function renderCharts(r: PeriodReport): void {
  for (const o of chartObservers) o.disconnect();
  chartObservers = [];
  const active = r.people.filter((p) => p.mergedPrs > 0);
  const charts: HTMLElement[] = [];

  charts.push(
    chartBox(
      'Merged PRs per person',
      'Promotions and bot PRs excluded.',
      (width) =>
        active.length
          ? horizontalBars(
              active.map((p) => ({
                label: p.name,
                value: p.mergedPrs,
                tip: `${p.name}: ${plural(p.mergedPrs, 'merged PR')}, ${plural(p.tickets, 'ticket')}`,
              })),
              width,
              'Merged pull requests per person',
            )
          : h('p', { class: 'empty' }, 'No merged PRs in this period.'),
      [
        tableView(
          'Merged PRs per person',
          ['Person', 'Merged PRs', 'Tickets'],
          active.map((p) => [p.name, p.mergedPrs, p.tickets]),
        ),
      ],
    ),
  );

  // Stacked weekly merges: fixed colour per person across every period; the rest fold into "Other".
  const slotted = active
    .filter((p) => colorOf(p.login).slot !== null)
    .sort((a, b) => (colorOf(a.login).slot ?? 0) - (colorOf(b.login).slot ?? 0));
  const others = active.filter((p) => colorOf(p.login).slot === null);
  const series: Series[] = slotted.map((p) => ({ key: p.login, label: p.name, color: colorOf(p.login).color }));
  const values = slotted.map((p) => p.mergesByWeek);
  if (others.length) {
    series.push({ key: 'other', label: `Other (${others.length})`, color: OTHER_COLOR, pattern: 'tex-other' });
    values.push(r.weeks.map((_, wi) => others.reduce((sum, p) => sum + (p.mergesByWeek[wi] ?? 0), 0)));
  }
  const weekHead = ['Person', ...r.weeks.map(weekLabel)];
  charts.push(
    chartBox(
      'Merges by week',
      `7-day buckets from ${formatDate(r.range.from)}; the last bucket may be shorter.`,
      (width) =>
        active.length
          ? weeklyColumns({
              weeks: r.weeks,
              series,
              values,
              width: width,
              label: 'Merged pull requests per week, stacked by person',
              mode: 'stacked',
              unit: 'merges',
            })
          : h('p', { class: 'empty' }, 'No merges in this period.'),
      [
        legend(series),
        tableView(
          'Merges by week',
          weekHead,
          series.map((se, i) => [se.label, ...(values[i] ?? [])]),
        ),
      ],
    ),
  );

  const flow: Series[] = [
    { key: 'created', label: 'Created', color: 'var(--series-1)' },
    { key: 'closed', label: 'Closed', color: 'var(--series-2)', pattern: 'tex-closed' },
  ];
  charts.push(
    chartBox(
      'Issues created vs closed',
      'Per 7-day bucket; bot activity excluded.',
      (width) =>
        weeklyColumns({
          weeks: r.weeks,
          series: flow,
          values: [r.issueFlow.created, r.issueFlow.closed],
          width: width,
          label: 'Issues created and closed per week',
          mode: 'grouped',
          unit: 'issues',
        }),
      [
        legend(flow),
        tableView(
          'Issues created vs closed',
          ['Week', 'Created', 'Closed'],
          r.weeks.map((w, i) => [weekLabel(w), r.issueFlow.created[i] ?? 0, r.issueFlow.closed[i] ?? 0]),
        ),
      ],
    ),
  );

  section('charts', 'Activity', h('div', { class: 'charts-grid' }, ...charts));
}

function typeMixText(mix: Record<string, number>): string {
  return Object.entries(mix)
    .sort((a, b) => (a[0] === UNTAGGED ? 1 : b[0] === UNTAGGED ? -1 : b[1] - a[1]))
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ');
}

function renderPeople(r: PeriodReport): void {
  const hasActivity = (p: PersonStats): boolean => p.mergedPrs + p.reviewsGiven + p.issuesCreated + p.issuesClosed > 0;
  const active = r.people.filter(hasActivity);
  const idle = r.people.filter((p) => !hasActivity(p));
  const cards = active.map((p) => {
    const c = colorOf(p.login);
    return h(
      'article',
      { class: 'card person' },
      h(
        'header',
        null,
        h('span', { class: 'swatch', style: `--swatch:${c.color}`, 'aria-hidden': 'true' }),
        h('h3', null, p.name),
        p.name !== p.login ? h('span', { class: 'muted small' }, `@${p.login}`) : null,
      ),
      h(
        'dl',
        { class: 'big-stats' },
        h('div', null, h('dt', null, 'Merged PRs'), h('dd', null, fmt(p.mergedPrs))),
        h('div', null, h('dt', null, 'Tickets'), h('dd', null, fmt(p.tickets))),
        h('div', null, h('dt', null, 'Commits'), h('dd', null, fmt(p.commits))),
      ),
      h(
        'dl',
        { class: 'small-stats' },
        ...(
          [
            ['Lines', `+${fmt(p.additions)} / −${fmt(p.deletions)}`],
            ['Files touched', fmt(p.filesChanged)],
            ['Median time to merge', fmtHours(p.medianHoursToMerge)],
            ['Days with a merge', fmt(p.activeDays)],
            ['Reviews given', fmt(p.reviewsGiven)],
            ['Review threads received', fmt(p.reviewThreadsReceived)],
            ['Issues created / closed', `${fmt(p.issuesCreated)} / ${fmt(p.issuesClosed)}`],
            ['Merges per week', p.mergesByWeek.join(' · ')],
          ] as Array<[string, string]>
        ).map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))),
      ),
      p.mergedPrs ? h('p', { class: 'chips' }, typeMixText(p.typeMix)) : null,
    );
  });
  section(
    'people',
    'People',
    cards.length
      ? h('div', { class: 'people-grid' }, ...cards)
      : h('p', { class: 'empty' }, 'No activity in this period.'),
    idle.length ? h('p', { class: 'muted small' }, `No activity: ${idle.map((p) => p.name).join(', ')}.`) : null,
  );
}

const COLUMNS: Array<{ key: keyof PersonStats; label: string; format?: (p: PersonStats) => string }> = [
  { key: 'name', label: 'Person' },
  { key: 'mergedPrs', label: 'Merged PRs' },
  { key: 'tickets', label: 'Tickets' },
  { key: 'commits', label: 'Commits' },
  { key: 'additions', label: 'Lines +' },
  { key: 'deletions', label: 'Lines −' },
  { key: 'filesChanged', label: 'Files' },
  { key: 'medianHoursToMerge', label: 'Median to merge', format: (p) => fmtHours(p.medianHoursToMerge) },
  { key: 'activeDays', label: 'Merge days' },
  { key: 'reviewsGiven', label: 'Reviews given' },
  { key: 'reviewThreadsReceived', label: 'Threads received' },
  { key: 'issuesCreated', label: 'Issues created' },
  { key: 'issuesClosed', label: 'Issues closed' },
];

function renderTable(r: PeriodReport): void {
  const { key, dir } = tableSort;
  const rows = [...r.people].sort((a, b) => {
    const av = a[key],
      bv = b[key];
    if (av === null) return 1;
    if (bv === null) return -1;
    const cmp = typeof av === 'string' ? av.localeCompare(String(bv)) : (av as number) - (bv as number);
    return cmp * dir || a.name.localeCompare(b.name);
  });
  const head = h(
    'tr',
    null,
    ...COLUMNS.map((c, i) => {
      const sorted = c.key === key;
      return h(
        'th',
        {
          scope: 'col',
          class: i ? 'num' : null,
          'aria-sort': sorted ? (dir === 1 ? 'ascending' : 'descending') : 'none',
        },
        h(
          'button',
          {
            type: 'button',
            'data-key': c.key,
            onclick: () => {
              tableSort = { key: c.key, dir: sorted ? (dir === 1 ? -1 : 1) : c.key === 'name' ? 1 : -1 };
              renderTable(r);
              refocus('table', c.key);
            },
          },
          c.label,
          h('span', { class: 'sort-icon', 'aria-hidden': 'true' }, sorted ? (dir === 1 ? ' ▲' : ' ▼') : ' ↕'),
        ),
      );
    }),
  );
  const body = rows.map((p) =>
    h(
      'tr',
      null,
      ...COLUMNS.map((c, i) => {
        const raw = p[c.key];
        const text = c.format ? c.format(p) : typeof raw === 'number' ? fmt(raw) : String(raw);
        return i
          ? h('td', { class: 'num' }, text)
          : h(
              'th',
              { scope: 'row' },
              text,
              p.isMember ? null : h('span', { class: 'muted small' }, ' (not in team list)'),
            );
      }),
    ),
  );
  section(
    'table',
    'All numbers',
    h(
      'div',
      { class: 'table-scroll card' },
      h(
        'table',
        { class: 'sortable' },
        h(
          'caption',
          { class: 'visually-hidden' },
          'Per-person statistics for the selected period. Column headers sort the table.',
        ),
        h('thead', null, head),
        h('tbody', null, ...body),
      ),
    ),
  );
}

function itemList(items: WorkItem[], verb: string): HTMLElement {
  return h(
    'ul',
    { class: 'work-list' },
    ...items.map((i) =>
      h(
        'li',
        null,
        link(i),
        ' ',
        i.title !== null ? h('span', { class: 'title' }, i.title) : null,
        h(
          'span',
          { class: 'muted small' },
          ` — ${verb} ${i.name}, ${formatDate(localDate(i.at, data.options.timezone))}`,
        ),
      ),
    ),
  );
}

function groupedWork(items: WorkItem[], verb: string, emptyText: string): HTMLElement {
  if (!items.length) return h('p', { class: 'empty' }, emptyText);
  const groups = groupBy(items, (i) => (closedGrouping === 'type' ? i.type : i.name));
  if (data.hideTitles) {
    return h(
      'ul',
      { class: 'count-list' },
      ...groups.map((g) => h('li', null, h('span', null, g.key), h('strong', null, fmt(g.items.length)))),
    );
  }
  return h(
    'div',
    null,
    ...groups.map((g) =>
      h(
        'details',
        { class: 'group', open: true },
        h('summary', null, h('span', null, g.key), h('span', { class: 'count' }, fmt(g.items.length))),
        itemList(g.items, verb),
      ),
    ),
  );
}

function renderClosed(r: PeriodReport): void {
  const toggle = h(
    'div',
    { class: 'segmented', role: 'group', 'aria-label': 'Group closed work by' },
    ...(['type', 'person'] as const).map((g) =>
      h(
        'button',
        {
          type: 'button',
          'data-key': g,
          'aria-pressed': String(closedGrouping === g),
          onclick: () => {
            closedGrouping = g;
            renderClosed(r);
            refocus('closed', g);
          },
        },
        g === 'type' ? 'By type' : 'By person',
      ),
    ),
  );
  section(
    'closed',
    'Closed work',
    h(
      'p',
      { class: 'muted' },
      data.hideTitles
        ? 'Titles are hidden for these repositories; only counts are shown.'
        : 'Everything merged or closed in the selected period, with links to GitHub.',
    ),
    toggle,
    h(
      'div',
      { class: 'two-col' },
      h(
        'div',
        null,
        h('h3', null, `Merged pull requests (${fmt(r.mergedPrs.length)})`),
        groupedWork(r.mergedPrs, 'by', 'No merged PRs.'),
      ),
      h(
        'div',
        null,
        h('h3', null, `Closed issues (${fmt(r.closedIssues.length)})`),
        groupedWork(r.closedIssues, 'closed by', 'No closed issues.'),
      ),
    ),
    r.promotions.length && !data.hideTitles
      ? h(
          'details',
          { class: 'group' },
          h(
            'summary',
            null,
            h('span', null, 'Promotions (not counted per person)'),
            h('span', { class: 'count' }, fmt(r.promotions.length)),
          ),
          itemList(r.promotions, 'by'),
        )
      : null,
  );
}

function renderCreated(r: PeriodReport): void {
  const groups = groupBy(r.createdIssues, (i) => i.name);
  let content: HTMLElement;
  if (!r.createdIssues.length) content = h('p', { class: 'empty' }, 'No issues created in this period.');
  else if (data.hideTitles)
    content = h(
      'ul',
      { class: 'count-list' },
      ...groups.map((g) => h('li', null, h('span', null, g.key), h('strong', null, fmt(g.items.length)))),
    );
  else {
    content = h(
      'div',
      null,
      ...groups.map((g) =>
        h(
          'details',
          { class: 'group', open: true },
          h('summary', null, h('span', null, g.key), h('span', { class: 'count' }, fmt(g.items.length))),
          h(
            'ul',
            { class: 'work-list' },
            ...g.items.map((i) =>
              h(
                'li',
                null,
                link(i),
                ' ',
                i.title !== null ? h('span', { class: 'title' }, i.title) : null,
                h('span', { class: 'muted small' }, ` — ${formatDate(localDate(i.at, data.options.timezone))}`),
              ),
            ),
          ),
        ),
      ),
    );
  }
  section('created', `Issues created (${fmt(r.createdIssues.length)})`, content);
}

function render(): void {
  const report = analyze(data, selection.range, data.options);
  renderHeader(report);
  renderTotals(report);
  renderSummary(report);
  renderCharts(report);
  renderPeople(report);
  renderTable(report);
  renderClosed(report);
  renderCreated(report);
}

function setupColors(): void {
  // Rank people over the whole window once, so a person keeps their colour in every period.
  const all = analyze(data, dataBounds(data), data.options).people.filter((p) => p.mergedPrs > 0);
  const slots = new Map(all.slice(0, SLOTS).map((p, i) => [p.login.toLowerCase(), i + 1]));
  colorOf = (login) => {
    const slot = slots.get(login.toLowerCase()) ?? null;
    return { slot, color: slot ? `var(--series-${slot})` : OTHER_COLOR };
  };
}

function showError(message: string): void {
  const el = $('app-error');
  el.textContent = message;
  el.hidden = false;
  $('content').hidden = true;
}

async function main(): Promise<void> {
  setupTheme();
  try {
    const res = await fetch('data.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`data.json returned ${res.status}`);
    data = (await res.json()) as SiteData;
  } catch (err) {
    showError(
      `Could not load data.json (${(err as Error).message}). If you opened index.html from disk, run "npx team-report serve" instead.`,
    );
    return;
  }
  document.title = data.title;
  $('title').textContent = data.title;
  const repoCount = data.repositories.length;
  $('meta').textContent =
    `${plural(repoCount, 'repository', 'repositories')} · data as of ${new Date(data.generatedAt).toLocaleString(undefined, { timeZone: data.options.timezone, dateStyle: 'medium', timeStyle: 'short' })}`;
  $('repos').append(
    ...data.repositories.map((r) =>
      h('li', null, h('a', { href: `${data.webUrl}/${r}`, rel: 'noopener', target: '_blank' }, r)),
    ),
  );
  setupColors();
  selection = selectionFromSearch(location.search, Date.now(), data.options);
  setupPicker();
  syncPicker();
  writeUrl(selection);
  render();
  $('loading').hidden = true;
  $('content').hidden = false;
  attachTooltip(document.body);

  window.addEventListener('popstate', () => {
    selection = selectionFromSearch(location.search, Date.now(), data.options);
    syncPicker();
    render();
  });
}

void main();
