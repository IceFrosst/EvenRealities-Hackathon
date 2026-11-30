export const G2_DISPLAY_WIDTH = 576 as const;
export const G2_DISPLAY_HEIGHT = 288 as const;

/**
 * EvenHub firmware / simulator text container UTF-8 byte ceiling (documented in simulator v0.7.1).
 */
export const MAX_TEXT_CONTAINER_BYTES = 999 as const;

/**
 * Conservative per-line display-unit budget for legible single-line rendering on 576px width.
 * Wide CJK glyphs consume 2 units; Latin/combining-aware units count safely within 36 units.
 */
export const MAX_LINE_DISPLAY_UNITS = 36 as const;
export const MAX_CARD_BODY_LINES = 3 as const;
/** An AI answer card: verdict line, then at most this many wrapped explanation lines, then the hint line. */
export const MAX_AI_EXPLANATION_LINES = 3 as const;

export const SYNTHETIC_SESSION_BANNER = 'SYNTHETIC · SESSION ONLY' as const;
export const KEYLESS_FIXTURE_BANNER = 'KEYLESS · FIXTURE' as const;

export const PCM_SAMPLE_RATE_HZ = 16000 as const;
export const PCM_BYTES_PER_SAMPLE = 2 as const;
export const PCM_FRAME_DURATION_MS = 100 as const;
export const PCM_FRAME_BYTES =
  (PCM_SAMPLE_RATE_HZ * PCM_BYTES_PER_SAMPLE * PCM_FRAME_DURATION_MS) / 1000; // 3200 bytes
export const MAX_MIC_CAPTURE_MS = 15000 as const;

export const BANNER_CONTAINER_ID = 1 as const;
export const BANNER_CONTAINER_NAME = 'pc-banner' as const;
export const BODY_CONTAINER_ID = 2 as const;
export const BODY_CONTAINER_NAME = 'pc-card' as const;

/** Third line of the English ready card: what else can be said (personalise by voice). */
export const READY_SAY_HINT = 'Or say: dining limit 200 euros' as const;

/** The hint of a NO card caused by a category limit: the limit can be changed by voice (personalise). */
export const CAP_NO_HINT = 'Tap: save · Hold: change limit' as const;
