/** Injected transport only; bounds apply even to transports ignoring AbortSignal. */
export class DeadlineError extends Error {}
export type Transport = typeof fetch;
export async function bounded<T>(work: (signal: AbortSignal) => Promise<T>, ms = 10_000): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([work(controller.signal), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new DeadlineError('deadline')); }, ms);
    })]);
  } finally { clearTimeout(timer!); controller.abort(); }
}
export async function json(response: Response, limit = 65536): Promise<unknown> {
  if (!response.ok || response.redirected || !response.headers.get('content-type')?.includes('application/json')) throw new Error('transport');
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
