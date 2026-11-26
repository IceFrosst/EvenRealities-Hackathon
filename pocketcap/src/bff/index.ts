/**
 * M5 client-safe BFF boundary. This module is safe to bundle: it holds NO keys, NO
 * provider URLs and imports nothing from the server-only modules (explainService.ts,
 * stt.ts, server.ts). The app only ever talks to its own BFF through a typed transport.
 *
 * Nothing here runs automatically: callers must construct a client and call it.
 */
import type { ExplainRequest } from '../contracts/index.ts';
import { MAX_MIC_CAPTURE_MS, PCM_BYTES_PER_SAMPLE, PCM_SAMPLE_RATE_HZ } from '../shell/constants.ts';

export const M5_BFF_STATUS = 'IMPLEMENTED_M5' as const;

export const BFF_EXPLAIN_PATH = '/v1/explain' as const;
export const BFF_STT_PATH = '/v1/stt' as const;
export const BFF_STT_CONSENT_HEADER = 'x-pocketcap-stt-consent' as const;
export const BFF_STT_CONSENT_VALUE = 'granted' as const;
export const BFF_MAX_STT_BYTES = (PCM_SAMPLE_RATE_HZ * PCM_BYTES_PER_SAMPLE * MAX_MIC_CAPTURE_MS) / 1000;

/** Matches checkout/explain.ts ExplainClient structurally (it validates the raw reply). */
export interface ExplainClient {
  explain(request: ExplainRequest, options: { readonly signal: AbortSignal }): Promise<unknown>;
}

export interface SttClient {
  /**
   * Explicit, user-initiated transcription of ONE short mono 16 kHz s16le PCM clip.
   * Rejects (without any call) unless `consent` is exactly `true` for this clip.
   */
  transcribe(
    pcm: Uint8Array,
    options: { readonly signal: AbortSignal; readonly consent: boolean },
  ): Promise<{ readonly transcript: string }>;
}

export interface BffTransportResponse {
  readonly status: number;
  readonly body: unknown;
}

/** Typed transport seam: tests/hosts inject it; nothing here knows about fetch. */
export interface BffTransport {
  post(
    path: typeof BFF_EXPLAIN_PATH | typeof BFF_STT_PATH,
    payload: { readonly json: unknown; readonly headers?: Record<string, string> } | { readonly pcm: Uint8Array; readonly headers: Record<string, string> },
    signal: AbortSignal,
  ): Promise<BffTransportResponse>;
}

export class BffClientError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'BffClientError';
    this.status = status;
  }
}

/** Header carrying the tester's own OpenAI key to our same-origin /v1/explain (one request, never stored server-side). */
export const BFF_USER_KEY_HEADER = 'x-user-openai-key' as const;

/**
 * `userKey` is read at call time. The header is added only for the `openai` provider and only
 * while a key is set; with no key the request is byte-for-byte what it was before.
 */
export function createExplainClient(transport: BffTransport, userKey?: () => string | null): ExplainClient {
  return {
    async explain(request, options) {
      const key = request.provider === 'openai' ? (userKey?.() ?? null) : null;
      const payload = key === null ? { json: request } : { json: request, headers: { [BFF_USER_KEY_HEADER]: key } };
      const res = await transport.post(BFF_EXPLAIN_PATH, payload, options.signal);
      if (res.status !== 200) throw new BffClientError('explain failed', res.status);
      return res.body;
    },
  };
}

export function createSttClient(transport: BffTransport): SttClient {
  return {
    async transcribe(pcm, options) {
      if (options.consent !== true) throw new BffClientError('stt consent required', 0);
      if (pcm.byteLength === 0 || pcm.byteLength > BFF_MAX_STT_BYTES || pcm.byteLength % 2 !== 0) {
        throw new BffClientError('invalid pcm length', 0);
      }
      const res = await transport.post(
        BFF_STT_PATH,
        { pcm, headers: { [BFF_STT_CONSENT_HEADER]: BFF_STT_CONSENT_VALUE } },
        options.signal,
      );
      const body = res.body as { transcript?: unknown } | null;
      if (res.status !== 200 || !body || typeof body.transcript !== 'string') {
        throw new BffClientError('stt failed', res.status);
      }
      return { transcript: body.transcript };
    },
  };
}

export type FetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string | Uint8Array; signal: AbortSignal },
) => Promise<{ status: number; json(): Promise<unknown> }>;

/** fetch-backed transport to the app's own BFF base URL (no credentials, no cookies). */
export function createFetchTransport(baseUrl: string, fetchImpl: FetchLike): BffTransport {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    async post(path, payload, signal) {
      const isJson = 'json' in payload;
      const res = await fetchImpl(`${base}${path}`, {
        method: 'POST',
        headers: isJson
          ? { 'content-type': 'application/json', ...(payload.headers ?? {}) }
          : { 'content-type': 'application/octet-stream', ...payload.headers },
        body: isJson ? JSON.stringify(payload.json) : payload.pcm,
        signal,
      });
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      return { status: res.status, body };
    },
  };
}
