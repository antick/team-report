/**
 * Hand-built SVG charts. Every mark has an aria-label and a hover/focus
 * tooltip, every multi-series chart has a legend, and each chart ships with a
 * table view, so nothing depends on colour alone.
 */
import { formatDate } from '../time.ts';
import type { WeekBucket } from '../types.ts';
import { fmt, h, s } from './dom.ts';

export interface Series {
  key: string;
  label: string;
  /** CSS colour, usually a var(--series-n). */
  color: string;
  /** Optional SVG pattern id for a texture fill (second encoding). */
  pattern?: string;
}

const FONT = 12;

function niceScale(max: number, target = 4): { top: number; step: number } {
  if (max <= 0) return { top: 1, step: 1 };
  const raw = max / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= raw) ?? 10 * mag;
  const wholeStep = Math.max(1, Math.round(step));
  return { top: Math.ceil(max / wholeStep) * wholeStep, step: wholeStep };
}

/** A bar whose far end (away from the baseline) has 4px rounded corners. */
function barPath(x: number, y: number, w: number, hgt: number, orientation: 'up' | 'right'): string {
  const r = Math.min(4, orientation === 'up' ? w / 2 : hgt / 2, orientation === 'up' ? hgt : w);
  if (orientation === 'right') {
    return `M${x},${y}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${hgt - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - r)}z`;
  }
  return `M${x},${y + hgt}v${-(hgt - r)}a${r},${r} 0 0 1 ${r},${-r}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${hgt - r}z`;
}

function textWidth(text: string): number {
  return text.length * FONT * 0.58;
}

function truncate(text: string, maxWidth: number): string {
  if (textWidth(text) <= maxWidth) return text;
  const chars = Math.max(1, Math.floor(maxWidth / (FONT * 0.58)) - 1);
  return `${text.slice(0, chars)}…`;
}

export function weekLabel(w: WeekBucket): string {
  return formatDate(w.from, undefined, false);
}

function svgRoot(width: number, height: number, label: string): SVGElement {
  return s('svg', {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    role: 'group',
    'aria-label': `${label}. Use the arrow keys to move between bars.`,
    class: 'chart-svg',
  });
}

const ARROWS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Make the chart one Tab stop: arrow keys, Home and End move between its bars. */
function withArrowKeys(svg: SVGElement): SVGElement {
  // The bars' own labels carry every value, so the drawn text would only be read twice.
  for (const text of svg.querySelectorAll('text')) text.setAttribute('aria-hidden', 'true');
  const marks = [...svg.querySelectorAll<SVGElement>('.mark')];
  const makeTabStop = (current: number): void => {
    for (const [i, mark] of marks.entries()) mark.setAttribute('tabindex', i === current ? '0' : '-1');
  };
  makeTabStop(0);
  svg.addEventListener('focusin', (e) => makeTabStop(marks.indexOf(e.target as SVGElement)));
  svg.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return; // Browser shortcuts, such as Alt+Left to go back.
    const current = marks.indexOf(e.target as SVGElement);
    const step = ARROWS[e.key];
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? marks.length - 1 : step ? current + step : current;
    if (next === current) return;
    e.preventDefault();
    marks[Math.min(marks.length - 1, Math.max(0, next))]?.focus();
  });
  return svg;
}

function texturePattern(id: string, color: string): SVGElement {
  return s(
    'pattern',
    { id, width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
    s('rect', { width: 6, height: 6, fill: color }),
    s('line', { x1: 0, y1: 0, x2: 0, y2: 6, stroke: 'var(--surface-1)', 'stroke-width': 2.5 }),
  );
}

/** Horizontal bars, one per row, with names on the left and values on the right. */
export function horizontalBars(
  rows: Array<{ label: string; value: number; tip: string }>,
  width: number,
  label: string,
): SVGElement {
  const rowH = 28;
  const labelW = Math.min(170, Math.max(80, width * 0.32));
  const valueW = 44;
  const plotW = Math.max(40, width - labelW - valueW);
  const height = rows.length * rowH + 4;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const svg = svgRoot(width, height, label);
  rows.forEach((row, i) => {
    const y = i * rowH + 4;
    const w = (row.value / max) * plotW;
    svg.append(
      s(
        'text',
        { x: labelW - 8, y: y + rowH / 2, 'text-anchor': 'end', 'dominant-baseline': 'middle', class: 'chart-label' },
        truncate(row.label, labelW - 12),
      ),
    );
    const g = s('g', { 'data-tip': row.tip, 'aria-label': row.tip, role: 'img', class: 'mark' });
    g.append(s('rect', { x: labelW, y: y + 2, width: plotW + valueW, height: rowH - 4, fill: 'transparent' }));
    if (w > 0)
      g.append(s('path', { d: barPath(labelW, y + 5, Math.max(w, 2), rowH - 10, 'right'), fill: 'var(--series-1)' }));
    svg.append(g);
    svg.append(
      s(
        'text',
        { x: labelW + w + 6, y: y + rowH / 2, 'dominant-baseline': 'middle', class: 'chart-value' },
        fmt(row.value),
      ),
    );
  });
  return withArrowKeys(svg);
}

interface ColumnOptions {
  weeks: WeekBucket[];
  series: Series[];
  /** values[seriesIndex][weekIndex] */
  values: number[][];
  width: number;
  label: string;
  mode: 'stacked' | 'grouped';
  unit: string;
}

/** Weekly columns: stacked (one column per week) or grouped (side by side). */
export function weeklyColumns(o: ColumnOptions): SVGElement {
  const height = 240;
  const pad = { top: 22, right: 8, bottom: 28, left: 34 };
  const plotW = Math.max(60, o.width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const n = o.weeks.length;
  const totals = o.weeks.map((_, wi) => o.values.reduce((sum, row) => sum + (row[wi] ?? 0), 0));
  const max = o.mode === 'stacked' ? Math.max(0, ...totals) : Math.max(0, ...o.values.flat());
  const { top, step } = niceScale(max);
  const y = (v: number): number => pad.top + plotH - (v / top) * plotH;
  const slot = plotW / Math.max(1, n);
  const colW = Math.max(3, Math.min(44, slot * 0.66));

  const svg = svgRoot(o.width, height, o.label);
  const defs = s('defs');
  for (const se of o.series) if (se.pattern) defs.append(texturePattern(se.pattern, se.color));
  svg.append(defs);

  for (let v = 0; v <= top; v += step) {
    svg.append(
      s('line', {
        x1: pad.left,
        x2: pad.left + plotW,
        y1: y(v),
        y2: y(v),
        class: v === 0 ? 'chart-baseline' : 'chart-grid',
      }),
    );
    svg.append(
      s(
        'text',
        { x: pad.left - 6, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle', class: 'chart-axis' },
        fmt(v),
      ),
    );
  }

  const labelEvery = Math.max(1, Math.ceil((n * 46) / plotW));
  o.weeks.forEach((week, wi) => {
    const cx = pad.left + slot * wi + slot / 2;
    if (wi % labelEvery === 0) {
      svg.append(s('text', { x: cx, y: height - 10, 'text-anchor': 'middle', class: 'chart-axis' }, weekLabel(week)));
    }
    const weekName = `week of ${formatDate(week.from)}`;
    if (o.mode === 'stacked') {
      let base = 0;
      const visible = o.series.map((_, si) => si).filter((si) => (o.values[si]?.[wi] ?? 0) > 0);
      visible.forEach((si, idx) => {
        const v = o.values[si]?.[wi] ?? 0;
        const se = o.series[si] as Series;
        const y0 = y(base);
        const y1 = y(base + v);
        const gap = idx > 0 ? 2 : 0; // 2px surface gap between stacked segments
        const segH = Math.max(1, y0 - y1 - gap);
        const isTop = idx === visible.length - 1;
        const tip = `${se.label}, ${weekName}: ${fmt(v)} ${o.unit}`;
        svg.append(
          s('path', {
            d: isTop
              ? barPath(cx - colW / 2, y1, colW, segH, 'up')
              : `M${cx - colW / 2},${y1}h${colW}v${segH}h${-colW}z`,
            fill: se.pattern ? `url(#${se.pattern})` : se.color,
            'data-tip': tip,
            'aria-label': tip,
            role: 'img',
            class: 'mark',
          }),
        );
        base += v;
      });
      if (totals[wi]) {
        svg.append(
          s(
            'text',
            { x: cx, y: y(totals[wi] ?? 0) - 6, 'text-anchor': 'middle', class: 'chart-value' },
            fmt(totals[wi] ?? 0),
          ),
        );
      }
    } else {
      const k = o.series.length;
      const bw = Math.max(2, (colW - 2 * (k - 1)) / k);
      o.series.forEach((se, si) => {
        const v = o.values[si]?.[wi] ?? 0;
        const x = cx - colW / 2 + si * (bw + 2);
        const tip = `${se.label}, ${weekName}: ${fmt(v)}`;
        const g = s('g', { 'data-tip': tip, 'aria-label': tip, role: 'img', class: 'mark' });
        g.append(s('rect', { x, y: pad.top, width: bw, height: plotH, fill: 'transparent' }));
        if (v > 0)
          g.append(
            s('path', {
              d: barPath(x, y(v), bw, y(0) - y(v), 'up'),
              fill: se.pattern ? `url(#${se.pattern})` : se.color,
            }),
          );
        svg.append(g);
      });
    }
  });
  return withArrowKeys(svg);
}

export function legend(series: Series[]): HTMLElement {
  return h(
    'ul',
    { class: 'legend', 'aria-label': 'Legend' },
    ...series.map((se) =>
      h(
        'li',
        null,
        h('span', {
          class: `swatch${se.pattern ? ' swatch-texture' : ''}`,
          style: `--swatch:${se.color}`,
          'aria-hidden': 'true',
        }),
        se.label,
      ),
    ),
  );
}

/** Shared tooltip for every element with data-tip inside `root`. */
export function attachTooltip(root: HTMLElement): void {
  const tip = h('div', { class: 'tooltip', role: 'status', 'aria-live': 'polite', hidden: true });
  document.body.append(tip);
  const show = (target: Element, x: number, y: number): void => {
    const text = target.getAttribute('data-tip');
    if (!text) return;
    tip.textContent = text;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    const left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x - r.width / 2));
    const top = y - r.height - 12 < 8 ? y + 16 : y - r.height - 12;
    tip.style.left = `${left + window.scrollX}px`;
    tip.style.top = `${top + window.scrollY}px`;
  };
  const hide = (): void => {
    tip.hidden = true;
  };
  root.addEventListener('pointermove', (e) => {
    const target = (e.target as Element).closest('[data-tip]');
    if (target) show(target, e.clientX, e.clientY);
    else hide();
  });
  root.addEventListener('pointerleave', hide);
  root.addEventListener('focusin', (e) => {
    const target = (e.target as Element).closest('[data-tip]');
    if (!target) return;
    const r = target.getBoundingClientRect();
    show(target, r.left + r.width / 2, r.top);
  });
  root.addEventListener('focusout', hide);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hide();
  });
}
