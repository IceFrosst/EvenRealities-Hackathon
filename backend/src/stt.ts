/**
 * Speech-to-text for POST /v1/stt (BYOK). Sources and pinned facts: backend/STT.md.
 *
 * The phone sends ONE short clip of raw PCM (16 kHz, signed 16-bit little-endian, mono: the Even SDK format, see
 * pocketcap/src/shell/constants.ts). The Worker wraps it in a WAV container in memory and sends it, with the
 * tester's own key, to the provider's PINNED transcription URL with a PINNED model. Nothing user-controlled reaches a
 * URL, a model id or any other upstream header. Audio and keys are never logged, stored, cached or echoed.
 */
import type { ByokProvider } from './byok.ts';
import { SUPPORTED_LOCALES } from './validate.ts';

export const PCM_SAMPLE_RATE_HZ = 16000;
export const PCM_BYTES_PER_SAMPLE = 2;
export const MAX_MIC_CAPTURE_MS = 15000;
/** Same cap as pocketcap BFF_MAX_STT_BYTES (15 s of 16 kHz s16le mono = 480000 bytes). */
export const MAX_STT_PCM_BYTES = (PCM_SAMPLE_RATE_HZ * PCM_BYTES_PER_SAMPLE * MAX_MIC_CAPTURE_MS) / 1000;
/** About 0.1 s: below it there is nothing to transcribe (same floor as the phone). */
export const MIN_STT_PCM_BYTES = (PCM_SAMPLE_RATE_HZ * PCM_BYTES_PER_SAMPLE) / 10;
export const MAX_STT_TEXT_CHARS = 300;
export const STT_UPSTREAM_TIMEOUT_MS = 8000;
export const MAX_STT_RESPONSE_BYTES = 64 * 1024;

export const STT_CONSENT_HEADER = 'x-pocketcap-stt-consent';
export const STT_LOCALE_HEADER = 'x-pocketcap-locale';

/** Providers that offer a transcription endpoint we can call. Anthropic has no audio input (STT.md). */
export const STT_PROVIDERS = ['openai', 'openrouter'] as const satisfies readonly ByokProvider[];
export type SttProvider = (typeof STT_PROVIDERS)[number];
export const supportsStt = (p: ByokProvider): p is SttProvider => (STT_PROVIDERS as readonly string[]).includes(p);

/** Pinned transcription URLs and models (one per provider). */
export const OPENAI_STT_URL = 'https://api.openai.com/v1/audio/transcriptions';
export const OPENAI_STT_MODEL = 'gpt-transcribe';
export const OPENROUTER_STT_URL = 'https://openrouter.ai/api/v1/audio/transcriptions';
export const OPENROUTER_STT_MODEL = 'openai/gpt-transcribe';

export type SttLocale = (typeof SUPPORTED_LOCALES)[number];
/** App locale -> ISO 639-1 language hint. All seven app locales are already ISO 639-1 codes. */
export const LANGUAGE_HINT: Record<SttLocale, string> = { en: 'en', zh: 'zh', hi: 'hi', es: 'es', ar: 'ar', fr: 'fr', bn: 'bn' };

export function parseSttLocale(v: string | null): SttLocale | null {
  return v !== null && (SUPPORTED_LOCALES as readonly string[]).includes(v) ? (v as SttLocale) : null;
}

/** True when the clip is a plausible PCM clip: at least ~0.1 s, within the cap and sample aligned. */
export function validPcmLength(n: number): boolean {
  return n >= MIN_STT_PCM_BYTES && n <= MAX_STT_PCM_BYTES && n % PCM_BYTES_PER_SAMPLE === 0;
}

/** Canonical 44-byte RIFF/WAVE header + PCM (mono, 16 kHz, 16-bit little-endian). Same layout as pocketcap/src/bff/stt.ts. */
export function wrapPcmAsWav(pcm: Uint8Array): Uint8Array {
  const out = new Uint8Array(44 + pcm.byteLength);
  const dv = new DataView(out.buffer);
  const ascii = (o: number, s: string): void => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  ascii(0, 'RIFF');
  dv.setUint32(4, 36 + pcm.byteLength, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); // PCM
  dv.setUint16(22, 1, true); // mono
  dv.setUint32(24, PCM_SAMPLE_RATE_HZ, true);
  dv.setUint32(28, PCM_SAMPLE_RATE_HZ * PCM_BYTES_PER_SAMPLE, true);
  dv.setUint16(32, PCM_BYTES_PER_SAMPLE, true);
  dv.setUint16(34, 16, true);
  ascii(36, 'data');
  dv.setUint32(40, pcm.byteLength, true);
  out.set(pcm, 44);
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The pinned upstream request for a provider: url, extra headers and the body (the content-type header is derived from it). */
export function buildSttRequest(
  provider: SttProvider, wav: Uint8Array, locale: SttLocale, key: string,
): { url: string; headers: Record<string, string>; body: FormData | string } {
  const language = LANGUAGE_HINT[locale];
  if (provider === 'openai') {
    // multipart/form-data. gpt-transcribe takes `languages[]` (it replaces the singular `language`; never send both).
    const form = new FormData();
    form.append('model', OPENAI_STT_MODEL);
    form.append('languages[]', language);
    form.append('file', new Blob([wav as unknown as ArrayBuffer], { type: 'audio/wav' }), 'clip.wav');
    return { url: OPENAI_STT_URL, headers: { authorization: `Bearer ${key}` }, body: form };
  }
  // OpenRouter: JSON with base64 `input_audio` and a top-level ISO-639-1 `language`.
  return {
    url: OPENROUTER_STT_URL,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: OPENROUTER_STT_MODEL, input_audio: { data: toBase64(wav), format: 'wav' }, language }),
  };
}

/** Control (Cc), format (Cf), line and paragraph separators become nothing/space; whitespace collapses; trim; cap in code points. */
export function sanitizeTranscript(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw
    .replace(/[\p{Zl}\p{Zp}\t\n\r]/gu, ' ')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return Array.from(s).slice(0, MAX_STT_TEXT_CHARS).join('').trim();
}
