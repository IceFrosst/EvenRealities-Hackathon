/**
 * SERVER-ONLY opt-in STT adapter. Takes ONE short mono 16 kHz s16le PCM clip, validates it,
 * wraps it in a WAV container in memory, and sends it only to the configured fixed STT
 * provider. No storage, no request logging, no automatic calls, no retry.
 *
 * Disabled unless POCKETCAP_STT_ENABLED=1 AND POCKETCAP_STT_PROVIDER names a fixed provider
 * AND that provider's server-side key exists.
 */
import {
  MAX_MIC_CAPTURE_MS,
  PCM_BYTES_PER_SAMPLE,
  PCM_SAMPLE_RATE_HZ,
} from '../shell/constants.ts';
import {
  readCapped,
  type BffEnv,
  type BffFetch,
  type ServiceResult,
} from './explainService.ts';

export const STT_PROVIDERS = ['openai'] as const;
export type SttProvider = (typeof STT_PROVIDERS)[number];

export const STT_UPSTREAMS: Readonly<Record<SttProvider, string>> = Object.freeze({
  openai: 'https://api.openai.com/v1/audio/transcriptions',
});
export const STT_KEY_ENV: Readonly<Record<SttProvider, string>> = Object.freeze({
  openai: 'OPENAI_API_KEY',
});
export const DEFAULT_STT_MODEL = 'gpt-4o-mini-transcribe';
export const MAX_STT_PCM_BYTES = (PCM_SAMPLE_RATE_HZ * PCM_BYTES_PER_SAMPLE * MAX_MIC_CAPTURE_MS) / 1000;
/** Below ~0.1 s there is nothing to transcribe. */
export const MIN_STT_PCM_BYTES = (PCM_SAMPLE_RATE_HZ * PCM_BYTES_PER_SAMPLE) / 10;
export const MAX_TRANSCRIPT_CHARS = 500;
export const DEFAULT_STT_TIMEOUT_MS = 8000;
export const STT_CONSENT_HEADER = 'x-pocketcap-stt-consent';

export class PcmValidationError extends Error {}

export function validatePcm(pcm: Uint8Array): Uint8Array {
  if (!(pcm instanceof Uint8Array)) throw new PcmValidationError('pcm must be bytes');
  if (pcm.byteLength < MIN_STT_PCM_BYTES) throw new PcmValidationError('pcm too short');
  if (pcm.byteLength > MAX_STT_PCM_BYTES) throw new PcmValidationError('pcm too long');
  if (pcm.byteLength % PCM_BYTES_PER_SAMPLE !== 0) throw new PcmValidationError('pcm not sample aligned');
  return pcm;
}

/** Canonical 44-byte RIFF/WAVE header + PCM (mono, 16 kHz, 16-bit little-endian). */
export function wrapPcmAsWav(pcm: Uint8Array): Uint8Array {
  validatePcm(pcm);
  const out = new Uint8Array(44 + pcm.byteLength);
  const dv = new DataView(out.buffer);
  const ascii = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i);
  };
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

export function sttProviderFrom(env: BffEnv): SttProvider | null {
  if (env.POCKETCAP_STT_ENABLED !== '1') return null;
  const p = env.POCKETCAP_STT_PROVIDER;
  if (!(STT_PROVIDERS as readonly string[]).includes(p ?? '')) return null;
  const provider = p as SttProvider;
  const key = env[STT_KEY_ENV[provider]];
  return typeof key === 'string' && key.length >= 8 ? provider : null;
}

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/;

export interface SttServiceConfig {
  readonly env: BffEnv;
  readonly fetch: BffFetch;
  readonly timeoutMs?: number;
}

const err = (status: number, code: string): ServiceResult => ({ status, body: { error: code } });

export async function handleStt(
  pcm: Uint8Array,
  consentHeader: string | undefined,
  config: SttServiceConfig,
  signal?: AbortSignal,
): Promise<ServiceResult> {
  if (consentHeader !== 'granted') return err(403, 'consent_required');
  const provider = sttProviderFrom(config.env);
  if (provider === null) return err(503, 'stt_disabled');
  let wav: Uint8Array;
  try {
    wav = wrapPcmAsWav(pcm);
  } catch {
    return err(400, 'invalid_pcm');
  }

  const model =
    config.env.POCKETCAP_STT_MODEL !== undefined && MODEL_RE.test(config.env.POCKETCAP_STT_MODEL)
      ? config.env.POCKETCAP_STT_MODEL
      : DEFAULT_STT_MODEL;
  const form = new FormData();
  form.set('model', model);
  form.set('response_format', 'json');
  form.set('file', new Blob([wav as BlobPart], { type: 'audio/wav' }), 'clip.wav');

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), config.timeoutMs ?? DEFAULT_STT_TIMEOUT_MS);
  const onAbort = () => ctl.abort();
  if (signal) {
    if (signal.aborted) ctl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await config.fetch(STT_UPSTREAMS[provider], {
      method: 'POST',
      headers: { authorization: `Bearer ${config.env[STT_KEY_ENV[provider]] as string}` },
      body: form,
      signal: ctl.signal,
      redirect: 'error',
    });
    if (res.status !== 200) return err(502, 'upstream_error');
    const text = await readCapped(res, 64 * 1024);
    if (text === null) return err(502, 'upstream_too_large');
    let data: { text?: unknown };
    try {
      data = JSON.parse(text) as { text?: unknown };
    } catch {
      return err(502, 'upstream_invalid');
    }
    const t = typeof data.text === 'string' ? data.text.trim() : '';
    if (!t || t.length > MAX_TRANSCRIPT_CHARS) return err(502, 'upstream_invalid');
    return { status: 200, body: { transcript: t } };
  } catch {
    return ctl.signal.aborted ? err(504, 'upstream_timeout') : err(502, 'upstream_error');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
