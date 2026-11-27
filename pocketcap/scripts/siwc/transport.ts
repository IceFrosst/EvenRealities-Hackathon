/** Injected transport only; bounds apply even to transports ignoring AbortSignal. */
export class DeadlineError extends Error {}
/** Non-2xx reply. Carries only the status, a sanitised request id and a sanitised OAuth/API error code (never body text). */
export class HttpStatusError extends Error {
  constructor(readonly status: number, readonly requestId?: string, readonly errorCode?: string) { super(`HTTP ${status}`); }
}
const SAFE = /^[A-Za-z0-9_.:-]{1,64}$/;
const safe = (v: unknown): string | undefined => typeof v === 'string' && SAFE.test(v) ? v : undefined;
export const requestIdOf = (r: Response): string | undefined => safe(r.headers.get('openai-request-id') ?? r.headers.get('x-request-id'));
export type Transport = typeof fetch;
export async function bounded<T>(work: (signal: AbortSignal) => Promise<T>, ms = 10_000): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([work(controller.signal), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new DeadlineError(`timed out after ${ms} ms`)); }, ms);
    })]);
  } finally { clearTimeout(timer!); controller.abort(); }
}
export async function json(response: Response, limit = 65536): Promise<unknown> {
  if (!response.ok) {
    let errorCode: string | undefined;
    try {
      const body = JSON.parse(await response.text().then(t => t.slice(0, 4096))) as { error?: unknown };
      errorCode = safe(body.error) ?? safe((body.error as { code?: unknown } | undefined)?.code);
    } catch { /* not JSON: no code */ }
    throw new HttpStatusError(response.status, requestIdOf(response), errorCode);
  }
  if (response.redirected) throw new Error('transport: redirected');
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('transport: not JSON');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('transport');
  let size = 0, text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try { while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) throw new Error('limit');
    text += decoder.decode(value, { stream: true });
  } return JSON.parse(text + decoder.decode()) as unknown;
  } finally { void reader.cancel().catch(() => {}); }
}
