/**
 * Handoffs: how the Even Hub package build does the three things that the website does by leaving the page
 * (docs/research/EVEN_HUB_PACKAGE_SPEC.md, Principle, D3 to D6). Inside the Even app the page cannot rely on navigating
 * away and coming back, so every external step is:
 *
 *   1. ask the server to start it,
 *   2. SAVE a pending record on the phone,
 *   3. show a panel with a link the person opens (or copies into any browser),
 *   4. finish by asking the server (on a timer while the panel is showing, when the app comes back, on "Check now",
 *      and when the app is opened again).
 *
 * Kinds: `etherfi` (read-only sign-in; POST /v1/etherfi/handoff/start, then /claim), `checkout` (the Two Cents plan;
 * POST /v1/billing/checkout {client:'ehpk'}, then /confirm) and `portal` (manage the plan; POST /v1/billing/portal
 * {subscriptionId, client:'ehpk'}; nothing to ask for, the plan status is read again afterwards).
 *
 * This module is logic only: no DOM, no globals. `fetch` (the app's `apiFetch`), the clock, the timers, the random bytes,
 * SHA-256 and the pending store are injected. The panel is src/app/handoffPanel.ts; the browser wiring is
 * src/app/handoffSetup.ts.
 *
 * Secrets: the claim secret and the PKCE verifier exist only in the pending record and in the body of the claim request.
 * Tokens go straight to the `etherfiTokens` hook (the ether.fi connector) and are never kept here. Nothing here logs,
 * and none of them is ever put in a URL or in the view the panel draws.
 */
import { ETHERFI_AUTHORIZE_URL, MESSAGES } from '../sources/etherfi.ts';
import type { PendingStore } from './bridgeStore.ts';
import { PLAN_COPY, SESSION_ID_RE, STRIPE_CHECKOUT_ORIGIN, STRIPE_PORTAL_ORIGIN, SUB_ID_RE, isStripeUrl, parseBillingPlan, type CheckoutOrigin, type StoredPlan } from './plan.ts';
import { base64UrlOfBytes, sha256Bytes } from './sha256.ts';

// ------------------------------------------------------------------------------------------ constants and copy

/** The same bound the Even app's storage applies to the pending key (src/app/bridgeStore.ts). */
export const HANDOFF_PENDING_MAX_CHARS = 4000;
/** Where the pending record lives when the Even app's storage is not in use (guarded; may be unavailable). */
export const HANDOFF_LOCAL_KEY = 'two-cents:handoff:pending';
/** ether.fi: one claim every 5 seconds while the panel and the page are showing. */
export const ETHERFI_POLL_MS = 5_000;
/** Checkout: one confirm every 15 seconds while the panel and the page are showing (each one costs a Stripe request). */
export const CHECKOUT_POLL_MS = 15_000;
/** The server keeps a sign-in handoff for 10 minutes. */
export const ETHERFI_TTL_MS = 10 * 60_000;
export const CHECKOUT_MAX_AGE_MS = 24 * 60 * 60_000;
export const PORTAL_MAX_AGE_MS = 30 * 60_000;
/** How long the success line stays before the panel closes itself. */
export const SUCCESS_CLOSE_MS = 1_500;
/** Several "the app is back" events arrive together: only the first one asks the server. */
export const RESUME_DEBOUNCE_MS = 1_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_AUTHORIZE_URL_CHARS = 2048;

export type HandoffKind = 'etherfi' | 'checkout' | 'portal';

export const HANDOFF_COPY = {
  etherfi: {
    title: 'Connect ether.fi',
    lede: 'Sign in to ether.fi in your browser, then come back here.',
    open: 'Open sign-in',
    success: 'ether.fi connected.',
  },
  checkout: {
    title: 'Start your plan',
    lede: 'Start your plan on Stripe, then come back here.',
    open: 'Open checkout',
    success: 'Your plan is on.',
  },
  portal: {
    title: 'Manage your plan',
    lede: 'Manage your plan on Stripe, then come back here.',
    open: 'Open plan settings',
    success: 'Done.',
  },
  codeLabel: 'Your code',
  codeCheck: 'Check that the page shows this code before you press Connect.',
  copy: 'Copy link',
  copied: 'Link copied.',
  copyFailed: 'Could not copy. The link is selected below.',
  linkLabel: 'Link',
  opened: 'If nothing opened, copy the link into your browser.',
  waiting: 'Waiting…',
  checking: 'Checking…',
  finishing: 'Finishing…',
  timeLeft: (text: string): string => `Time left: ${text}`,
  checkNow: 'Check now',
  done: 'Done',
  cancel: 'Cancel',
  close: 'Close',
  /** 410 from the claim, or the 10 minutes are over. */
  expired: 'That sign-in link expired. Start again.',
  /** 429 daily_cap_reached from the claim: final for today. */
  busyToday: 'ether.fi sign-in is busy today. Try again tomorrow.',
  /** 400 token_rejected: the one-time code was no longer accepted when it was exchanged. */
  tookTooLong: 'That took too long. Start again.',
  /** Any other final ether.fi answer: the existing generic ether.fi failure sentence. */
  failed: MESSAGES.invalid,
} as const;

// ------------------------------------------------------------------------------------------ the pending record

export interface EtherfiPending {
  readonly v: 1;
  readonly kind: 'etherfi';
  readonly handoffId: string;
  /** Never leaves the phone before the claim; only its hash was sent at the start. */
  readonly claimSecret: string;
  readonly codeVerifier: string;
  readonly matchCode: string;
  readonly authorizeUrl: string;
  readonly expiresAtIso: string;
  /** The person tapped the link at least once. */
  readonly opened: boolean;
}
export interface CheckoutPending {
  readonly v: 1;
  readonly kind: 'checkout';
  readonly sessionId: string;
  readonly url: string;
  readonly startedAtIso: string;
  readonly opened: boolean;
  /** Where checkout was started, so finishing or cancelling returns there. */
  readonly from: CheckoutOrigin;
}
export interface PortalPending {
  readonly v: 1;
  readonly kind: 'portal';
  readonly url: string;
  readonly startedAtIso: string;
  readonly opened: boolean;
}
export type PendingHandoff = EtherfiPending | CheckoutPending | PortalPending;

const HANDOFF_ID_RE = /^[A-Za-z0-9_-]{22}$/;
const B64URL_32_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
const MATCH_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIso = (v: unknown): v is string => typeof v === 'string' && ISO_RE.test(v) && Number.isFinite(Date.parse(v));
const hasExactly = (o: Record<string, unknown>, keys: string): boolean => Object.keys(o).sort().join(',') === keys;

/**
 * True only for the ether.fi authorize address: https, exactly the ether.fi origin, no user name or password, and written
 * as that address followed by a query. It is the only ether.fi address the panel ever links to.
 */
export function isEtherfiAuthorizeUrl(u: unknown): u is string {
  if (typeof u !== 'string' || u.length > MAX_AUTHORIZE_URL_CHARS || !u.startsWith(`${ETHERFI_AUTHORIZE_URL}?`)) return false;
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    return false;
  }
  return parsed.protocol === 'https:' && parsed.origin === new URL(ETHERFI_AUTHORIZE_URL).origin && parsed.username === '' && parsed.password === '';
}

/** Strict parse of a saved pending record: exact keys, every field checked. Null for anything else. */
export function parsePending(raw: unknown): PendingHandoff | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > HANDOFF_PENDING_MAX_CHARS) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v) || v.v !== 1 || typeof v.opened !== 'boolean') return null;
  if (v.kind === 'etherfi') {
    if (!hasExactly(v, 'authorizeUrl,claimSecret,codeVerifier,expiresAtIso,handoffId,kind,matchCode,opened,v')) return null;
    const { handoffId, claimSecret, codeVerifier, matchCode, authorizeUrl, expiresAtIso } = v;
    if (typeof handoffId !== 'string' || !HANDOFF_ID_RE.test(handoffId)) return null;
    if (typeof claimSecret !== 'string' || !B64URL_32_RE.test(claimSecret)) return null;
    if (typeof codeVerifier !== 'string' || !VERIFIER_RE.test(codeVerifier)) return null;
    if (typeof matchCode !== 'string' || !MATCH_CODE_RE.test(matchCode)) return null;
    if (!isEtherfiAuthorizeUrl(authorizeUrl) || !isIso(expiresAtIso)) return null;
    return { v: 1, kind: 'etherfi', handoffId, claimSecret, codeVerifier, matchCode, authorizeUrl, expiresAtIso, opened: v.opened };
  }
  if (v.kind === 'checkout') {
    if (!hasExactly(v, 'from,kind,opened,sessionId,startedAtIso,url,v')) return null;
    const { sessionId, url, startedAtIso, from } = v;
    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) return null;
    if (!isStripeUrl(url, STRIPE_CHECKOUT_ORIGIN) || !isIso(startedAtIso)) return null;
    if (from !== 'onboarding' && from !== 'settings') return null;
    return { v: 1, kind: 'checkout', sessionId, url, startedAtIso, opened: v.opened, from };
  }
  if (v.kind === 'portal') {
    if (!hasExactly(v, 'kind,opened,startedAtIso,url,v')) return null;
    const { url, startedAtIso } = v;
    if (!isStripeUrl(url, STRIPE_PORTAL_ORIGIN) || !isIso(startedAtIso)) return null;
    return { v: 1, kind: 'portal', url, startedAtIso, opened: v.opened };
  }
  return null;
}

const urlOf = (p: PendingHandoff): string => (p.kind === 'etherfi' ? p.authorizeUrl : p.url);

// ------------------------------------------------------------------------------------------ injected parts

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Where the one pending record is kept between launches. Nothing here may throw. */
export interface HandoffStore {
  get(): Promise<string | null>;
  /** True only when the record was kept. */
  set(json: string): Promise<boolean>;
  clear(): Promise<void>;
}

type LocalStorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * The pending store for this launch: the Even app's storage when it is in use, otherwise a guarded Web Storage key,
 * otherwise null (the record then lives in memory only and the flow still works until the page is closed).
 */
export function createHandoffStore(bridge: PendingStore | null, local: LocalStorageLike | null): HandoffStore | null {
  if (bridge !== null) {
    return {
      get: async () => {
        try {
          return await bridge.getPending();
        } catch {
          return null;
        }
      },
      set: async (json) => {
        try {
          return (await bridge.setPending(json)) === true;
        } catch {
          return false;
        }
      },
      clear: async () => {
        try {
          await bridge.clearPending();
        } catch {
          /* it expires on the server anyway */
        }
      },
    };
  }
  if (local !== null) {
    return {
      get: async () => {
        try {
          return local.getItem(HANDOFF_LOCAL_KEY);
        } catch {
          return null;
        }
      },
      set: async (json) => {
        try {
          local.setItem(HANDOFF_LOCAL_KEY, json);
          return local.getItem(HANDOFF_LOCAL_KEY) === json;
        } catch {
          return false;
        }
      },
      clear: async () => {
        try {
          local.removeItem(HANDOFF_LOCAL_KEY);
        } catch {
          /* unavailable */
        }
      },
    };
  }
  return null;
}

type SubtleLike = { digest(algorithm: string, data: BufferSource): Promise<ArrayBuffer> };

/** SHA-256 with WebCrypto when the WebView has it, otherwise (or when it fails) the small JS one. Same bytes either way. */
export function makeSha256(subtle: SubtleLike | null | undefined): (data: Uint8Array) => Promise<Uint8Array> {
  return async (data) => {
    if (subtle && typeof subtle.digest === 'function') {
      try {
        const out = new Uint8Array(await subtle.digest('SHA-256', data as unknown as BufferSource));
        if (out.length === 32) return out;
      } catch {
        /* fall through to the JS implementation */
      }
    }
    return sha256Bytes(data);
  };
}

/** PKCE S256 challenge of a verifier, and the claim hash of a claim secret: base64url(SHA-256(ASCII text)), unpadded. */
export async function hashForHandoff(text: string, sha256: (data: Uint8Array) => Promise<Uint8Array>): Promise<string> {
  return base64UrlOfBytes(await sha256(new TextEncoder().encode(text)));
}

/** What the rest of the app does with a finished (or ended) handoff. */
export interface HandoffHooks {
  /**
   * ether.fi: the claim answered with tokens (`{accessToken, expiresIn, refreshToken?, scope, clientId}`). They are handed
   * over exactly once and never kept here. Resolves null when the account is connected, otherwise one plain sentence.
   */
  etherfiTokens(tokens: unknown): Promise<string | null>;
  /** ether.fi: the handoff ended without a sign-in. `message` is null when the person cancelled. */
  etherfiEnded(message: string | null): void;
  /** Checkout: the server confirmed the plan. */
  planConfirmed(plan: StoredPlan, from: CheckoutOrigin): Promise<void>;
  /** Checkout: ended without a plan. `message` is null when the person cancelled. */
  checkoutEnded(message: string | null, from: CheckoutOrigin): void;
  /** Portal: read the plan status again (Done, or the app came back). */
  portalReturned(): Promise<void>;
}

export interface HandoffDeps {
  /** The app's `apiFetch`: only `/v1/...` paths are ever passed. */
  readonly fetch: FetchLike;
  readonly now: () => number;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  /** `n` random bytes from `crypto.getRandomValues`. May throw when the WebView has none (then no sign-in starts). */
  readonly randomBytes: (n: number) => Uint8Array;
  readonly sha256: (data: Uint8Array) => Promise<Uint8Array>;
  /** Null: memory only. */
  readonly store: HandoffStore | null;
  /** True while the page is showing (`document.visibilityState === 'visible'`). */
  readonly visible: () => boolean;
  readonly hooks: HandoffHooks;
}

// ------------------------------------------------------------------------------------------ the view

/** What the panel draws. Null: no panel. It never holds the claim secret, the verifier, a token or a session id field. */
export type HandoffView = HandoffPendingView | HandoffFinalView;

/** A handoff is pending: the link, the code and what is going on. */
export interface HandoffPendingView {
  readonly kind: HandoffKind;
  /** `waiting`: nothing is being asked. `checking`: the person asked ("Check now" / "Done"). `finishing`: the answer is in and is being applied. */
  readonly phase: 'waiting' | 'checking' | 'finishing';
  readonly url: string;
  /** ether.fi only. */
  readonly matchCode: string | null;
  /** ether.fi only: when the sign-in link stops working. */
  readonly expiresAtMs: number | null;
  readonly opened: boolean;
}

/** The handoff is over and its record is gone: one sentence, then the panel closes (success) or offers Close. */
export interface HandoffFinalView {
  readonly kind: HandoffKind;
  readonly phase: 'success' | 'failed';
  readonly message: string;
}

export const isFinalView = (v: HandoffView): v is HandoffFinalView => v.phase === 'success' || v.phase === 'failed';

export type HandoffStartResult = { readonly ok: true } | { readonly ok: false; readonly status: number; readonly code: string | null };

type Reply = { readonly status: number; readonly body: unknown };
type Answer =
  | { readonly type: 'waiting' }
  | { readonly type: 'failed'; readonly message: string }
  | { readonly type: 'tokens'; readonly tokens: unknown }
  | { readonly type: 'plan'; readonly plan: StoredPlan }
  | { readonly type: 'portal' };

const errorCode = (body: unknown): string | null => (isObj(body) && typeof body.error === 'string' ? body.error : null);
/** A start that could not even be attempted or whose answer was unusable: never an HTTP status. */
const NOT_STARTED = -1;

// ------------------------------------------------------------------------------------------ the controller

export class HandoffController {
  private pending: PendingHandoff | null = null;
  private final: HandoffFinalView | null = null;
  /** Increments whenever the pending handoff is replaced, cancelled or finished: an older answer is then dropped. */
  private gen = 0;
  private startSeq = 0;
  /** One request per handoff at a time. */
  private inFlight = false;
  private askedByPerson = false;
  private finishing = false;
  private lastAnswerAt = Number.NEGATIVE_INFINITY;
  private pollTimer: unknown = null;
  private expiryTimer: unknown = null;
  private closeTimer: unknown = null;
  private storeQueue: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: HandoffDeps) {}

  // ------------------------------------------------------------------ what the panel reads

  view(): HandoffView | null {
    if (this.final !== null) return this.final;
    const p = this.pending;
    if (p === null) return null;
    return {
      kind: p.kind,
      phase: this.finishing ? 'finishing' : this.inFlight && this.askedByPerson ? 'checking' : 'waiting',
      url: urlOf(p),
      matchCode: p.kind === 'etherfi' ? p.matchCode : null,
      expiresAtMs: p.kind === 'etherfi' ? Date.parse(p.expiresAtIso) : null,
      opened: p.opened,
    };
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const l of [...this.listeners]) {
      try {
        l();
      } catch {
        /* a listener must never break a handoff */
      }
    }
  }

  // ------------------------------------------------------------------ the server

  private async post(path: string, body: unknown): Promise<Reply> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await this.deps.fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: ctrl.signal,
      });
      let parsed: unknown = null;
      try {
        parsed = await res.json();
      } catch {
        parsed = null;
      }
      return { status: res.status, body: parsed };
    } catch {
      // No answer (offline, timeout, blocked): status 0.
      return { status: 0, body: null };
    } finally {
      clearTimeout(timer);
    }
  }

  // ------------------------------------------------------------------ the store

  /** Store calls run one after another, in the order they were asked for (a late save can never undo a forget). */
  private stored(op: (store: HandoffStore) => Promise<void>): Promise<void> {
    const store = this.deps.store;
    if (store === null) return Promise.resolve();
    const run = this.storeQueue.then(() => op(store)).catch(() => undefined);
    this.storeQueue = run;
    return run;
  }

  private save(p: PendingHandoff): Promise<void> {
    const json = JSON.stringify(p);
    return this.stored(async (store) => {
      // A record that does not fit is kept in memory only; an older saved one must not come back instead.
      if (json.length > HANDOFF_PENDING_MAX_CHARS || !(await store.set(json))) await store.clear();
    });
  }

  private forget(): Promise<void> {
    return this.stored((store) => store.clear());
  }

  // ------------------------------------------------------------------ timers

  private stopTimers(): void {
    for (const t of [this.pollTimer, this.expiryTimer, this.closeTimer]) if (t !== null) this.deps.clearTimer(t);
    this.pollTimer = this.expiryTimer = this.closeTimer = null;
  }

  private clearPoll(): void {
    if (this.pollTimer !== null) this.deps.clearTimer(this.pollTimer);
    this.pollTimer = null;
  }

  /** The next timed question. Portal has none. A page that is not showing does not ask (coming back does). */
  private schedulePoll(): void {
    this.clearPoll();
    const p = this.pending;
    if (p === null || p.kind === 'portal' || this.final !== null) return;
    this.pollTimer = this.deps.setTimer(
      () => {
        this.pollTimer = null;
        if (this.deps.visible()) void this.check(false);
      },
      p.kind === 'etherfi' ? ETHERFI_POLL_MS : CHECKOUT_POLL_MS,
    );
  }

  private scheduleExpiry(): void {
    if (this.expiryTimer !== null) this.deps.clearTimer(this.expiryTimer);
    this.expiryTimer = null;
    const p = this.pending;
    if (p === null || p.kind !== 'etherfi') return;
    const gen = this.gen;
    this.expiryTimer = this.deps.setTimer(
      () => {
        this.expiryTimer = null;
        // While an answer is being applied the sign-in is already done; otherwise the link is dead.
        if (gen === this.gen && !this.finishing) void this.fail(HANDOFF_COPY.expired);
      },
      Math.max(0, Date.parse(p.expiresAtIso) - this.deps.now()),
    );
  }

  // ------------------------------------------------------------------ starting

  /** The record is SAVED first; only then does the panel state appear. Replaces whatever was pending. */
  private async adopt(p: PendingHandoff, seq: number, beforeShow?: () => Promise<void> | void): Promise<boolean> {
    await this.save(p);
    try {
      await beforeShow?.();
    } catch {
      /* best effort, as before leaving for Stripe on the website */
    }
    // A newer start happened meanwhile: this one is not shown. Its record was written to the store, so the store is made
    // to match what is in memory again (the newer start saves its own record when it is adopted).
    if (seq !== this.startSeq) {
      if (this.pending !== null) await this.save(this.pending);
      else await this.forget();
      return false;
    }
    this.gen += 1;
    this.stopTimers();
    this.final = null;
    this.inFlight = false;
    this.askedByPerson = false;
    this.finishing = false;
    this.pending = p;
    this.emit();
    this.schedulePoll();
    this.scheduleExpiry();
    return true;
  }

  /**
   * ether.fi sign-in: a fresh PKCE verifier and claim secret (32 random bytes each), their SHA-256 sent to the server,
   * the record saved, the panel shown. On failure nothing is saved and whatever was pending stays as it was.
   */
  async startEtherfi(): Promise<HandoffStartResult> {
    const seq = ++this.startSeq;
    let codeVerifier: string;
    let claimSecret: string;
    let codeChallenge: string;
    let claimHash: string;
    try {
      codeVerifier = base64UrlOfBytes(this.deps.randomBytes(32));
      claimSecret = base64UrlOfBytes(this.deps.randomBytes(32));
      if (!B64URL_32_RE.test(codeVerifier) || !B64URL_32_RE.test(claimSecret) || codeVerifier === claimSecret) throw new Error('random');
      codeChallenge = await hashForHandoff(codeVerifier, this.deps.sha256);
      claimHash = await hashForHandoff(claimSecret, this.deps.sha256);
      if (!B64URL_32_RE.test(codeChallenge) || !B64URL_32_RE.test(claimHash)) throw new Error('hash');
    } catch {
      return { ok: false, status: NOT_STARTED, code: 'crypto_unavailable' };
    }
    const r = await this.post('/v1/etherfi/handoff/start', { codeChallenge, claimHash });
    if (r.status !== 200) return { ok: false, status: r.status, code: errorCode(r.body) };
    const b = r.body;
    if (!isObj(b) || typeof b.handoffId !== 'string' || !HANDOFF_ID_RE.test(b.handoffId) || typeof b.matchCode !== 'string' || !MATCH_CODE_RE.test(b.matchCode) || !isEtherfiAuthorizeUrl(b.authorizeUrl)) {
      return { ok: false, status: NOT_STARTED, code: 'bad_response' };
    }
    // The server's expiry, unless this phone's clock disagrees with it by more than a minute: then 10 minutes from now.
    const now = this.deps.now();
    const stated = isIso(b.expiresAtIso) ? Date.parse(b.expiresAtIso) : Number.NaN;
    const expiresAt = stated > now && stated <= now + ETHERFI_TTL_MS + 60_000 ? stated : now + ETHERFI_TTL_MS;
    const pending: EtherfiPending = {
      v: 1,
      kind: 'etherfi',
      handoffId: b.handoffId,
      claimSecret,
      codeVerifier,
      matchCode: b.matchCode,
      authorizeUrl: b.authorizeUrl,
      expiresAtIso: new Date(expiresAt).toISOString(),
      opened: false,
    };
    return (await this.adopt(pending, seq)) ? { ok: true } : { ok: false, status: NOT_STARTED, code: 'superseded' };
  }

  /**
   * The Two Cents plan: asks for a Checkout Session, saves the record, runs `beforeShow` (the finished first run is
   * saved there, as before leaving for Stripe on the website), then shows the panel. False when it could not start.
   */
  async startCheckout(from: CheckoutOrigin, beforeShow?: () => Promise<void> | void): Promise<boolean> {
    const seq = ++this.startSeq;
    const r = await this.post('/v1/billing/checkout', { client: 'ehpk' });
    const b = r.body;
    if (r.status !== 200 || !isObj(b) || !isStripeUrl(b.url, STRIPE_CHECKOUT_ORIGIN) || typeof b.sessionId !== 'string' || !SESSION_ID_RE.test(b.sessionId)) return false;
    return this.adopt({ v: 1, kind: 'checkout', sessionId: b.sessionId, url: b.url, startedAtIso: new Date(this.deps.now()).toISOString(), opened: false, from }, seq, beforeShow);
  }

  /** Manage the plan: asks for a portal link, saves the record, shows the panel. False when it could not start. */
  async startPortal(subscriptionId: string): Promise<boolean> {
    if (!SUB_ID_RE.test(subscriptionId)) return false;
    const seq = ++this.startSeq;
    const r = await this.post('/v1/billing/portal', { subscriptionId, client: 'ehpk' });
    const b = r.body;
    if (r.status !== 200 || !isObj(b) || !isStripeUrl(b.url, STRIPE_PORTAL_ORIGIN)) return false;
    return this.adopt({ v: 1, kind: 'portal', url: b.url, startedAtIso: new Date(this.deps.now()).toISOString(), opened: false }, seq);
  }

  // ------------------------------------------------------------------ coming back

  /**
   * App start: reads the saved record. A valid one puts the panel in its waiting state (and arms its timers); the caller
   * then calls `resume()` once everything is wired, which asks the server at once. An unreadable record is cleared; an
   * ether.fi record past its time is cleared and said so; a checkout older than 24 hours and a portal record older than
   * 30 minutes are dropped quietly. Resolves the kind that is now pending, or null. Never throws, never asks the server.
   */
  async restore(): Promise<HandoffKind | null> {
    const store = this.deps.store;
    if (store === null || this.pending !== null) return this.pending?.kind ?? null;
    let raw: string | null = null;
    try {
      raw = await store.get();
    } catch {
      raw = null;
    }
    if (raw === null) return null;
    const p = parsePending(raw);
    if (p === null) {
      await this.forget();
      return null;
    }
    const now = this.deps.now();
    if (p.kind === 'etherfi' && now >= Date.parse(p.expiresAtIso)) {
      await this.forget();
      this.final = { kind: 'etherfi', phase: 'failed', message: HANDOFF_COPY.expired };
      this.emit();
      return null;
    }
    if (p.kind !== 'etherfi' && now - Date.parse(p.startedAtIso) > (p.kind === 'checkout' ? CHECKOUT_MAX_AGE_MS : PORTAL_MAX_AGE_MS)) {
      await this.forget();
      return null;
    }
    // Something was started while the store was being read: that one wins.
    if (this.pending !== null) return (this.pending as PendingHandoff).kind;
    this.gen += 1;
    this.final = null;
    this.pending = p;
    this.emit();
    this.schedulePoll();
    this.scheduleExpiry();
    return p.kind;
  }

  /**
   * The app is showing again (`pageshow`, `visibilitychange` to visible, the Even app's foreground-enter event) or has
   * just started with a restored record: ask once. Events that arrive together ask only once.
   */
  resume(): void {
    if (this.pending === null || this.final !== null) return;
    if (this.deps.now() - this.lastAnswerAt < RESUME_DEBOUNCE_MS) {
      if (this.pollTimer === null && !this.inFlight && !this.finishing) this.schedulePoll();
      return;
    }
    void this.check(false);
  }

  /** "Check now" on the panel. */
  checkNow(): void {
    void this.check(true);
  }

  /** "Done" on the portal panel: read the plan status again, then close. */
  done(): void {
    void this.check(true);
  }

  /** The person tapped the link: remembered, so the panel can say what to do if nothing opened. */
  markOpened(): void {
    const p = this.pending;
    if (p === null || p.opened || this.final !== null || this.finishing) return;
    this.pending = { ...p, opened: true };
    this.emit();
    void this.save(this.pending);
  }

  /**
   * Cancel (or Escape) on the panel: the record is forgotten and the panel closes. The sign-in or the Checkout Session
   * simply expires on the server. Ignored while an answer that already arrived is being applied.
   */
  async cancel(): Promise<void> {
    if (this.final !== null) return this.dismiss();
    const p = this.pending;
    if (p === null || this.finishing) return;
    this.gen += 1;
    this.stopTimers();
    this.inFlight = false;
    this.askedByPerson = false;
    this.pending = null;
    this.emit();
    if (p.kind === 'etherfi') this.deps.hooks.etherfiEnded(null);
    else if (p.kind === 'checkout') this.deps.hooks.checkoutEnded(null, p.from);
    await this.forget();
  }

  /** Closes a panel that shows the final sentence (Close, Escape, or the timer after a success). */
  dismiss(): void {
    if (this.final === null) return;
    if (this.closeTimer !== null) this.deps.clearTimer(this.closeTimer);
    this.closeTimer = null;
    this.final = null;
    this.emit();
  }

  // ------------------------------------------------------------------ asking the server

  /**
   * One question to the server about the pending handoff. Never two at once for the same handoff: a second request while
   * one is under way only marks it as asked by the person (so the panel says "Checking…").
   */
  private async check(byPerson: boolean): Promise<void> {
    const p = this.pending;
    if (p === null || this.final !== null || this.finishing) return;
    if (this.inFlight) {
      if (byPerson && !this.askedByPerson) {
        this.askedByPerson = true;
        this.emit();
      }
      return;
    }
    this.clearPoll();
    const now = this.deps.now();
    if (p.kind === 'etherfi' && now >= Date.parse(p.expiresAtIso)) return this.fail(HANDOFF_COPY.expired);
    if (p.kind === 'checkout' && now - Date.parse(p.startedAtIso) > CHECKOUT_MAX_AGE_MS) return this.fail(PLAN_COPY.confirmExpired);
    const gen = this.gen;
    this.inFlight = true;
    this.askedByPerson = byPerson;
    if (byPerson) this.emit();
    let answer: Answer;
    try {
      answer = p.kind === 'etherfi' ? await this.claim(p) : p.kind === 'checkout' ? await this.confirm(p) : { type: 'portal' };
    } catch {
      answer = { type: 'waiting' };
    }
    // Cancelled or replaced while the request was under way: the answer is dropped (tokens included) and never stored.
    if (gen !== this.gen) return;
    this.lastAnswerAt = this.deps.now();
    if (answer.type === 'waiting') {
      this.inFlight = false;
      const shown = this.askedByPerson;
      this.askedByPerson = false;
      if (shown) this.emit();
      this.schedulePoll();
      return;
    }
    if (answer.type === 'failed') return this.fail(answer.message);
    // The answer is in. The record is spent (the server has consumed the sign-in; the plan exists): forget it first,
    // then hand the result to the rest of the app. Cancel is ignored from here on.
    this.finishing = true;
    this.stopTimers();
    this.emit();
    await this.forget();
    let failure: string | null = null;
    try {
      if (answer.type === 'tokens') failure = await this.deps.hooks.etherfiTokens(answer.tokens);
      else if (answer.type === 'plan' && p.kind === 'checkout') await this.deps.hooks.planConfirmed(answer.plan, p.from);
      else await this.deps.hooks.portalReturned();
    } catch {
      failure = p.kind === 'etherfi' ? HANDOFF_COPY.failed : null;
    }
    if (gen !== this.gen) return;
    this.gen += 1;
    this.inFlight = false;
    this.askedByPerson = false;
    this.finishing = false;
    this.pending = null;
    if (p.kind === 'portal') {
      // Nothing to announce: the plan row behind the panel now shows what the portal changed.
      this.emit();
      return;
    }
    if (failure !== null) {
      this.final = { kind: p.kind, phase: 'failed', message: failure };
      this.emit();
      return;
    }
    this.final = { kind: p.kind, phase: 'success', message: HANDOFF_COPY[p.kind].success };
    this.emit();
    this.closeTimer = this.deps.setTimer(() => {
      this.closeTimer = null;
      this.dismiss();
    }, SUCCESS_CLOSE_MS);
  }

  /** The handoff cannot succeed any more: forget the record, say why, tell the app. */
  private async fail(message: string): Promise<void> {
    const p = this.pending;
    if (p === null) return;
    this.gen += 1;
    this.stopTimers();
    this.inFlight = false;
    this.askedByPerson = false;
    this.finishing = false;
    this.pending = null;
    this.final = { kind: p.kind, phase: 'failed', message };
    this.emit();
    if (p.kind === 'etherfi') this.deps.hooks.etherfiEnded(message);
    else if (p.kind === 'checkout') this.deps.hooks.checkoutEnded(message, p.from);
    await this.forget();
  }

  /**
   * POST /v1/etherfi/handoff/claim. 202, 429 rate_limited, no answer and a server that is briefly unavailable (500, 503)
   * all mean "still waiting": the record stays. 200 is the tokens. Everything else ends the handoff.
   */
  private async claim(p: EtherfiPending): Promise<Answer> {
    const r = await this.post('/v1/etherfi/handoff/claim', { handoffId: p.handoffId, claimSecret: p.claimSecret, codeVerifier: p.codeVerifier });
    const code = errorCode(r.body);
    if (r.status === 200) return isObj(r.body) ? { type: 'tokens', tokens: r.body } : { type: 'failed', message: HANDOFF_COPY.failed };
    if (r.status === 202 || r.status === 0 || r.status === 500 || r.status === 503) return { type: 'waiting' };
    if (r.status === 429) return code === 'daily_cap_reached' ? { type: 'failed', message: HANDOFF_COPY.busyToday } : { type: 'waiting' };
    if (r.status === 410) return { type: 'failed', message: HANDOFF_COPY.expired };
    if (r.status === 400 && code === 'token_rejected') return { type: 'failed', message: HANDOFF_COPY.tookTooLong };
    return { type: 'failed', message: HANDOFF_COPY.failed };
  }

  /**
   * POST /v1/billing/confirm. 200 is the plan. 409 session_incomplete, 429, no answer and any 5xx mean "still waiting".
   * 409 session_expired, 409 subscription_inactive, 404 and any other refusal end the handoff with the existing sentence
   * for a checkout that did not finish.
   */
  private async confirm(p: CheckoutPending): Promise<Answer> {
    const r = await this.post('/v1/billing/confirm', { sessionId: p.sessionId });
    const code = errorCode(r.body);
    if (r.status === 200) {
      const plan = parseBillingPlan(r.body);
      return plan !== null ? { type: 'plan', plan } : { type: 'waiting' };
    }
    if (r.status === 0 || r.status === 429 || r.status >= 500) return { type: 'waiting' };
    if (r.status === 409 && code === 'session_incomplete') return { type: 'waiting' };
    if (r.status === 409 && code !== 'session_expired') return { type: 'failed', message: PLAN_COPY.confirmedNotActive };
    return { type: 'failed', message: PLAN_COPY.confirmExpired };
  }

  /** Stops every timer and forgets the listeners (tests; the app keeps one controller for its whole life). */
  dispose(): void {
    this.gen += 1;
    this.stopTimers();
    this.listeners.clear();
  }
}
