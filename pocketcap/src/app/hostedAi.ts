/**
 * Optional server-funded demo AI discovery + toggle state.
 * Probes same-origin GET /health once on boot: only when the Two Cents Worker explicitly advertises
 * `hostedAi: 'openrouter' | 'openai'` does the included demo AI become available. Without a server
 * (static preview, offline, or test mocks returning `{ ok: true }`) this stays null and the app
 * remains 100% keyless with zero /v1/interpret or /v1/explain requests.
 *
 * Security/privacy: holds NO keys and NO provider URLs. Any saved BYOK key always takes precedence.
 */

export type HostedAiProvider = 'openrouter' | 'openai';

export interface HostedAiHooks {
  /** Provider advertised by the same-origin server's /health, or null when unavailable. */
  provider(): HostedAiProvider | null;
  /** Whether the included demo AI is turned on (paused automatically while a BYOK key is saved). */
  enabled(): boolean;
  setEnabled(on: boolean): void;
  subscribe(listener: () => void): () => void;
}

export interface HostedAiController extends HostedAiHooks {
  setAvailable(provider: HostedAiProvider | null): void;
}

export function createHostedAiController(initial: HostedAiProvider | null = null): HostedAiController {
  let available: HostedAiProvider | null = initial;
  let on = true;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const l of listeners) l();
  };
  return {
    provider: () => available,
    enabled: () => on,
    setEnabled(next: boolean): void {
      if (on === next) return;
      on = next;
      notify();
    },
    setAvailable(provider: HostedAiProvider | null): void {
      if (available === provider) return;
      available = provider;
      notify();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export interface HealthProbe {
  readonly chat: boolean;
  readonly hostedAi: HostedAiProvider | null;
  /** The raw `billing` object when the server has the Two Cents plan set up (validated by app/plan.ts), else null. */
  readonly billing: unknown;
}

export async function probeHostedAi(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  timeoutMs = 4000,
): Promise<HostedAiProvider | null> {
  return (await probeHealth(fetchImpl, timeoutMs)).hostedAi;
}

/** One GET /health: the hosted AI the server advertises and, with it, its billing flags. */
export async function probeHealth(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
  timeoutMs = 4000,
): Promise<HealthProbe> {
  const none: HealthProbe = { hostedAi: null, billing: null, chat: false };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl('/health', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return none;
    const body = (await res.json()) as { ok?: unknown; hostedAi?: unknown; billing?: unknown; chat?: unknown } | null;
    if (!body || typeof body !== 'object' || body.ok !== true) return none;
    return {
      hostedAi: body.hostedAi === 'openrouter' || body.hostedAi === 'openai' ? body.hostedAi : null,
      billing: body.billing ?? null,
      chat: body.chat === true,
    };
  } catch {
    return none;
  } finally {
    clearTimeout(timer);
  }
}
