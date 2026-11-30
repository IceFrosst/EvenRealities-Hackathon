/**
 * Static checks for the Two Cents page host (index.html), the Demo mode presentation in main.ts and
 * the first-run view. The live, rendered checks are in tests/browser/shell-ui.actions.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_THEMES, type PhoneTheme } from '../src/phone/styles.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('index.html');
const main = read('src/main.ts');
const view = read('src/onboarding/view.ts');
const brand = read('src/app/brand.ts');
const css = (html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
const template = html.match(/<template id="tc-lockup">([\s\S]*?)<\/template>/)?.[1] ?? '';

const kebab = (k: string): string => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const block = (start: string): string => {
  const i = css.indexOf(start);
  expect(i).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf('}', i));
};
const lightTokens = block(':root {');
const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const darkTokens = css.slice(darkStart, css.indexOf('}', darkStart));
const token = (scope: string, name: string): string => {
  const m = scope.match(new RegExp(`--tc-${name}: (#[0-9a-f]{6});`, 'i'));
  if (!m) throw new Error(`missing --tc-${name}`);
  return m[1]!.toLowerCase();
};

/** All rules as [selector, body], flattening one level of @media nesting. */
const rules = (): Array<[string, string]> => {
  const out: Array<[string, string]> = [];
  for (const m of css.replace(/@media[^{]*\{/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.push([m[1]!.trim(), m[2]!]);
  return out;
};

/** Splits a selector list on top-level commas only (not inside :is()/:where()). */
const topLevelParts = (selector: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of selector) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  parts.push(cur.trim());
  return parts;
};

/** Selector specificity [ids, classes/attributes/pseudo-classes, types]; :is()/:not() take their most specific argument. */
type Spec = [number, number, number];
const compareSpec = (a: Spec, b: Spec): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
const specificity = (selector: string): Spec => {
  const spec: Spec = [0, 0, 0];
  let s = selector;
  // Functional pseudo-classes, innermost first.
  for (let m = s.match(/:(is|not|where|has)\(([^()]*)\)/); m; m = s.match(/:(is|not|where|has)\(([^()]*)\)/)) {
    if (m[1] !== 'where') {
      const best = topLevelParts(m[2]!).map(specificity).sort(compareSpec).at(-1) ?? [0, 0, 0];
      spec[0] += best[0];
      spec[1] += best[1];
      spec[2] += best[2];
    }
    s = s.replace(m[0], ' ');
  }
  s = s.replace(/\[[^\]]*\]/g, () => ((spec[1] += 1), ' '));
  s = s.replace(/::?[a-z-]+/gi, (p) => ((p.startsWith('::') ? (spec[2] += 1) : (spec[1] += 1)), ' '));
  s = s.replace(/#[\w-]+/g, () => ((spec[0] += 1), ' '));
  s = s.replace(/\.[\w-]+/g, () => ((spec[1] += 1), ' '));
  for (const t of s.split(/[\s>+~]+/)) if (/^[a-z][\w-]*$/i.test(t)) spec[2] += 1;
  return spec;
};

const rgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};
const lum = (hex: string): number => {
  const f = (v: number): number => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = rgb(hex);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: string, b: string): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};
const greenish = (hex: string): boolean => {
  const [r, g, b] = rgb(hex);
  return g - Math.max(r, b) > 24;
};

describe('shell palette is the phone companion palette', () => {
  it('declares light tokens by default and graphite dark tokens via prefers-color-scheme', () => {
    expect(lightTokens).toMatch(/color-scheme: light;/);
    expect(darkTokens).toMatch(/color-scheme: dark;/);
    expect(html).toMatch(/<meta name="color-scheme" content="light dark" \/>/);
  });

  it.each(['light', 'dark'] as const)('%s tokens equal the phone tokens (src/phone/styles.ts)', (scheme) => {
    const scope = scheme === 'light' ? lightTokens : darkTokens;
    for (const [k, v] of Object.entries(PHONE_THEMES[scheme]) as Array<[keyof PhoneTheme, string]>) {
      expect(token(scope, kebab(k)), k).toBe(v.toLowerCase());
    }
  });

  it.each(['light', 'dark'] as const)('%s token pairs meet WCAG contrast', (scheme) => {
    const scope = scheme === 'light' ? lightTokens : darkTokens;
    const t = (n: string): string => token(scope, n);
    const pairs: Array<[string, string, string, number]> = [
      ['ink/page', t('ink'), t('page'), 7],
      ['ink/surface', t('ink'), t('surface'), 7],
      ['muted/page', t('muted'), t('page'), 4.5],
      ['muted/surface', t('muted'), t('surface'), 4.5],
      ['muted/raised', t('muted'), t('raised'), 4.5],
      ['primary button', t('on-primary'), t('primary'), 4.5],
      ['primary hover', t('on-primary'), t('primary-hover'), 4.5],
      ['link/page', t('accent'), t('page'), 4.5],
      ['focus ring/page', t('accent'), t('page'), 3],
      ['focus ring/surface', t('accent'), t('surface'), 3],
      ['control border/surface', t('control-border'), t('surface'), 3],
      ['control border/raised', t('control-border'), t('raised'), 3],
      ['demo label (amber)', t('pending'), t('pending-bg'), 4.5],
      ['NO verdict/raised', t('fail'), t('raised'), 4.5],
      ['YES verdict/raised', t('ok'), t('raised'), 4.5],
      ['CLARIFY verdict/raised', t('pending'), t('raised'), 4.5],
      ['onboarding error/surface', t('fail'), t('surface'), 4.5],
      ['onboarding error/raised', t('fail'), t('raised'), 4.5],
    ];
    for (const [name, a, b, min] of pairs) expect(ratio(a, b), `${scheme} ${name}`).toBeGreaterThanOrEqual(min);
  });

  it('shell tokens and every non-lens colour literal are neutral, not green', () => {
    for (const scope of [lightTokens, darkTokens]) {
      for (const [, hex] of scope.matchAll(/--tc-(?!ok\b)[a-z-]+: (#[0-9a-f]{6});/gi)) expect(greenish(hex!), hex).toBe(false);
    }
    for (const [selector, body] of rules()) {
      if (/\.g2-/.test(selector)) continue;
      for (const [hex] of body.matchAll(/#[0-9a-f]{6}\b/gi)) {
        if (/--tc-ok:/.test(body) && body.includes(`--tc-ok: ${hex}`)) continue; // meaning colour (YES), muted
        expect(greenish(hex!), `${selector} ${hex}`).toBe(false);
      }
    }
  });
});

describe('G2 lens preview stays monochrome green on near-black', () => {
  const lens = rules().find(([s]) => s === '.g2-lens')?.[1] ?? '';

  it('keeps #7dff9b text on a near-black display', () => {
    expect(lens).toMatch(/color: #7dff9b;/);
    const bg = lens.match(/background: (#[0-9a-f]{6});/i)?.[1] ?? '';
    expect(lum(bg)).toBeLessThan(0.005);
    expect(ratio('#7dff9b', bg)).toBeGreaterThanOrEqual(7);
    expect(lens).toMatch(/aspect-ratio: 2 \/ 1;/); // 576x288
  });

  it('lens greens are used only by .g2-* rules and stay readable', () => {
    const bg = lens.match(/background: (#[0-9a-f]{6});/i)?.[1] ?? '';
    for (const [selector, body] of rules()) {
      for (const green of ['#7dff9b', '#7fc38d', '#59c973']) {
        if (body.toLowerCase().includes(green)) {
          expect(selector, green).toMatch(/^\.g2-/);
          expect(ratio(green, bg)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('the bezel is brand graphite and its caption is readable on it', () => {
    const t = (n: string): string => token(lightTokens, n);
    expect(t('bezel-top')).toBe('#2b2d32');
    expect(t('bezel-bottom')).toBe('#111214');
    const caption = rules().find(([s]) => s === '.lens-caption')?.[1] ?? '';
    const c = caption.match(/color: (#[0-9a-f]{6});/i)?.[1] ?? '';
    expect(ratio(c, t('bezel-top'))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('no external fonts or assets; brand lockup is inline', () => {
  it('loads nothing from another origin and declares no web fonts', () => {
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<link\b/);
    expect(css).not.toMatch(/@import|@font-face|url\(/);
  });

  it('inlines the owner lockup: graphite icon, silver coins, wordmark in the text colour', () => {
    expect(template).toMatch(/<svg class="lockup" viewBox="0 0 292 150"[^>]*aria-hidden="true"/);
    expect(template).toContain('id="tcTile"');
    expect(template).toContain('stop-color="#2B2D32"'); // graphite tile
    expect(template).toContain('id="tcFace"'); // silver coin face
    expect(template).toContain('fill="currentColor"'); // lowercase wordmark follows the theme
    expect(template).not.toMatch(/<metadata|c2pa|<script|<image|<foreignObject|href=/i);
  });

  it('the lockup is cloned (with unique ids) for Welcome and the compact headers, never fetched', () => {
    expect(brand).toMatch(/document\.getElementById\('tc-lockup'\)/);
    expect(brand).toMatch(/cloneNode\(true\)/);
    expect(brand).toContain('node.id = `${node.id}${suffix}`');
    expect(view).toContain("cloneLockup('full', 'ob-lockup')");
    expect(view).toContain("el('span', 'visually-hidden', 'Two Cents')");
    expect(main).toContain("cloneLockup('icon', 'demo-icon')");
  });
});

describe('two surfaces: the phone app, and Demo mode around it', () => {
  it('app mode renders only the phone app; Demo mode renders bar, walkthrough, then panel and phone frame', () => {
    expect(main).toContain('root.replaceChildren(phonePanel);');
    expect(main).toContain('root.replaceChildren(demoBar, walk, stage);');
    expect(main).toContain('stage.append(glasses, phoneColumn);');
    expect(main).toContain('glasses.append(glassesHead, lensFrame, checkout, advanced, toPhone);');
    expect(main).toContain('lensFrame.append(lens, ');
    expect(main).toContain('frameScreen.append(phonePanel);');
    expect(main).toContain('resolveAppMode({ search: window.location.search, hash: window.location.hash, browserHarness })');
    expect(main).toContain("window.addEventListener('hashchange', () => applyMode(currentMode()));");
  });

  it('build words (KEYLESS, MOCK, route, BFF, PTT) stay inside Demo mode > Advanced', () => {
    expect(main).toContain("const advanced = el('details', { className: 'advanced', testId: 'dev-tools' });");
    expect(main).toContain("advanced.append(el('summary', { text: 'Advanced' }), advBody);");
    expect(main).toMatch(/advBody\.append\([^;]*routeRow[^;]*disclosureEl[^;]*speechBox[^;]*controls[^;]*stateEl[^;]*metaEl,?\s*\)/);
    expect(main).toContain("text: MOCK_ROUTES ? 'MOCK ROUTES' : 'KEYLESS ONLY'");
    expect(main).not.toMatch(/advanced\.open|setAttribute\('open'/);
    // No disclaimer pill, no parenthetical button labels, no verdicts on the situation chips.
    expect(main).not.toMatch(/SYNTHETIC · SESSION ONLY · /);
    expect(main).not.toMatch(/\(read-only\)|\(Harness\)|\(tap again is safe\)|\(on-device\)/);
    expect(main).toContain("text: 'Hold to talk', testId: 'ptt-button'");
    expect(main).toContain('fixtureChipLabel(locale, phrase.id, phrase.label)');
  });

  it('keeps the honest lens and demo disclosures', () => {
    expect(main).toContain('bannerEl.hidden = true;');
    expect(main).toContain("text: 'Even Realities G2s'");
    expect(main).toContain("testId: 'shell-status', text: 'Simulator uses sample data for this session. Phone source details identify any connected accounts.'");
    expect(main).not.toContain('sim-label');
    expect(main).toContain("className: 'say-label', text: 'Say', attrs: { for: 'say-input' }");
    expect(main).toMatch(/Simulated Even G2 lens, 576 × 288/);
    expect(main).not.toContain('demo-label');
    expect(main).not.toContain("text: 'Demo mode' }");
  });

  it('verdict card: headline, one reason, next step and actions; the rest behind "Why?"', () => {
    expect(main).toContain('result.append(verdictEl, reasonEl, guidance, actions, why);');
    expect(main).toContain('whyBody.append(detailEl, interpretSourceEl, explanationEl, inputSourceEl, heardEl, detailLanguageEl, noticeEl);');
    expect(main).toContain("why.append(el('summary', { text: 'Why?' }), whyBody);");
    expect(main).toContain("reasonEl.textContent = r ? (v.explanation?.source === 'provider' ? v.explanation.text : r.facts ? friendlyAnswer(r.facts) : firstSentence(r.detailText))");
  });

  it('keeps the checkout, lens and harness interaction hooks and adds the Demo mode hooks', () => {
    const hooks = [
      'checkout-panel', 'fixtures', 'checkout-form', 'transcript-input', 'check-button', 'speech-box',
      'speech-consent', 'speech-disclosure', 'speech-status', 'result', 'verdict', 'input-source', 'detail',
      'detail-language', 'explain-route', 'explain-mode', 'explain-disclosure', 'explanation', 'explanation-text',
      'explanation-source', 'save-button', 'recheck-button', 'synthetic-controls', 'change-add-bank', 'change-stale',
      'change-reset', 'synthetic-state', 'saved', 'notice', 'decision-guidance', 'lens', 'banner', 'lens-headline',
      'lens-reason', 'lens-hint', 'meta', 'phone-panel', 'shell-status', 'glasses-stage', 'lens-bezel', 'companion-frame',
      'dev-tools', 'demo-bar', 'demo-exit', 'walkthrough', 'why', 'verdict-reason', 'open-saved', 'ptt-button', 'phone-frame',
      'demo-to-phone',
    ];
    for (const h of hooks) expect(main, h).toMatch(new RegExp(`'${h}'`));
    expect(main).toContain('testId: `fixture-${phrase.id}`');
    expect(main).toContain('btn.dataset.testid = `locale-${locale}`;');
    expect(main).toContain('testId: `walkthrough-${i + 1}`');
  });

  it('first-run view keeps its hooks; progress dots are decorative only', () => {
    for (const h of [
      'onboarding-done', 'onboarding-summary', 'onboarding-draft', 'onboarding-edit', 'onboarding-heading', 'onboarding-skip',
      'onboarding-form', 'etherfi-guide', 'etherfi-status', 'robinhood-guide', 'robinhood-to-wallet',
      'robinhood-status', 'wallet-draft', 'wallet-handoff', 'wallet-address', 'address-error',
      'wallet-notice', 'onboarding-next', 'onboarding-back', 'source-demo', 'source-wallet', 'source-exchange',
      'source-robinhood', 'onboarding-start', 'etherfi-reconnect',
      // The stepped first run: progress, Home currency step, ether.fi Connect step, Settings "More sources soon".
      'onboarding-progress', 'ob-payday', 'onboarding-goal-skip', 'onboarding-limits-skip', 'ob-limits-toggle', 'ob-goal-add', 'currency-lede', 'currency-from-source', 'etherfi-reads', 'money-source-more',
    ]) {
      expect(view, h).toContain(`'${h}'`);
    }
    expect(view).toContain("dots.setAttribute('aria-hidden', 'true');");
    // The plan and its price moved out of the first run (Settings > Explanations).
    expect(view).not.toMatch(/plan-managed|\$2|\$20/);
  });
});

describe('targets, focus and motion', () => {
  const body = (selector: string): string => rules().find(([s]) => s === selector)?.[1] ?? '';

  it('Demo mode controls are at least 44px and inputs 48px', () => {
    expect(body(':is(.demo-panel, .demo-bar) button')).toMatch(/min-height: 44px; min-width: 44px;/);
    expect(body(".demo-panel :is(input[type='text'], select)")).toMatch(/min-height: 48px;/);
    expect(body('.why > summary, .advanced > summary')).toMatch(/min-height: 44px;/);
    expect(body('.speech-consent')).toMatch(/min-height: 44px;/);
  });

  it('no dashed outlines for disabled or empty states', () => {
    expect(css).not.toMatch(/dashed/);
  });

  it.each(['light', 'dark'] as const)(
    '%s: primary buttons keep primary-hover / on-primary (>= 4.5:1) on :active without :hover (keyboard, touch)',
    (scheme) => {
      const scope = scheme === 'light' ? lightTokens : darkTokens;
      const resolve = (v: string): string => {
        const m = v.match(/^var\(--tc-([a-z-]+)\)$/);
        return m ? token(scope, m[1]!) : v;
      };
      const all = rules().flatMap(([sel, decls]) => topLevelParts(sel).map((part, i) => ({ part, decls, order: 0, i })));
      all.forEach((r, n) => (r.order = n));
      const prop = (decls: string, name: string): string | undefined =>
        decls.match(new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+);`))?.[1]?.trim();
      // The cascade for one property, for a button that is :active but not :hover / :disabled / pressed.
      const winner = (matches: (part: string) => boolean, name: string): string => {
        const hits = all
          .filter((r) => prop(r.decls, name) !== undefined && matches(r.part))
          .sort((a, b) => compareSpec(specificity(a.part), specificity(b.part)) || a.order - b.order);
        expect(hits.length, name).toBeGreaterThan(0);
        return resolve(prop(hits.at(-1)!.decls, name)!);
      };
      const generic = (part: string): boolean =>
        part === ':is(.demo-panel, .demo-bar) button' || part === ':is(.demo-panel, .demo-bar) button:active';
      const primaries: Record<string, (part: string) => boolean> = {
        'check-button': (p) => /^\.checkout button\[data-testid='check-button'\](:is\(:hover, :active\))?$/.test(p),
        'save-button on NO': (p) =>
          /^\.checkout\[data-decision='NO'\] button\[data-testid='save-button'\]:not\(:disabled\)(:is\(:hover, :active\))?$/.test(p),
      };
      const hover = token(scope, 'primary-hover');
      const onPrimary = token(scope, 'on-primary');
      expect(winner(generic, 'background'), 'generic :active really is a different track colour').toBe(token(scope, 'track'));
      for (const [name, own] of Object.entries(primaries)) {
        const matches = (p: string): boolean => generic(p) || own(p);
        const bg = winner(matches, 'background');
        const fg = winner(matches, 'color');
        expect(bg, `${name} :active background`).toBe(hover);
        expect(fg, `${name} :active text`).toBe(onPrimary);
        expect(ratio(fg, bg), `${name} :active contrast`).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it('has a visible ink-blue keyboard focus ring', () => {
    expect(body(':focus-visible')).toMatch(/outline: 3px solid var\(--tc-accent\);/);
  });

  it('respects reduced motion', () => {
    expect(html).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ transition-duration: 0\.01ms !important; animation: none !important;/);
  });

  it('does not style the phone app from the host (no bare element selectors, no .pc- rules)', () => {
    for (const [selector] of rules()) {
      for (const part of topLevelParts(selector)) {
        expect(part, selector).not.toMatch(/^(button|input|select|h[1-6]|p|li|a|summary|details)\b/);
        expect(part).not.toMatch(/\.pc-/);
      }
    }
  });
});

it('keeps the mobile demo header in document flow, out of the phone scroll viewport', () => {
  expect(html).toMatch(/@media \(max-width: 640px\)[\s\S]*?\.demo-bar \{\s*position: static;/);
});
