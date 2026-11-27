/**
 * Pure SVG and HTML chart factories + pure geometry helpers for Two Cents.
 * Zero hex literals in TS (every colour comes from CSS classes or var(--pc-*)).
 * Dashed lines use the SVG `stroke-dasharray` attribute, never CSS `dashed`.
 */
import type { DaySpend, LimitPace } from './derive.ts';
import { toneFor, type CategoryToneId } from './icons.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

// ------------------------------------------------------------------ 5.1 Ring family

export interface RingInput {
  readonly id: string;
  readonly value: number;
}

export interface RingSegmentGeometry {
  readonly id: string;
  readonly tone: CategoryToneId;
  readonly value: number;
  readonly share: number;
  readonly start: number;
  readonly length: number;
  readonly dashArray: string;
  readonly dashOffset: number;
}

export function ringSegments(
  items: readonly RingInput[],
  opts: { readonly circumference?: number; readonly gap?: number; readonly minLen?: number } = {},
): readonly RingSegmentGeometry[] {
  const C = opts.circumference ?? 2 * Math.PI * 54;
  const positive = items.filter((i) => i.value > 0);
  const total = positive.reduce((s, i) => s + i.value, 0);
  if (total <= 0 || positive.length === 0) return [];
  const gap = positive.length > 1 ? (opts.gap ?? 2.5) : 0;
  const minLen = opts.minLen ?? 3;
  const rawLens = positive.map((item) => {
    const share = item.value / total;
    return positive.length > 1 ? Math.max(minLen, share * C - gap) : C;
  });
  const usable = positive.length > 1 ? Math.max(1, C - gap * positive.length) : C;
  const rawSum = rawLens.reduce((s, l) => s + l, 0);
  const scale = rawSum > usable ? usable / rawSum : 1;
  let cursor = 0;
  return positive.map((item, idx) => {
    const length = rawLens[idx]! * scale;
    const start = cursor;
    cursor += length + gap;
    return {
      id: item.id,
      tone: toneFor(item.id),
      value: item.value,
      share: item.value / total,
      start,
      length,
      dashArray: `${length.toFixed(2)} ${(C - length).toFixed(2)}`,
      dashOffset: Number((-start).toFixed(2)),
    };
  });
}

export function ringChart(
  segments: readonly RingInput[],
  opts: { readonly size?: number; readonly stroke?: number; readonly gap?: number; readonly centerLabel?: string } = {},
): HTMLElement {
  const size = opts.size ?? 120;
  const stroke = opts.stroke ?? 12;
  const r = 54;
  const C = 2 * Math.PI * r;
  const wrap = document.createElement('div');
  wrap.className = 'pc-ring-wrap';
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;
  const svg = svgEl('svg', {
    viewBox: '0 0 120 120',
    width: size,
    height: size,
    class: 'pc-ring-svg',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(
    svgEl('circle', {
      cx: 60,
      cy: 60,
      r,
      fill: 'none',
      'stroke-width': stroke,
      class: 'pc-ring-track',
    }),
  );
  for (const seg of ringSegments(segments, { circumference: C, ...(opts.gap !== undefined ? { gap: opts.gap } : {}) })) {
    svg.append(
      svgEl('circle', {
        cx: 60,
        cy: 60,
        r,
        fill: 'none',
        'stroke-width': stroke,
        'stroke-linecap': 'butt',
        'stroke-dasharray': seg.dashArray,
        'stroke-dashoffset': seg.dashOffset,
        transform: 'rotate(-90 60 60)',
        class: `pc-seg pc-cat-${seg.tone}`,
      }),
    );
  }
  wrap.append(svg);
  if (opts.centerLabel !== undefined) {
    const center = document.createElement('span');
    center.className = 'pc-ring-center';
    center.textContent = opts.centerLabel;
    wrap.append(center);
  }
  return wrap;
}

export interface MilledRingReed {
  readonly day: number;
  readonly angleDeg: number;
  readonly height: number;
  readonly kind: 'past' | 'today' | 'lit' | 'payday' | 'future';
}

export function milledRingReeds(opts: {
  readonly daysInMonth: number;
  readonly today: number;
  readonly paydayDay: number | null;
}): readonly MilledRingReed[] {
  const n = Math.max(28, Math.min(31, opts.daysInMonth));
  const today = Math.max(1, Math.min(n, opts.today));
  const endLit = opts.paydayDay !== null && opts.paydayDay >= today ? Math.min(n, opts.paydayDay) : n;
  const out: MilledRingReed[] = [];
  for (let d = 1; d <= n; d++) {
    const angleDeg = -90 + ((d - 1) * 360) / n;
    let kind: MilledRingReed['kind'];
    let height = 9;
    if (opts.paydayDay !== null && d === opts.paydayDay) {
      kind = 'payday';
      height = 14;
    } else if (d === today) {
      kind = 'today';
      height = 12;
    } else if (d < today) {
      kind = 'past';
    } else if (d <= endLit) {
      kind = 'lit';
    } else {
      kind = 'future';
    }
    out.push({ day: d, angleDeg, height, kind });
  }
  return out;
}

export function milledRing(opts: {
  readonly daysInMonth: number;
  readonly today: number;
  readonly paydayDay: number | null;
  readonly daysToPayday: number;
  readonly nextMonth?: boolean;
  readonly size?: number;
}): HTMLElement {
  const size = opts.size ?? 96;
  const wrap = document.createElement('div');
  wrap.className = 'pc-milled';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;

  const svg = svgEl('svg', {
    viewBox: '0 0 96 96',
    width: size,
    height: size,
    class: 'pc-milled-svg',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(
    svgEl('circle', {
      cx: 48,
      cy: 48,
      r: 36,
      fill: 'none',
      'stroke-width': 1,
      class: 'pc-milled-inner',
    }),
  );

  const reeds = milledRingReeds({
    daysInMonth: opts.daysInMonth,
    today: opts.today,
    paydayDay: opts.nextMonth ? null : opts.paydayDay,
  });
  for (const reed of reeds) {
    const y = reed.kind === 'payday' ? 2 : reed.kind === 'today' ? 3 : 4;
    svg.append(
      svgEl('rect', {
        x: '47.2',
        y,
        width: '1.6',
        height: reed.height,
        rx: '0.8',
        transform: `rotate(${reed.angleDeg.toFixed(2)} 48 48)`,
        class: `pc-reed pc-reed-${reed.kind}`,
      }),
    );
    if (reed.kind === 'payday') {
      const rad = ((reed.angleDeg - 90) * Math.PI) / 180;
      const cx = 48 + Math.cos(rad) * 44.5;
      const cy = 48 + Math.sin(rad) * 44.5;
      svg.append(svgEl('circle', { cx: cx.toFixed(2), cy: cy.toFixed(2), r: '2.5', class: 'pc-reed-coin' }));
    }
  }
  if (opts.nextMonth) {
    const last = reeds[reeds.length - 1];
    if (last) {
      svg.append(
        svgEl('path', {
          d: 'M46 3.5l3 2.5-3 2.5',
          fill: 'none',
          'stroke-width': 1.5,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          transform: `rotate(${last.angleDeg.toFixed(2)} 48 48)`,
          class: 'pc-reed-notch',
        }),
      );
    }
  }
  wrap.append(svg);

  const center = document.createElement('div');
  center.className = 'pc-milled-center';
  if (opts.daysToPayday <= 0) {
    const todayLbl = document.createElement('span');
    todayLbl.className = 'pc-milled-today';
    todayLbl.textContent = 'Today';
    center.append(todayLbl);
  } else {
    const num = document.createElement('span');
    num.className = 'pc-milled-num';
    num.textContent = String(opts.daysToPayday);
    const unit = document.createElement('span');
    unit.className = 'pc-milled-unit';
    unit.textContent = opts.daysToPayday === 1 ? 'day' : 'days';
    center.append(num, unit);
  }
  wrap.append(center);
  return wrap;
}

export function miniRing(fraction: number, size = 44): SVGSVGElement {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  const r = 18;
  const C = 2 * Math.PI * r;
  const len = clamped * C;
  const svg = svgEl('svg', {
    viewBox: '0 0 44 44',
    width: size,
    height: size,
    class: 'pc-mini-ring',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(svgEl('circle', { cx: 22, cy: 22, r, fill: 'none', 'stroke-width': 5, class: 'pc-ring-track' }));
  if (len > 0.01) {
    svg.append(
      svgEl('circle', {
        cx: 22,
        cy: 22,
        r,
        fill: 'none',
        'stroke-width': 5,
        'stroke-linecap': 'round',
        'stroke-dasharray': `${len.toFixed(2)} ${(C - len).toFixed(2)}`,
        transform: 'rotate(-90 22 22)',
        class: 'pc-mini-ring-arc',
      }),
    );
  }
  return svg;
}

// ------------------------------------------------------------------ 5.2 Budget burn-up

export interface BurnUpGeometry {
  readonly maxCents: number;
  readonly capY: number;
  readonly todayX: number;
  readonly todayY: number;
  readonly projectedY: number;
  readonly actualPoints: readonly { readonly x: number; readonly y: number }[];
  readonly isStepped: boolean;
}

export function burnUpPoints(
  pace: LimitPace,
  days: readonly DaySpend[] = [],
  reconciles = false,
): BurnUpGeometry {
  const maxCents = Math.max(1, Math.round(Math.max(pace.limitCents, pace.projectedCents, pace.spentCents) * 1.08));
  const denom = Math.max(1, pace.daysInMonth - 1);
  const xOf = (day: number): number => Number((28 + ((day - 1) / denom) * 284).toFixed(2));
  const yOf = (cents: number): number => Number((116 - (cents / maxCents) * 104).toFixed(2));
  const capY = yOf(pace.limitCents);
  const todayX = xOf(pace.today);
  const todayY = yOf(pace.spentCents);
  const projectedY = yOf(pace.projectedCents);

  if (!reconciles) {
    // Honest chord: never invent intermediate days when cap spending is unitemised.
    return {
      maxCents,
      capY,
      todayX,
      todayY,
      projectedY,
      actualPoints: [
        { x: xOf(1), y: yOf(0) },
        { x: todayX, y: todayY },
      ],
      isStepped: false,
    };
  }

  const byDay = new Map<number, number>();
  for (const d of days) {
    const dayNum = Number(d.day.slice(8, 10));
    if (Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= pace.today) {
      byDay.set(dayNum, (byDay.get(dayNum) ?? 0) + d.cents);
    }
  }
  const pts: { x: number; y: number }[] = [{ x: xOf(1), y: yOf(0) }];
  let cum = 0;
  for (let d = 1; d <= pace.today; d++) {
    const add = byDay.get(d) ?? 0;
    const x = xOf(d);
    if (d > 1) pts.push({ x, y: yOf(cum) });
    cum += add;
    pts.push({ x, y: yOf(cum) });
  }
  return { maxCents, capY, todayX, todayY, projectedY, actualPoints: pts, isStepped: true };
}

export function burnUp(opts: {
  readonly pace: LimitPace;
  readonly days?: readonly DaySpend[];
  readonly reconciles: boolean;
  readonly caption: string;
  readonly limitLabel: string;
  readonly privateMode?: boolean;
}): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'pc-burnup';

  const capNote = document.createElement('p');
  capNote.className = 'pc-note pc-burnup-caption';
  capNote.textContent = opts.caption;

  if (opts.pace.today < 3) {
    wrap.append(capNote);
    return wrap;
  }

  const geom = burnUpPoints(opts.pace, opts.days, opts.reconciles);
  const toneClass = opts.pace.overLimit ? 'pc-burnup-over' : opts.pace.overPace ? 'pc-burnup-warn' : 'pc-burnup-ok';
  const svg = svgEl('svg', {
    viewBox: '0 0 320 140',
    class: `pc-burnup-svg ${toneClass}`,
    role: 'img',
    'aria-label': opts.caption,
  });

  // Baseline
  svg.append(svgEl('line', { x1: 28, y1: 116, x2: 312, y2: 116, class: 'pc-burnup-base' }));
  // Cap line (SVG stroke-dasharray attribute, never CSS dashed)
  svg.append(
    svgEl('line', {
      x1: 28,
      y1: geom.capY,
      x2: 312,
      y2: geom.capY,
      'stroke-dasharray': '4 4',
      class: 'pc-cap',
    }),
  );
  // Even pace
  svg.append(svgEl('line', { x1: 28, y1: 116, x2: 312, y2: geom.capY, class: 'pc-even' }));
  // Actual
  const actualStr = geom.actualPoints.map((p) => `${p.x},${p.y}`).join(' ');
  svg.append(svgEl('polyline', { points: actualStr, fill: 'none', class: 'pc-actual' }));
  // Projection (dotted via SVG stroke-dasharray)
  if (opts.pace.today < opts.pace.daysInMonth) {
    svg.append(
      svgEl('line', {
        x1: geom.todayX,
        y1: geom.todayY,
        x2: 312,
        y2: geom.projectedY,
        'stroke-dasharray': '1.5 4',
        'stroke-linecap': 'round',
        class: 'pc-proj',
      }),
    );
  }
  // Today marker
  svg.append(svgEl('circle', { cx: geom.todayX, cy: geom.todayY, r: 4, class: 'pc-today-dot' }));

  // Limit label (above cap line, right aligned)
  const capText = svgEl('text', {
    x: 312,
    y: Math.max(11, geom.capY - 4),
    'text-anchor': 'end',
    class: 'pc-axis',
  });
  capText.textContent = opts.privateMode ? 'Limit' : opts.limitLabel;
  svg.append(capText);

  // X-axis labels: 1, today, last day
  const addAxis = (x: number, text: string, anchor: 'start' | 'middle' | 'end'): void => {
    const t = svgEl('text', { x, y: 133, 'text-anchor': anchor, class: 'pc-axis' });
    t.textContent = text;
    svg.append(t);
  };
  addAxis(28, '1', 'start');
  if (opts.pace.today > 3 && opts.pace.today < opts.pace.daysInMonth - 2) {
    addAxis(geom.todayX, String(opts.pace.today), 'middle');
  }
  addAxis(312, String(opts.pace.daysInMonth), 'end');

  wrap.append(svg, capNote);
  return wrap;
}

// ------------------------------------------------------------------ 5.3 Daily spend calendar

export function dayCalendar(opts: {
  readonly monthKey: string;
  readonly todayDay: number;
  readonly days: readonly DaySpend[];
  readonly formatAmount: (cents: number) => string;
  readonly formatDayLabel: (dayIso: string) => string;
}): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'pc-cal-wrap';

  const [yStr, mStr] = opts.monthKey.split('-');
  const year = Number(yStr) || 2026;
  const month = Number(mStr) || 11;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstDowUtc = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
  const leadingBlanks = (firstDowUtc + 6) % 7; // Monday-first

  const byDay = new Map<number, DaySpend>();
  let maxDayCents = 0;
  for (const d of opts.days) {
    const dayNum = Number(d.day.slice(8, 10));
    if (Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= daysInMonth) {
      byDay.set(dayNum, d);
      if (d.cents > maxDayCents) maxDayCents = d.cents;
    }
  }

  const grid = document.createElement('div');
  grid.className = 'pc-cal';
  grid.setAttribute('aria-hidden', 'true');
  for (const wd of ['M', 'T', 'W', 'T', 'F', 'S', 'S']) {
    const h = document.createElement('span');
    h.className = 'pc-cal-wd';
    h.textContent = wd;
    grid.append(h);
  }
  for (let i = 0; i < leadingBlanks; i++) {
    const blank = document.createElement('span');
    blank.className = 'pc-cal-blank';
    grid.append(blank);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const entry = byDay.get(d);
    const cell = document.createElement('span');
    cell.className = 'pc-cal-cell';
    if (d === opts.todayDay) cell.dataset.today = 'true';
    if (d > opts.todayDay) cell.dataset.future = 'true';
    const num = document.createElement('span');
    num.className = 'pc-cal-day';
    num.textContent = String(d);
    cell.append(num);
    if (entry && entry.cents > 0 && maxDayCents > 0) {
      const bar = document.createElement('span');
      bar.className = 'pc-cal-bar';
      const h = Math.max(2, Math.round((entry.cents / maxDayCents) * 22));
      bar.style.height = `${h}px`;
      if (entry.cashCents > 0) bar.dataset.cash = 'true';
      cell.append(bar);
      cell.title = `${opts.formatDayLabel(entry.day)}: ${opts.formatAmount(entry.cents)}`;
    }
    grid.append(cell);
  }
  wrap.append(grid);

  const srList = document.createElement('ul');
  srList.className = 'visually-hidden';
  for (const d of opts.days) {
    if (d.cents <= 0) continue;
    const li = document.createElement('li');
    li.textContent = `${opts.formatDayLabel(d.day)}, ${opts.formatAmount(d.cents)}`;
    srList.append(li);
  }
  wrap.append(srList);
  return wrap;
}

// ------------------------------------------------------------------ 5.4 Mini bill calendar (reeded strip)

export interface BillStripMarker {
  readonly day: number;
  readonly state: 'SUGGESTED' | 'RESERVED' | 'PAID';
  readonly srText: string;
}

export interface StripPosition {
  readonly day: number;
  readonly x: number;
  readonly isToday: boolean;
  readonly isPayday: boolean;
}

export function stripPositions(daysInMonth: number, today: number, paydayDay: number | null): readonly StripPosition[] {
  const n = Math.max(28, Math.min(31, daysInMonth));
  const step = 312 / (n - 1);
  const out: StripPosition[] = [];
  for (let d = 1; d <= n; d++) {
    out.push({
      day: d,
      x: Number((4 + (d - 1) * step).toFixed(2)),
      isToday: d === today,
      isPayday: paydayDay !== null && d === paydayDay,
    });
  }
  return out;
}

export function billStrip(opts: {
  readonly daysInMonth: number;
  readonly today: number;
  readonly paydayDay: number | null;
  readonly markers: readonly BillStripMarker[];
}): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'pc-bill-strip';
  const positions = stripPositions(opts.daysInMonth, opts.today, opts.paydayDay);
  const xByDay = new Map(positions.map((p) => [p.day, p.x]));

  const svg = svgEl('svg', {
    viewBox: '0 0 320 46',
    class: 'pc-bill-strip-svg',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  for (const p of positions) {
    const height = p.isPayday ? 20 : p.isToday ? 18 : 14;
    const cls = p.isPayday ? 'pc-strip-reed pc-strip-payday' : p.isToday ? 'pc-strip-reed pc-strip-today' : 'pc-strip-reed';
    svg.append(svgEl('rect', { x: (p.x - 0.75).toFixed(2), y: 4, width: '1.5', height, rx: '0.75', class: cls }));
    if (p.isPayday) {
      svg.append(
        svgEl('path', {
          d: `M${(p.x - 3).toFixed(2)} 1 L${(p.x + 3).toFixed(2)} 1 L${p.x.toFixed(2)} 4 Z`,
          class: 'pc-strip-payday',
        }),
      );
    }
  }

  for (const m of opts.markers) {
    const x = xByDay.get(m.day);
    if (x === undefined) continue;
    if (m.state === 'PAID') {
      svg.append(
        svgEl('path', {
          d: 'M-3 0l2 2 4-4',
          fill: 'none',
          'stroke-width': 1.75,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          transform: `translate(${x.toFixed(2)} 27)`,
          class: 'pc-strip-paid',
        }),
      );
    } else if (m.state === 'SUGGESTED') {
      svg.append(
        svgEl('circle', {
          cx: x.toFixed(2),
          cy: 27,
          r: 3,
          'stroke-width': 1.5,
          class: 'pc-strip-suggested',
        }),
      );
    } else {
      svg.append(svgEl('circle', { cx: x.toFixed(2), cy: 27, r: 3, class: 'pc-strip-reserved' }));
    }
  }

  const labelDays = [1, 10, 20, opts.daysInMonth];
  for (const d of labelDays) {
    const x = xByDay.get(d);
    if (x === undefined) continue;
    const anchor = d === 1 ? 'start' : d === opts.daysInMonth ? 'end' : 'middle';
    const t = svgEl('text', { x: x.toFixed(2), y: 43, 'text-anchor': anchor, class: 'pc-axis' });
    t.textContent = String(d);
    svg.append(t);
  }

  wrap.append(svg);

  const ol = document.createElement('ol');
  ol.className = 'visually-hidden';
  for (const m of opts.markers) {
    const li = document.createElement('li');
    li.textContent = m.srText;
    ol.append(li);
  }
  wrap.append(ol);
  return wrap;
}
