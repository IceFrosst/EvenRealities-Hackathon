/**
 * Staying signed in to ether.fi for the 90-day connection: the refresh token is kept (by the
 * encrypted store, through an injected sink), used at app start, rotated when ether.fi rotates it,
 * deleted on `token_rejected` and on Disconnect, and the access token is renewed shortly before it
 * ends. The access token, balances and transactions are never handed to the sink. No network.
 */
import { describe, expect, it } from 'vitest';
import { createEtherfiConnector, type StoredConnection } from '../src/sources/etherfi.ts';
import { EtherfiSource } from '../src/sources/moneySource.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';
import { ONBOARDING_COPY_FOR_TEST } from './helpers/copy.ts';

const ORIGIN = 'https://app.example';
const T0 = Date.parse('2026-11-24T18:00:00Z');
const ACCESS = (n: number): string => `access-token-number-${n}-abcdefgh`;
const REFRESH = (n: number): string => `refresh-token-number-${n}-abcdefgh`;
const BALANCE = { hasVault: true, currency: 'EUR', totalBalance: '1234.56', availableBalance: '1234.56', creditLimit: '0', borrowed: '0', tradingPositionsIncluded: false, fetchedAt: '2026-11-24T17:59:00Z' };
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const STORED: StoredConnection = { clientId: 'client-1', refreshToken: REFRESH(0), scope: 'balances:read transactions:read', connectedAt: '2026-11-01T00:00:00.000Z' };
const tick = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0));
};

interface Rig {
  readonly calls: Array<{ url: string; body: Record<string, unknown> | null; auth: string | null }>;
  readonly sunk: Array<StoredConnection | null>;
  state: SyntheticSessionState;
  source: EtherfiSource;
  timers: Array<{ fn: () => void; ms: number; cleared: boolean }>;
  readonly clock: { now: number };
  refreshReplies: Array<() => Response>;
  balanceReplies: Array<() => Response>;
  connector: ReturnType<typeof createEtherfiConnector>;
}

function rig(connection: StoredConnection | null = STORED): Rig {
  const clock = { now: T0 };
  const r = {
    calls: [],
    sunk: [],
    timers: [],
    clock,
    refreshReplies: [],
    balanceReplies: [],
  } as unknown as Rig;
  let n = 0;
  r.connector = createEtherfiConnector({
    origin: ORIGIN,
    storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    now: () => clock.now,
    navigate: () => undefined,
    connection,
    onConnection: (c) => r.sunk.push(c),
    fetch: async (url, init) => {
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      r.calls.push({ url, body, auth: new Headers(init?.headers).get('authorization') });
      if (url === '/health') return json(200, { ok: true });
      if (url === '/v1/etherfi/refresh') {
        const next = r.refreshReplies.shift();
        if (next) return next();
        n += 1;
        return json(200, { accessToken: ACCESS(n), expiresIn: 3600, refreshToken: REFRESH(n), scope: 'balances:read transactions:read' });
      }
      if (url === '/v1/etherfi/balance') {
        const next = r.balanceReplies.shift();
        return next ? next() : json(200, BALANCE);
      }
      if (url === '/v1/etherfi/transactions') return json(200, { transactions: [], nextPage: null, incomplete: false, fetchedAt: '2026-11-24T18:00:00Z' });
      return json(404, {});
    },
  });
  r.state = new SyntheticSessionState({ realNow: () => clock.now });
  r.timers = [];
  r.source = new EtherfiSource(r.connector, r.state, {
    now: () => clock.now,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      r.timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  });
  return r;
}
const refreshCalls = (r: Rig) => r.calls.filter((c) => c.url === '/v1/etherfi/refresh');

describe('stay signed in: app start', () => {
  it('refreshes with the stored token, stores the rotated one, then fetches the balance', async () => {
    const r = rig();
    expect(r.source.canResume()).toBe(true);
    await r.source.resume();
    expect(r.calls.map((c) => c.url)).toEqual(['/v1/etherfi/refresh', '/v1/etherfi/balance', '/v1/etherfi/transactions']);
    expect(refreshCalls(r)[0]!.body).toEqual({ clientId: 'client-1', refreshToken: REFRESH(0), redirectUri: `${ORIGIN}/?etherfi=callback` });
    expect(r.calls[1]!.auth).toBe(`Bearer ${ACCESS(1)}`);
    expect(r.source.status()).toMatchObject({ phase: 'connected', spending: 'ready' });
    expect(r.state.liveBank()?.ownCents).toBe(123456);
    // The rotated refresh token replaced the old one; connectedAt is kept.
    expect(r.sunk).toEqual([{ clientId: 'client-1', refreshToken: REFRESH(1), scope: 'balances:read transactions:read', connectedAt: STORED.connectedAt }]);
  });

  it('keeps the old refresh token when ether.fi does not rotate it', async () => {
    const r = rig();
    r.refreshReplies.push(() => json(200, { accessToken: ACCESS(9), expiresIn: 3600, scope: 'balances:read transactions:read' }));
    await r.source.resume();
    expect(r.source.status().phase).toBe('connected');
    expect(r.sunk).toEqual([]); // nothing changed, nothing rewritten
    r.source.disconnect();
    expect(r.sunk).toEqual([null]);
  });

  it.each([
    ['401 token_rejected', () => json(401, { error: 'token_rejected' })],
    ['400 token_rejected', () => json(400, { error: 'token_rejected' })],
  ])('%s deletes the stored connection and shows Reconnect', async (_n, reply) => {
    const r = rig();
    r.refreshReplies.push(reply);
    await r.source.resume();
    expect(r.sunk).toEqual([null]);
    expect(r.connector.hasStoredConnection()).toBe(false);
    expect(r.source.canResume()).toBe(false);
    const st = r.source.status();
    expect(st.phase).toBe('available');
    expect(st.message).toMatch(/sign-in has ended\. Connect again/);
    expect(r.state.liveBank()).toBeNull();
    expect(r.calls.some((c) => c.url === '/v1/etherfi/balance')).toBe(false);
  });

  it('a temporary failure keeps the stored connection, and Reconnect resumes it without a new sign-in', async () => {
    const r = rig();
    r.refreshReplies.push(() => json(503, { error: 'unavailable' }));
    await r.source.resume();
    expect(r.sunk).toEqual([]);
    expect(r.connector.hasStoredConnection()).toBe(true);
    expect(r.source.status().phase).toBe('available');
    await r.source.start(); // phase is not 'checking' any more: no probe, no change
    r.source.connect();
    await tick();
    expect(r.source.status().phase).toBe('connected');
    expect(r.calls.some((c) => c.url === '/v1/etherfi/register')).toBe(false); // no new OAuth sign-in
  });

  it('with nothing stored it cannot resume and never calls refresh', async () => {
    const r = rig(null);
    expect(r.source.canResume()).toBe(false);
    await r.source.resume().catch(() => undefined);
    expect(refreshCalls(r)).toHaveLength(0); // nothing kept: no request is made
  });
});

describe('stay signed in: renewal', () => {
  it('renews the access token shortly before expiresIn, rotating the refresh token each time', async () => {
    const r = rig();
    await r.source.resume();
    const timer = r.timers.filter((t) => !t.cleared).at(-1)!;
    expect(timer.ms).toBe(3600_000 - 60_000); // one minute before it ends
    r.clock.now += timer.ms;
    timer.fn();
    await tick();
    expect(refreshCalls(r)).toHaveLength(2);
    expect(refreshCalls(r)[1]!.body?.refreshToken).toBe(REFRESH(1));
    expect(r.sunk.at(-1)?.refreshToken).toBe(REFRESH(2));
    expect(r.connector.hasToken()).toBe(true);
    // ...and the next renewal is scheduled again.
    expect(r.timers.filter((t) => !t.cleared).at(-1)!.ms).toBe(3600_000 - 60_000);
  });

  it('a read after the app slept past expiry refreshes first (single flight)', async () => {
    const r = rig();
    await r.source.resume();
    r.clock.now += 2 * 3600_000;
    r.source.refresh();
    await tick();
    expect(refreshCalls(r)).toHaveLength(2);
    expect(r.source.status()).toMatchObject({ phase: 'connected', message: null });
  });

  it('an access token refused once is refreshed and the read retried once', async () => {
    const r = rig();
    await r.source.resume();
    r.balanceReplies.push(() => json(401, { error: 'token_rejected' }));
    r.source.refresh();
    await tick();
    expect(refreshCalls(r)).toHaveLength(2);
    expect(r.calls.filter((c) => c.url === '/v1/etherfi/balance')).toHaveLength(3); // the first read, the refused one, the retry
    expect(r.source.status()).toMatchObject({ phase: 'connected', message: null });
  });

  it('when the refresh is rejected while connected, the stored connection is deleted and Reconnect is offered', async () => {
    const r = rig();
    await r.source.resume();
    r.refreshReplies.push(() => json(401, { error: 'token_rejected' }));
    r.balanceReplies.push(() => json(401, { error: 'token_rejected' }));
    r.source.refresh();
    await tick();
    expect(r.sunk.at(-1)).toBeNull();
    expect(r.connector.hasStoredConnection()).toBe(false);
    const st = r.source.status();
    expect(st.canRefresh).toBe(false); // the button reads Reconnect
    expect(st.message).toMatch(/sign-in has ended/);
  });
});

describe('stay signed in: what is kept', () => {
  it('Disconnect deletes the connection; only the four fields are ever handed over; the access token never is', async () => {
    const r = rig();
    await r.source.resume();
    r.source.disconnect();
    expect(r.sunk.at(-1)).toBeNull();
    expect(r.connector.hasStoredConnection()).toBe(false);
    for (const c of r.sunk) {
      if (c === null) continue;
      expect(Object.keys(c).sort()).toEqual(['clientId', 'connectedAt', 'refreshToken', 'scope']);
    }
    const everything = JSON.stringify(r.sunk);
    for (let i = 1; i < 5; i += 1) expect(everything).not.toContain(ACCESS(i));
    expect(everything).not.toContain('1234.56');
    expect(everything).not.toContain('123456');
    expect(r.state.liveBank()).toBeNull();
    expect(r.state.liveSpending()).toBeNull();
  });

  it('after a restart the next resume uses the rotated token (what the store would hold)', async () => {
    const first = rig();
    await first.source.resume();
    const kept = first.sunk.at(-1)!;
    const second = rig(kept);
    await second.source.resume();
    expect(refreshCalls(second)[0]!.body?.refreshToken).toBe(REFRESH(1));
  });

  it('the Settings > Money source copy says how long it stays connected', async () => {
    expect(ONBOARDING_COPY_FOR_TEST.etherfiStaysConnected).toBe('Stays connected on this phone for up to 90 days. Disconnect any time here or in ether.fi > Settings > AI connections.');
    expect(JSON.stringify(ONBOARDING_COPY_FOR_TEST)).not.toContain('sign in again next time');
  });
});
