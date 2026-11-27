import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { burnUpPoints, milledRingReeds, ringSegments, stripPositions } from '../src/phone/charts.ts';
import { CATEGORY_TONE_IDS, glyphForCategory, toneFor } from '../src/phone/icons.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

describe('Redesign chart geometry helpers', () => {
  it('ringSegments returns empty for zero/negative values and splits positive totals cleanly', () => {
    expect(ringSegments([])).toEqual([]);
    expect(ringSegments([{ id: 'groceries', value: 0 }])).toEqual([]);

    const single = ringSegments([{ id: 'groceries', value: 1000 }], { circumference: 300 });
    expect(single).toHaveLength(1);
    expect(single[0]!.length).toBeCloseTo(300, 4);
    expect(single[0]!.share).toBe(1);
    expect(single[0]!.tone).toBe('groceries');

    const multi = ringSegments(
      [
        { id: 'groceries', value: 300 },
        { id: 'dining', value: 200 },
        { id: 'custom_coffee', value: 100 },
      ],
      { circumference: 300, gap: 3, minLen: 4 },
    );
    expect(multi).toHaveLength(3);
    expect(multi.reduce((s, seg) => s + seg.share, 0)).toBeCloseTo(1, 6);
    expect(multi.reduce((s, seg) => s + seg.length, 0)).toBeLessThanOrEqual(300 - 9 + 0.01);
    expect(multi[0]!.start).toBe(0);
    expect(multi[1]!.start).toBeGreaterThan(multi[0]!.length);
    expect(CATEGORY_TONE_IDS).toContain(multi[2]!.tone);
  });

  it('milledRingReeds marks past, today, lit, payday, and future days in order', () => {
    const reeds = milledRingReeds({ daysInMonth: 30, today: 12, paydayDay: 25 });
    expect(reeds).toHaveLength(30);
    expect(reeds[0]!.kind).toBe('past');
    expect(reeds[11]!.kind).toBe('today');
    expect(reeds[11]!.height).toBe(12);
    expect(reeds[12]!.kind).toBe('lit');
    expect(reeds[24]!.kind).toBe('payday');
    expect(reeds[24]!.height).toBe(14);
    expect(reeds[25]!.kind).toBe('future');
    expect(reeds[0]!.angleDeg).toBe(-90);
  });

  it('burnUpPoints uses an honest chord when unitemised and stepped points when reconciled', () => {
    const pace = {
      spentCents: 12000,
      limitCents: 30000,
      evenPaceCents: 15000,
      projectedCents: 24000,
      today: 15,
      daysInMonth: 30,
      overLimit: false,
      overPace: false,
    };
    const chord = burnUpPoints(pace, [], false);
    expect(chord.isStepped).toBe(false);
    expect(chord.actualPoints).toHaveLength(2);
    expect(chord.actualPoints[1]!.x).toBe(chord.todayX);
    expect(chord.actualPoints[1]!.y).toBe(chord.todayY);

    const stepped = burnUpPoints(
      pace,
      [
        { day: '2026-04-03', cents: 4000, cashCents: 0 },
        { day: '2026-04-10', cents: 8000, cashCents: 2000 },
      ],
      true,
    );
    expect(stepped.isStepped).toBe(true);
    expect(stepped.actualPoints.length).toBeGreaterThan(2);
    expect(stepped.actualPoints[stepped.actualPoints.length - 1]!.y).toBe(stepped.todayY);
  });

  it('stripPositions spans [4, 316] and flags today and payday', () => {
    const pos = stripPositions(31, 10, 28);
    expect(pos).toHaveLength(31);
    expect(pos[0]!.x).toBe(4);
    expect(pos[30]!.x).toBe(316);
    expect(pos[9]!.isToday).toBe(true);
    expect(pos[27]!.isPayday).toBe(true);
  });

  it('icons.ts assigns deterministic tones and valid glyphs for custom categories', () => {
    const t1 = toneFor('my_custom_hobby');
    const t2 = toneFor('my_custom_hobby');
    expect(t1).toBe(t2);
    expect(CATEGORY_TONE_IDS).toContain(t1);
    expect(glyphForCategory('home')).toBe('home');
    expect(glyphForCategory('subscriptions')).toBe('subscriptions');
    expect(glyphForCategory('travel')).toBe('travel');
    expect(glyphForCategory('unknown_cat')).toBe('other');
  });

  it('charts.ts and icons.ts contain zero hard-coded hex colours or CSS dashed borders', () => {
    for (const rel of ['src/phone/charts.ts', 'src/phone/icons.ts']) {
      const src = read(rel);
      expect(src.match(/#[0-9a-f]{3,8}\b/gi) ?? [], rel).toEqual([]);
      expect(src, rel).not.toMatch(/border[^;\n]*dashed/i);
    }
  });
});
