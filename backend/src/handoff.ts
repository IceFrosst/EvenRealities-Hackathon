// ether.fi sign-in handoff for the packaged app (docs/research/EVEN_HUB_PACKAGE_SPEC.md, D3).
// The package cannot receive an OAuth redirect, so the sign-in ends on this Worker (/etherfi/return) and the package
// claims the result. One short-lived record per sign-in lives in a Durable Object (class DailyCap, instance
// HANDOFF_INSTANCE). Privacy: nothing in this file logs; a record never holds an access or refresh token.

/** A record is usable for this long after /v1/etherfi/handoff/start. */
export const HANDOFF_TTL_MS = 10 * 60 * 1000;
/** Name of the DailyCap instance that holds handoff records (separate from the 'global' counters instance). */
export const HANDOFF_INSTANCE = 'etherfi-handoff';
/** The alarm runs this long after the earliest expiry, so the record it is meant for is already expired. */
const SWEEP_SLACK_MS = 1000;
const DELETE_BATCH = 128; // Durable Object storage deletes at most 128 keys per call

const REC = 'ho:'; // ho:<handoffId> -> HandoffRecord
const IDX = 'hs:'; // hs:<state>     -> handoffId (lookup for /etherfi/return)

export type HandoffStatus = 'started' | 'arrived' | 'ready';

/** Everything stored for one sign-in. Nothing else is kept. */
export interface HandoffRecord {
  state: string;
  claimHash: string;
  codeChallenge: string;
  clientId: string;
  matchCode: string;
  status: HandoffStatus;
  /** The ether.fi authorization code, once the browser arrived at /etherfi/return. */
  code?: string;
  /** SHA-256 (base64url) of the approve token that was put in the confirmation page for that same arrival. */
  approveHash?: string;
  /** Epoch milliseconds. Checked on every read. */
  expiresAt: number;
}

const b64url = (bytes: Uint8Array): string => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** `bytes` random bytes as unpadded base64url (16 -> 22 characters, 32 -> 43 characters). */
export const randomToken = (bytes: number): string => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

/** Unpadded base64url SHA-256 of the UTF-8 bytes of `text` (the PKCE S256 transform). */
export async function sha256Base64Url(text: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

// 32 characters, so one random byte maps without bias. No I, O, 0 or 1.
const MATCH_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MATCH_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;

/** Six characters the user compares between the Two Cents screen and the confirmation page. */
export function newMatchCode(): string {
  let out = '';
  for (const b of crypto.getRandomValues(new Uint8Array(6))) out += MATCH_ALPHABET[b & 31];
  return out;
}

/** Comparison whose duration does not depend on where the strings differ (both sides are fixed-length hashes). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

function isRecord(v: unknown): v is HandoffRecord {
  return isRec(v) && isStr(v.state) && isStr(v.claimHash) && isStr(v.codeChallenge) && isStr(v.clientId)
    && isStr(v.matchCode) && (v.status === 'started' || v.status === 'arrived' || v.status === 'ready')
    && typeof v.expiresAt === 'number' && Number.isFinite(v.expiresAt);
}

/** Reads one record. A missing, malformed or expired record is null; an expired or malformed one is deleted. */
async function load(storage: DurableObjectStorage, handoffId: string, now: number): Promise<HandoffRecord | null> {
  const rec = await storage.get<unknown>(REC + handoffId);
  if (rec === undefined) return null;
  if (!isRecord(rec)) {
    await storage.delete(REC + handoffId);
    return null;
  }
  if (now >= rec.expiresAt) {
    await storage.delete([REC + handoffId, IDX + rec.state]);
    return null;
  }
  return rec;
}

async function loadByState(
  storage: DurableObjectStorage, state: string, now: number,
): Promise<{ handoffId: string; rec: HandoffRecord } | null> {
  const handoffId = await storage.get<unknown>(IDX + state);
  if (!isStr(handoffId)) return null;
  const rec = await load(storage, handoffId, now);
  if (rec === null || rec.state !== state) {
    await storage.delete(IDX + state);
    return null;
  }
  return { handoffId, rec };
}

/**
 * The storage half of the handoff. Runs inside the Durable Object, which handles one request at a time, so each
 * operation is atomic. Every operation that reads a record enforces its expiry first.
 *
 *   create  {handoffId, record}              -> {ok}
 *   arrive  {state, code, approveHash}       -> {status: 'arrived', matchCode} | {status: 'ready'} | {status: 'expired'}
 *   abort   {state}                          -> {status: 'removed' | 'expired' | 'ready'}  (ready: left untouched)
 *   approve {state, approveHash, action}     -> {status: 'ok' | 'cancel' | 'rejected' | 'expired'}
 *   claim   {handoffId, claimHash, codeChallenge}
 *           -> {status: 'ready', code, clientId} | {status: 'pending' | 'forbidden' | 'invalid' | 'expired'}
 */
export async function handoffOp(
  storage: DurableObjectStorage, op: string, input: unknown, now: number = Date.now(),
): Promise<Record<string, unknown>> {
  const b = isRec(input) ? input : {};

  if (op === 'create') {
    const rec = b.record;
    if (!isStr(b.handoffId) || !isRecord(rec) || rec.status !== 'started' || now >= rec.expiresAt) return { ok: false };
    // 128-bit random ids never collide in practice; refusing a collision keeps one record from replacing another.
    if ((await storage.get(REC + b.handoffId)) !== undefined || (await storage.get(IDX + rec.state)) !== undefined) return { ok: false };
    const stored: HandoffRecord = {
      state: rec.state, claimHash: rec.claimHash, codeChallenge: rec.codeChallenge, clientId: rec.clientId,
      matchCode: rec.matchCode, status: 'started', expiresAt: rec.expiresAt,
    };
    await storage.put({ [REC + b.handoffId]: stored, [IDX + rec.state]: b.handoffId });
    // One pending alarm at a time; the sweep re-arms itself for the next record that is still live.
    if ((await storage.getAlarm()) === null) await storage.setAlarm(stored.expiresAt + SWEEP_SLACK_MS);
    return { ok: true };
  }

  if (op === 'arrive') {
    if (!isStr(b.state) || !isStr(b.code) || !isStr(b.approveHash)) return { status: 'expired' };
    const hit = await loadByState(storage, b.state, now);
    if (!hit) return { status: 'expired' };
    if (hit.rec.status === 'ready') return { status: 'ready' }; // already approved: never downgraded or re-opened
    // The approve token is tied to the code that arrived in the SAME request: a later arrival replaces both, so
    // nobody can obtain an approve token for a code they did not present.
    const next: HandoffRecord = { ...hit.rec, status: 'arrived', code: b.code, approveHash: b.approveHash };
    await storage.put(REC + hit.handoffId, next);
    return { status: 'arrived', matchCode: next.matchCode };
  }

  if (op === 'abort') {
    if (!isStr(b.state)) return { status: 'expired' };
    const hit = await loadByState(storage, b.state, now);
    if (!hit) return { status: 'expired' };
    // An approved sign-in is only ended by its claim or its expiry: a later ?error= request (anyone who has the
    // sign-in link can send one) must not take away what the person already approved.
    if (hit.rec.status === 'ready') return { status: 'ready' };
    await storage.delete([REC + hit.handoffId, IDX + hit.rec.state]);
    return { status: 'removed' };
  }

  if (op === 'approve') {
    if (!isStr(b.state) || !isStr(b.approveHash)) return { status: 'expired' };
    const hit = await loadByState(storage, b.state, now);
    if (!hit) return { status: 'expired' };
    const { rec } = hit;
    if (!isStr(rec.approveHash) || !isStr(rec.code) || !safeEqual(rec.approveHash, b.approveHash)) return { status: 'rejected' };
    if (b.action === 'cancel') {
      await storage.delete([REC + hit.handoffId, IDX + rec.state]);
      return { status: 'cancel' };
    }
    if (b.action !== 'connect') return { status: 'rejected' };
    if (rec.status !== 'ready') await storage.put(REC + hit.handoffId, { ...rec, status: 'ready' } satisfies HandoffRecord);
    return { status: 'ok' };
  }

  if (op === 'claim') {
    if (!isStr(b.handoffId) || !isStr(b.claimHash) || !isStr(b.codeChallenge)) return { status: 'expired' };
    const rec = await load(storage, b.handoffId, now);
    if (!rec) return { status: 'expired' };
    if (!safeEqual(rec.claimHash, b.claimHash)) return { status: 'forbidden' }; // the record is left untouched
    if (!safeEqual(rec.codeChallenge, b.codeChallenge)) return { status: 'invalid' }; // not the verifier this sign-in started with
    if (rec.status !== 'ready' || !isStr(rec.code)) return { status: 'pending' };
    // Single use: the record is gone before the code is handed out for the exchange.
    await storage.delete([REC + b.handoffId, IDX + rec.state]);
    return { status: 'ready', code: rec.code, clientId: rec.clientId };
  }

  return { status: 'expired' };
}

/**
 * Alarm handler: deletes every expired (or malformed) record and re-arms the alarm for the earliest record that is
 * still live. With no live record left, no alarm stays set and the instance holds nothing.
 */
export async function sweepHandoffs(storage: DurableObjectStorage, now: number = Date.now()): Promise<void> {
  const all = await storage.list<unknown>({ prefix: REC });
  const dead: string[] = [];
  const live = new Set<string>();
  let next: number | null = null;
  for (const [key, rec] of all) {
    if (!isRecord(rec) || now >= rec.expiresAt) {
      dead.push(key);
      continue;
    }
    live.add(key.slice(REC.length));
    if (next === null || rec.expiresAt < next) next = rec.expiresAt;
  }
  // An index entry goes with its record; one that points at nothing live is removed too.
  for (const [key, handoffId] of await storage.list<unknown>({ prefix: IDX })) {
    if (typeof handoffId !== 'string' || !live.has(handoffId)) dead.push(key);
  }
  for (let i = 0; i < dead.length; i += DELETE_BATCH) await storage.delete(dead.slice(i, i + DELETE_BATCH));
  if (next !== null) await storage.setAlarm(next + SWEEP_SLACK_MS);
}
