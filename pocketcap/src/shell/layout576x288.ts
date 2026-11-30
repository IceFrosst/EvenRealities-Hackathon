import {
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  formatEvenHubPageContainerValidationError,
  utf8ByteLength,
  validateEvenHubPageContainer,
} from '@evenrealities/even_hub_sdk';
import type { DataMode, SupportedCurrency, SupportedLocale, VerdictDecision } from '../contracts/index.ts';
import {
  LOCALE_METADATA,
  formatLocalizedAmount,
  formatRtlSafeText,
  getDataModeBanner,
  sanitizeUntrustedText,
} from '../i18n/index.ts';
import {
  BANNER_CONTAINER_ID,
  BANNER_CONTAINER_NAME,
  BODY_CONTAINER_ID,
  BODY_CONTAINER_NAME,
  G2_DISPLAY_HEIGHT,
  G2_DISPLAY_WIDTH,
  MAX_AI_EXPLANATION_LINES,
  MAX_LINE_DISPLAY_UNITS,
  MAX_TEXT_CONTAINER_BYTES,
} from './constants.ts';

export interface G2CardInput {
  readonly locale: SupportedLocale;
  readonly dataMode: DataMode;
  readonly verdict?: VerdictDecision;
  readonly amountCents?: number;
  /** Currency of `amountCents` (default EUR). */
  readonly currency?: SupportedCurrency;
  readonly categoryLabel?: string;
  readonly reasonLine: string;
  readonly actionHint?: string;
  /**
   * An answer decided by the AI: `verdict`/`amountCents`/`currency` carry the model's decision and amount. The headline is
   * the model's lens line when it starts with the verdict and fits one line, else a composed "NO · $150 ≈ €138"; the
   * explanation is wrapped over the free lines (ellipsis when it does not fit). `reasonLine` is ignored.
   */
  readonly ai?: { readonly lensLine: string; readonly explanation: string; readonly quotedPrice: string | null };
}

export interface G2CardViewModel {
  readonly locale: SupportedLocale;
  readonly direction: 'ltr' | 'rtl';
  readonly bannerLine: string;
  readonly headlineLine: string;
  readonly reasonLine: string;
  readonly actionHintLine: string;
  readonly bodyText: string;
  readonly totalUtf8Bytes: number;
}

function isCombiningOrZeroWidth(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) || // Combining Diacritical Marks
    (cp >= 0x064b && cp <= 0x065f) || // Arabic harakat
    cp === 0x0670 ||
    (cp >= 0x0900 && cp <= 0x0903) || // Devanagari signs
    (cp >= 0x093a && cp <= 0x094f) || // Devanagari matras
    (cp >= 0x0951 && cp <= 0x0957) ||
    (cp >= 0x0962 && cp <= 0x0963) ||
    (cp >= 0x0981 && cp <= 0x0983) || // Bengali signs
    (cp >= 0x09bc && cp <= 0x09cd) || // Bengali matras/virama
    (cp >= 0x09e2 && cp <= 0x09e3) ||
    cp === 0x200c ||
    cp === 0x200d ||
    cp === 0x2066 ||
    cp === 0x2069
  );
}

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0x20000 && cp <= 0x2fffd)
  );
}

export function measureDisplayUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined || isCombiningOrZeroWidth(cp)) {
      continue;
    }
    units += isWideCodePoint(cp) ? 2 : 1;
  }
  return units;
}

/**
 * Clips a line to fit within maxUnits while preserving balanced LRI/PDI isolates
 * and avoiding splitting surrogate pairs or combining marks.
 */
export function clipLineToDisplayUnits(
  rawLine: string,
  maxUnits: number = MAX_LINE_DISPLAY_UNITS,
): string {
  const chars = Array.from(rawLine);
  if (measureDisplayUnits(rawLine) <= maxUnits) {
    return rawLine;
  }

  let units = 0;
  let cutIndex = 0;
  const reserve = maxUnits >= 2 ? 1 : 0; // reserve 1 unit for ellipsis

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]!;
    const cp = ch.codePointAt(0)!;
    const width = isCombiningOrZeroWidth(cp) ? 0 : isWideCodePoint(cp) ? 2 : 1;
    if (units + width > maxUnits - reserve) {
      break;
    }
    units += width;
    cutIndex = i + 1;
  }

  let clipped = chars.slice(0, cutIndex).join('').trimEnd();
  // Keep Unicode LRI/PDI isolates balanced if truncation cut after \u2066
  const lriCount = (clipped.match(/\u2066/g) ?? []).length;
  const pdiCount = (clipped.match(/\u2069/g) ?? []).length;
  if (lriCount > pdiCount) {
    clipped += '\u2069'.repeat(lriCount - pdiCount);
  }
  return `${clipped}…`;
}

export function clipUtf8Bytes(text: string, maxBytes: number): string {
  if (utf8ByteLength(text) <= maxBytes) {
    return text;
  }
  const chars = Array.from(text);
  let out = '';
  for (const ch of chars) {
    const candidate = out + ch;
    if (utf8ByteLength(candidate) + 3 > maxBytes) {
      break;
    }
    out = candidate;
  }
  return `${out}…`;
}

/**
 * Greedy word wrap by display units. Whole words per line; a word wider than a line is split by units. What does not fit in
 * `maxLines` ends the last line with an ellipsis. Input is sanitised (controls, bidi, whitespace) first.
 */
export function wrapToDisplayLines(raw: string, maxLines: number, maxUnits: number = MAX_LINE_DISPLAY_UNITS): string[] {
  const text = sanitizeUntrustedText(raw, 600);
  if (text === '' || maxLines <= 0) return [];
  const lines: string[] = [];
  let cur = '';
  const push = (): void => {
    lines.push(cur);
    cur = '';
  };
  for (const word of text.split(' ')) {
    let w = word;
    while (measureDisplayUnits(w) > maxUnits) {
      // split an over-long word by units
      let head = '';
      for (const ch of Array.from(w)) {
        if (measureDisplayUnits(head + ch) > maxUnits) break;
        head += ch;
      }
      if (cur !== '') push();
      cur = head;
      push();
      w = w.slice(head.length);
    }
    if (w === '') continue;
    const joined = cur === '' ? w : `${cur} ${w}`;
    if (measureDisplayUnits(joined) <= maxUnits) cur = joined;
    else {
      push();
      cur = w;
    }
  }
  if (cur !== '') push();
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines - 1);
  kept.push(clipLineToDisplayUnits(lines.slice(maxLines - 1).join(' '), maxUnits));
  const last = kept[kept.length - 1]!;
  kept[kept.length - 1] = last.endsWith('…') ? last : clipLineToDisplayUnits(`${last} …`, maxUnits);
  return kept;
}

/** The verdict line of an AI card. Never clipped: the first candidate that fits one line wins. */
export function composeAiHeadline(
  input: Pick<G2CardInput, 'locale' | 'verdict' | 'amountCents' | 'currency'> & { readonly lensLine: string; readonly quotedPrice: string | null },
): string {
  const meta = LOCALE_METADATA[input.locale];
  const word = input.verdict ? meta.verdictLabels[input.verdict] : '';
  const fits = (t: string): boolean => t !== '' && measureDisplayUnits(t) <= MAX_LINE_DISPLAY_UNITS;
  const lens = sanitizeUntrustedText(input.lensLine, 60);
  const amount = input.amountCents !== undefined ? formatLocalizedAmount(input.amountCents, input.locale, input.currency ?? 'EUR') : '';
  const quoted = input.quotedPrice ? sanitizeUntrustedText(input.quotedPrice, 24) : '';
  const startsWithVerdict = word !== '' && (lens.toLowerCase().startsWith(word.toLowerCase()) || (input.verdict !== undefined && lens.toLowerCase().startsWith(input.verdict.toLowerCase())));
  const candidates = [
    startsWithVerdict ? lens : '',
    amount && quoted ? `${word} · ${quoted} ≈ ${amount}` : '',
    amount ? `${word} · ${amount}` : '',
    word,
  ];
  return candidates.find(fits) ?? clipLineToDisplayUnits(word || lens, MAX_LINE_DISPLAY_UNITS);
}

export function buildG2CardViewModel(input: G2CardInput): G2CardViewModel {
  const meta = LOCALE_METADATA[input.locale];
  const bannerLine = clipLineToDisplayUnits(getDataModeBanner(input.dataMode), MAX_LINE_DISPLAY_UNITS);

  let headlineRaw: string;
  if (input.verdict && input.amountCents !== undefined) {
    const verdictLabel = meta.verdictLabels[input.verdict];
    const amountText = formatLocalizedAmount(input.amountCents, input.locale, input.currency ?? 'EUR');
    const categoryClean = input.categoryLabel
      ? sanitizeUntrustedText(input.categoryLabel, 24)
      : '';
    headlineRaw = categoryClean
      ? `${verdictLabel} · ${amountText} · ${categoryClean}`
      : `${verdictLabel} · ${amountText}`;
  } else {
    headlineRaw = sanitizeUntrustedText(input.categoryLabel ?? 'Two Cents', 36);
  }

  const actionRaw = input.actionHint ? formatRtlSafeText(input.actionHint, input.locale, 48) : '';
  const actionHintLine = actionRaw ? clipLineToDisplayUnits(actionRaw, MAX_LINE_DISPLAY_UNITS) : '';

  if (input.ai !== undefined) {
    const aiHeadline = composeAiHeadline({ ...input, lensLine: input.ai.lensLine, quotedPrice: input.ai.quotedPrice });
    // Verdict and hint are fixed; only the explanation yields: fewer lines until everything fits the byte ceiling.
    let explanationLines = wrapToDisplayLines(input.ai.explanation, MAX_AI_EXPLANATION_LINES);
    const build = (): string => [aiHeadline, ...explanationLines, ...(actionHintLine ? [actionHintLine] : [])].join('\n');
    for (let n = MAX_AI_EXPLANATION_LINES - 1; utf8ByteLength(build()) > MAX_TEXT_CONTAINER_BYTES && n >= 0; n -= 1) {
      explanationLines = wrapToDisplayLines(input.ai.explanation, n);
    }
    const aiBody = build();
    return {
      locale: input.locale,
      direction: meta.direction,
      bannerLine,
      headlineLine: aiHeadline,
      reasonLine: explanationLines.join('\n'),
      actionHintLine,
      bodyText: aiBody,
      totalUtf8Bytes: utf8ByteLength(bannerLine) + utf8ByteLength(aiBody),
    };
  }

  const headlineLine = clipLineToDisplayUnits(headlineRaw, MAX_LINE_DISPLAY_UNITS);
  const safeReason = formatRtlSafeText(input.reasonLine, input.locale, 96);
  const reasonLine = clipLineToDisplayUnits(safeReason, MAX_LINE_DISPLAY_UNITS);

  const bodyLines = actionHintLine ? [headlineLine, reasonLine, actionHintLine] : [headlineLine, reasonLine];
  const bodyText = clipUtf8Bytes(bodyLines.join('\n'), MAX_TEXT_CONTAINER_BYTES);

  return {
    locale: input.locale,
    direction: meta.direction,
    bannerLine,
    headlineLine,
    reasonLine,
    actionHintLine,
    bodyText,
    totalUtf8Bytes: utf8ByteLength(bannerLine) + utf8ByteLength(bodyText),
  };
}

function createContainersForCard(card: G2CardViewModel): TextContainerProperty[] {
  const banner = new TextContainerProperty({
    xPosition: 16,
    yPosition: 8,
    width: 544,
    height: 44,
    borderWidth: 0,
    borderColor: 0,
    paddingLength: 2,
    containerID: BANNER_CONTAINER_ID,
    containerName: BANNER_CONTAINER_NAME,
    isEventCapture: 0,
    content: clipUtf8Bytes(card.bannerLine, MAX_TEXT_CONTAINER_BYTES),
    textColor: 2,
  });

  const body = new TextContainerProperty({
    xPosition: 16,
    yPosition: 60,
    width: 544,
    height: 212,
    borderWidth: 0,
    borderColor: 0,
    paddingLength: 4,
    containerID: BODY_CONTAINER_ID,
    containerName: BODY_CONTAINER_NAME,
    isEventCapture: 1,
    content: card.bodyText,
    textColor: 4,
  });

  assertContainersWithin576x288([banner, body]);
  return [banner, body];
}

export function assertContainersWithin576x288(containers: readonly TextContainerProperty[]): void {
  let eventCaptureCount = 0;
  for (const c of containers) {
    const x = c.xPosition ?? 0;
    const y = c.yPosition ?? 0;
    const w = c.width ?? 0;
    const h = c.height ?? 0;
    if (x < 0 || y < 0 || w <= 0 || h <= 0) {
      throw new Error(`Invalid container geometry: (${x},${y},${w},${h})`);
    }
    if (x + w > G2_DISPLAY_WIDTH || y + h > G2_DISPLAY_HEIGHT) {
      throw new Error(
        `Container "${c.containerName ?? c.containerID}" exceeds ${G2_DISPLAY_WIDTH}x${G2_DISPLAY_HEIGHT}: (${x}+${w}, ${y}+${h})`,
      );
    }
    if (utf8ByteLength(c.content ?? '') > MAX_TEXT_CONTAINER_BYTES) {
      throw new Error(
        `Container "${c.containerName ?? c.containerID}" exceeds ${MAX_TEXT_CONTAINER_BYTES} UTF-8 bytes`,
      );
    }
    if (c.isEventCapture === 1) {
      eventCaptureCount += 1;
    }
  }
  if (eventCaptureCount > 1) {
    throw new Error('EvenHub allows at most one container with isEventCapture: 1');
  }
}

export function buildG2StartupPageContainer(card: G2CardViewModel): CreateStartUpPageContainer {
  const textObject = createContainersForCard(card);
  const container = new CreateStartUpPageContainer({
    containerTotalNum: textObject.length,
    textObject,
  });
  const validation = validateEvenHubPageContainer(container);
  if (!validation.valid) {
    throw new Error(formatEvenHubPageContainerValidationError(validation));
  }
  return container;
}

export function buildG2RebuildPageContainer(card: G2CardViewModel): RebuildPageContainer {
  const textObject = createContainersForCard(card);
  const container = new RebuildPageContainer({
    containerTotalNum: textObject.length,
    textObject,
  });
  const validation = validateEvenHubPageContainer(container);
  if (!validation.valid) {
    throw new Error(formatEvenHubPageContainerValidationError(validation));
  }
  return container;
}

/** In-place full replacement of the body text (documented: contentOffset 0, contentLength 0; max 2000 chars). */
export function buildG2BodyTextUpgrade(card: G2CardViewModel): TextContainerUpgrade {
  return new TextContainerUpgrade({
    containerID: BODY_CONTAINER_ID,
    containerName: BODY_CONTAINER_NAME,
    contentOffset: 0,
    contentLength: 0,
    content: clipUtf8Bytes(card.bodyText, MAX_TEXT_CONTAINER_BYTES),
    textColor: 4,
  });
}

/** In-place full replacement of the banner text. */
export function buildG2BannerTextUpgrade(card: G2CardViewModel): TextContainerUpgrade {
  return new TextContainerUpgrade({
    containerID: BANNER_CONTAINER_ID,
    containerName: BANNER_CONTAINER_NAME,
    contentOffset: 0,
    contentLength: 0,
    content: clipUtf8Bytes(card.bannerLine, MAX_TEXT_CONTAINER_BYTES),
    textColor: 2,
  });
}
