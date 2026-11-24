import {
  utf8ByteLength,
  validateEvenHubPageContainer,
} from '@evenrealities/even_hub_sdk';
import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from '../src/contracts/index.ts';
import {
  LRI,
  M1_SEVEN_SCRIPT_SPIKE_FIXTURES,
  PDI,
  formatLocalizedEurAmount,
  formatRtlSafeText,
  getM1SpikeFixture,
  sanitizeUntrustedText,
} from '../src/i18n/index.ts';
import {
  MAX_LINE_DISPLAY_UNITS,
  MAX_TEXT_CONTAINER_BYTES,
  assertContainersWithin576x288,
  buildG2CardViewModel,
  buildG2StartupPageContainer,
  clipLineToDisplayUnits,
  measureDisplayUnits,
} from '../src/shell/index.ts';

describe('M1 7-Script 576x288 Layout, Bidi Isolation & Sanitization', () => {
  it('renders and validates all 7 contest scripts within 576x288 and 999 UTF-8 bytes', () => {
    expect(M1_SEVEN_SCRIPT_SPIKE_FIXTURES).toHaveLength(7);

    for (const locale of SUPPORTED_LOCALES) {
      const fixture = getM1SpikeFixture(locale);
      const card = buildG2CardViewModel({
        locale: fixture.locale,
        dataMode: fixture.dataMode,
        verdict: fixture.verdict,
        amountCents: fixture.amountCents,
        categoryLabel: fixture.categoryLabel,
        reasonLine: fixture.reasonLine,
        actionHint: fixture.verdict === 'NO' ? 'Tap: Save for later' : 'Hold to speak',
      });

      expect(card.bannerLine).toContain('SYNTHETIC');
      expect(measureDisplayUnits(card.bannerLine)).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
      expect(measureDisplayUnits(card.headlineLine)).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
      expect(measureDisplayUnits(card.reasonLine)).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
      expect(utf8ByteLength(card.bodyText)).toBeLessThanOrEqual(MAX_TEXT_CONTAINER_BYTES);

      const page = buildG2StartupPageContainer(card);
      expect(validateEvenHubPageContainer(page)).toEqual({ valid: true });
      assertContainersWithin576x288(page.textObject ?? []);
    }
  });

  it('wraps Arabic EUR amounts in Unicode LRI/PDI isolates', () => {
    const arAmount = formatLocalizedEurAmount(4250, 'ar');
    expect(arAmount).toBe(`${LRI}€42.50${PDI}`);

    const enAmount = formatLocalizedEurAmount(4250, 'en');
    expect(enAmount).toBe('€42.50');

    const arFixture = getM1SpikeFixture('ar');
    const card = buildG2CardViewModel({
      locale: 'ar',
      dataMode: arFixture.dataMode,
      verdict: arFixture.verdict,
      amountCents: arFixture.amountCents,
      categoryLabel: arFixture.categoryLabel,
      reasonLine: arFixture.reasonLine,
    });
    expect(card.direction).toBe('rtl');
    expect(card.headlineLine).toContain(`${LRI}€42.50${PDI}`);
    expect(card.reasonLine).toContain(`${LRI}€12.50${PDI}`);
  });

  it('strips control and bidi-override characters from untrusted text before applying safe isolates', () => {
    const malicious = 'Bad\u0000\u001b[31m \u202Espoof\u202C \u2066override\u2069 \u200E\u200F\u061C €42.50';
    const sanitized = sanitizeUntrustedText(malicious);

    expect(sanitized).not.toMatch(/[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/);
    expect(sanitized).toContain('€42.50');

    const rtlFormatted = formatRtlSafeText(malicious, 'ar');
    // Only balanced LRI/PDI around €42.50 should be present, zero RLO/LRO/PDF
    expect(rtlFormatted).not.toMatch(/[\u202A-\u202E\u200E\u200F\u061C]/);
    expect(rtlFormatted).toContain(`${LRI}€42.50${PDI}`);
  });

  it('clips oversized lines within display-unit bounds without breaking surrogate pairs or LRI/PDI balance', () => {
    const longCjk = '这是一个非常长的中文预算提醒句子用来测试五十像素宽度换行与截断边界';
    const clippedCjk = clipLineToDisplayUnits(longCjk, MAX_LINE_DISPLAY_UNITS);
    expect(measureDisplayUnits(clippedCjk)).toBeLessThanOrEqual(MAX_LINE_DISPLAY_UNITS);
    expect(clippedCjk.endsWith('…')).toBe(true);

    const longRtl = `هدف الحاسوب ينقص ${LRI}€42.50${PDI} قبل موعد استلام الراتب الشهري`;
    const clippedRtl = clipLineToDisplayUnits(longRtl, 24);
    const lriCount = (clippedRtl.match(/\u2066/g) ?? []).length;
    const pdiCount = (clippedRtl.match(/\u2069/g) ?? []).length;
    expect(lriCount).toBe(pdiCount);
  });
});
