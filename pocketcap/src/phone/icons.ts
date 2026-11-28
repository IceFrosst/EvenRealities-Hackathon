/**
 * Inline SVG icons, category badges and tone mapping for Two Cents.
 * Pure DOM (createElementNS only, never HTML strings, zero hex literals).
 */
import type { PhoneTab } from './copy.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Outlined tab icons (inactive tabs). */
export const ICONS: Readonly<Record<PhoneTab, readonly string[]>> = {
  home: ['M4 10.5 12 4l8 6.5', 'M6 9v10h4.5v-5h3v5H18V9'],
  spending: ['M5 20V11', 'M10 20V5', 'M15 20v-7', 'M20 20V8'],
  chat: ['M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4.5 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z'],
  settings: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M16 5v4', 'M10 15v4'],
};

/** Filled tab icons (the active tab). */
export const FILLED_ICONS: Readonly<Record<PhoneTab, readonly string[]>> = {
  home: ['M3.6 10.3 12 3.6l8.4 6.7V20h-6.1v-5.4h-4.6V20H3.6z'],
  spending: ['M3.6 10.4h2.8v10H3.6z', 'M8.6 4.2h2.8v16.2H8.6z', 'M13.6 12h2.8v8.4h-2.8z', 'M18.6 7.2h2.8v13.2h-2.8z'],
  chat: ['M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10a1.5 1.5 0 0 1-1.5 1.5H11l-4.5 3.6V17h-1A1.5 1.5 0 0 1 4 15.5z'],
  settings: ['M3.5 6h11v2.2h-11z', 'M17.5 6h3v2.2h-3z', 'M14.4 4h3.2v6.2h-3.2z', 'M3.5 15.8h3.6V18H3.5z', 'M11 15.8h9.5V18H11z', 'M7.9 13.8h3.2V20H7.9z'],
};

/** Tab icon in the text colour (decorative; the label names the tab): outlined, or filled when active. */
export function tabIcon(name: PhoneTab, filled = false): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', `pc-tab-icon ${filled ? 'pc-icon-filled' : 'pc-icon-outline'}`);
  for (const d of (filled ? FILLED_ICONS : ICONS)[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export const CATEGORY_TONE_IDS = [
  'groceries',
  'dining',
  'transport',
  'electronics',
  'entertainment',
  'health',
  'shopping',
  'discretionary',
  'home',
  'subscriptions',
  'travel',
] as const;

export type CategoryToneId = (typeof CATEGORY_TONE_IDS)[number] | 'other';

export const CATEGORY_GLYPH: Readonly<Record<CategoryToneId, string>> = {
  groceries: 'M4 9h16l-1.6 9.2a2 2 0 0 1-2 1.8H7.6a2 2 0 0 1-2-1.8L4 9Z M8.5 9 11 4.5 M15.5 9 13 4.5 M9.5 13v3 M14.5 13v3',
  dining: 'M7 3v7a2 2 0 0 0 2 2v9 M11 3v7a2 2 0 0 1-2 2 M9 3v6 M17 21V3c-2 1.5-3 4-3 7v3h3',
  transport: 'M7 4h10a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V6a2 2 0 0 1 2-2Z M5 11h14 M8.5 15h.01 M15.5 15h.01 M8 18l-2 3 M16 18l2 3',
  electronics: 'M4 15v-3a8 8 0 0 1 16 0v3 M4 15a2 2 0 0 1 2-2h1v7H6a2 2 0 0 1-2-2v-3Z M20 15a2 2 0 0 0-2-2h-1v7h1a2 2 0 0 0 2-2v-3Z',
  entertainment: 'M4 7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v3a2 2 0 0 0 0 4v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-3a2 2 0 0 0 0-4V7Z M14 6v12',
  health: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z M8 12h2l1.2-2 1.6 4 1.2-2h2',
  shopping: 'M3.5 12.2V5A1.5 1.5 0 0 1 5 3.5h7.2l8.3 8.3a1.5 1.5 0 0 1 0 2.1l-6.9 6.9a1.5 1.5 0 0 1-2.1 0Z M8.5 8.5h.01',
  discretionary:
    'M4 9.5C4 8.1 6.2 7 9 7s5 1.1 5 2.5S11.8 12 9 12 4 10.9 4 9.5Z M4 9.5v3C4 13.9 6.2 15 9 15 M10 14.5c0-1.4 2.2-2.5 5-2.5s5 1.1 5 2.5S17.8 17 15 17s-5-1.1-5-2.5Z M10 14.5v3c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-3',
  home: 'M4 11 12 4l8 7v9H4Z M10 20v-5h4v5',
  subscriptions: 'M19 8a7.5 7.5 0 0 0-13.4 1.5 M5 16a7.5 7.5 0 0 0 13.4-1.5 M19 4v4h-4 M5 20v-4h4',
  travel: 'M5 8h14v11H5Z M9 8V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V8 M9 12v3 M15 12v3',
  other: 'M7 7h.01 M12 7h.01 M17 7h.01 M7 12h.01 M12 12h.01 M17 12h.01 M7 17h.01 M12 17h.01 M17 17h.01',
};

const UI_GLYPHS = {
  cash: 'M3 7h18v10H3Z M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M6 10v4 M18 10v4',
  bill: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z M4 9h16 M8 3v4 M16 3v4',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  'eye-off':
    'M3 3l18 18 M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4 M6.5 6.9C4 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.2-1 M9.9 9.9a3 3 0 0 0 4.2 4.2',
  plus: 'M12 5v14 M5 12h14',
  close: 'M6 6l12 12 M18 6 6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  'chevron-right': 'm9 5 7 7-7 7',
  source: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 7v10 M9 10h6',
  limits: 'M4 6h16 M4 12h10 M4 18h6 M18 10v8 M15 15l3 3 3-3',
  voice: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z M6 11a6 6 0 0 0 12 0 M12 17v4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  key: 'M14.5 9.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Z M13.2 12.7 20 19.5 M17 16.5l2-2 M15.5 15l1.5-1.5',
  explain: 'M4 6h16 M4 12h12 M4 18h8',
  preview: 'M4 6h16v12H4Z M8 10h4 M8 14h8',
  bookmark: 'M7 4h10v16l-5-3.6L7 20z',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 11v5 M12 8h.01',
} as const;

export type IconName = CategoryToneId | keyof typeof UI_GLYPHS;

const ALL_PATHS: Readonly<Record<IconName, string>> = {
  ...CATEGORY_GLYPH,
  ...UI_GLYPHS,
};

const DEFAULT_STROKES: Readonly<Partial<Record<IconName, number>>> = {
  other: 2.4,
  plus: 2.25,
  close: 2.25,
  check: 2.25,
};

/** Stable category tone for any built-in or user-created category id. */
export function toneFor(categoryId: string): CategoryToneId {
  if (categoryId === 'other') return 'other';
  if (categoryId === 'housing') return 'home';
  if ((CATEGORY_TONE_IDS as readonly string[]).includes(categoryId)) {
    return categoryId as CategoryToneId;
  }
  let sum = 0;
  for (let i = 0; i < categoryId.length; i++) sum += categoryId.charCodeAt(i);
  return CATEGORY_TONE_IDS[sum % 8]!;
}

/** Category glyph matching known ids (housing maps to home; custom ids use their hashed or other glyph). */
export function glyphForCategory(categoryId: string): CategoryToneId {
  if (categoryId === 'other') return 'other';
  if (categoryId === 'housing') return 'home';
  if ((CATEGORY_TONE_IDS as readonly string[]).includes(categoryId)) {
    return categoryId as CategoryToneId;
  }
  return 'other';
}

export function icon(
  name: IconName,
  opts: { readonly size?: number; readonly stroke?: number; readonly className?: string } = {},
): SVGSVGElement {
  const size = opts.size ?? 24;
  const stroke = opts.stroke ?? DEFAULT_STROKES[name] ?? 1.75;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(stroke));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', opts.className ? `pc-svg-icon ${opts.className}` : 'pc-svg-icon');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ALL_PATHS[name]);
  svg.append(path);
  return svg;
}

export function categoryBadge(categoryId: string, size: 40 | 36 | 32 | 28 = 40): HTMLSpanElement {
  const tone = toneFor(categoryId);
  const glyph = glyphForCategory(categoryId);
  const wrap = document.createElement('span');
  wrap.className = `pc-badge-cat pc-badge-${size} pc-cat-${tone}`;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.append(icon(glyph, { size: Math.round(size * 0.55) }));
  return wrap;
}

export function neutralBadge(name: IconName, size: 36 | 32 | 28 = 32): HTMLSpanElement {
  const wrap = document.createElement('span');
  wrap.className = `pc-badge-neutral pc-badge-${size}`;
  wrap.setAttribute('aria-hidden', 'true');
  wrap.append(icon(name, { size: Math.round(size * 0.55) }));
  return wrap;
}
