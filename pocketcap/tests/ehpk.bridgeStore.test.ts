/**
 * The saved document inside the Even app (spec D6): chunked A/B layout on the SDK bridge's key-value storage, verified
 * on read, torn-write safe, every bridge call bounded by a timeout. The bridge here is a Map with switches for the ways
 * a real one can fail (reject, never answer, accept but not keep).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_CHUNK_CHARS,
  BRIDGE_HEAD_KEY,
  BRIDGE_PENDING_KEY,
  BRIDGE_PENDING_MAX_CHARS,
  BRIDGE_PROBE_KEY,
  BridgeDocumentStore,
  BridgeStore,
  bridgeChunkKey,
  parseBridgeHead,
  splitChunks,
  type AsyncKeyValue,
} from '../src/app/bridgeStore.ts';
import { AppPersistence, type SavedApp } from '../src/app/persistence.ts';
import type { DocumentStore } from '../src/app/secureStore.ts';
import { sha256Hex } from '../src/app/sha256.ts';

const nodeSha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

type SetFault = 'reject' | 'hang' | 'drop' | 'throw' | null;
type GetFault = 'reject' | 'hang' | 'throw' | null;

/** In-memory bridge. `onSet` / `onGet` decide per call whether it fails and how. */
class FakeBridge implements AsyncKeyValue {
  readonly data = new Map<string, string>();
  readonly sets: Array<[string, string]> = [];
  readonly gets: string[] = [];
  onSet: (key: string, value: string, index: number) => SetFault = () => null;
  onGet: (key: string, index: number) => GetFault = () => null;
  /** What `set` reports on success. The real SDK reports false when the host answers nothing. */
  setAnswer = true;
  /** A host that does not keep an empty value (the old one stays). */
  ignoresEmpty = false;

  get(key: string): Promise<string> {
    this.gets.push(key);
    const fault = this.onGet(key, this.gets.length - 1);
    if (fault === 'throw') throw new Error('bridge threw');
    if (fault === 'reject') return Promise.reject(new Error('bridge down'));
    if (fault === 'hang') return new Promise<string>(() => undefined);
    return Promise.resolve(this.data.get(key) ?? '');
  }

  set(key: string, value: string): Promise<boolean> {
    this.sets.push([key, value]);
    const fault = this.onSet(key, value, this.sets.length - 1);
    if (fault === 'throw') throw new Error('bridge threw');
    if (fault === 'reject') return Promise.reject(new Error('bridge down'));
    if (fault === 'hang') return new Promise<boolean>(() => undefined);
    if (fault === 'drop') return Promise.resolve(true);
    if (value === '' && this.ignoresEmpty) return Promise.resolve(this.setAnswer);
    if (value === '') this.data.delete(key);
    else this.data.set(key, value);
    return Promise.resolve(this.setAnswer);
  }

  chunkKeys(slot: 'a' | 'b'): string[] {
    return [...this.data.keys()].filter((k) => k.startsWith(`tc.v1.${slot}.`));
  }
}

const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;

/**
 * A JSON document of exactly `length` UTF-16 code units. The body repeats five one-unit letters and one two-unit emoji
 * (7 units); 1,500 is not a multiple of 7, so over a few chunks a 1,500-unit cut is certain to land inside a pair.
 */
function documentOf(length: number, tag = 'x'): string {
  const head = `{"v":2,"tag":"${tag}","note":"`;
  const tail = '"}';
  const room = length - head.length - tail.length;
  let body = 'ééééé😀'.repeat(Math.ceil(room / 7)).slice(0, room);
  if (isHigh(body.charCodeAt(body.length - 1))) body = `${body.slice(0, -1)}é`;
  const doc = head + body + tail;
  if (doc.length !== length) throw new Error(`fixture length ${doc.length}`);
  return doc;
}

describe('sha256 (the JS fallback the store uses)', () => {
  it('matches Node for the standard vectors, every padding border and text with emoji', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    for (const n of [1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 127, 128, 1000, 1500, 20_000]) {
      const text = 'a'.repeat(n);
      expect(sha256Hex(text), `length ${n}`).toBe(nodeSha(text));
    }
    for (const text of ['héllo wörld', '😀', '日本語のテキスト', documentOf(5000), 'мир\n\t"quoted"\\']) expect(sha256Hex(text)).toBe(nodeSha(text));
  });
});

describe('splitChunks', () => {
  it('cuts into pieces of at most 1,500 code units that join back to the text', () => {
    for (const text of ['', 'a', 'a'.repeat(1499), 'a'.repeat(1500), 'a'.repeat(1501), 'a'.repeat(4500), documentOf(20_000)]) {
      const chunks = splitChunks(text);
      expect(chunks.join('')).toBe(text);
      expect(chunks.every((c) => c.length >= 1 && c.length <= BRIDGE_CHUNK_CHARS)).toBe(true);
      expect(chunks.length).toBe(text.length === 0 ? 0 : chunks.length);
    }
    expect(splitChunks('')).toEqual([]);
    expect(splitChunks('a'.repeat(3000)).map((c) => c.length)).toEqual([1500, 1500]);
    expect(splitChunks('a'.repeat(3001)).map((c) => c.length)).toEqual([1500, 1500, 1]);
  });

  it('never splits a surrogate pair, wherever the emoji falls', () => {
    for (let lead = 1495; lead <= 1502; lead += 1) {
      const text = 'a'.repeat(lead) + '😀'.repeat(900) + 'b'.repeat(7);
      const chunks = splitChunks(text);
      expect(chunks.join('')).toBe(text);
      for (const c of chunks) {
        expect(c.length).toBeLessThanOrEqual(BRIDGE_CHUNK_CHARS);
        expect(isLow(c.charCodeAt(0)), `lead ${lead}: chunk starts inside a pair`).toBe(false);
        expect(isHigh(c.charCodeAt(c.length - 1)), `lead ${lead}: chunk ends inside a pair`).toBe(false);
      }
    }
    expect(splitChunks('a😀b', 2)).toEqual(['a', '😀', 'b']);
  });
});

describe('BridgeStore: the document', () => {
  it('round trip of a 20,000-character document with emoji, in the documented layout', async () => {
    const bridge = new FakeBridge();
    const store = new BridgeStore(bridge);
    const doc = documentOf(20_000);
    expect(doc).toHaveLength(20_000);
    expect(doc).toContain('😀');
    expect(await store.read()).toBeNull(); // nothing saved yet
    expect(await store.write(doc)).toBe(true);

    const head = parseBridgeHead(bridge.data.get(BRIDGE_HEAD_KEY)!)!;
    expect(bridge.data.get(BRIDGE_HEAD_KEY)).toBe(JSON.stringify({ v: 1, slot: 'a', n: head.n, sha256: nodeSha(doc) }));
    expect(head.n).toBeGreaterThanOrEqual(Math.ceil(20_000 / 1500));
    const chunks = Array.from({ length: head.n }, (_, i) => bridge.data.get(bridgeChunkKey('a', i))!);
    expect(bridgeChunkKey('a', 0)).toBe('tc.v1.a.0');
    expect(bridgeChunkKey('b', 12)).toBe('tc.v1.b.12');
    expect(chunks.join('')).toBe(doc);
    let cutInsidePair = 0;
    chunks.forEach((c, i) => {
      expect(c.length).toBeLessThanOrEqual(1500);
      expect(isLow(c.charCodeAt(0))).toBe(false);
      expect(isHigh(c.charCodeAt(c.length - 1))).toBe(false);
      if (i < chunks.length - 1 && c.length === 1499) cutInsidePair += 1;
    });
    expect(cutInsidePair).toBeGreaterThan(0); // the fixture really put a pair on a border
    expect(bridge.chunkKeys('a')).toHaveLength(head.n);
    expect(bridge.chunkKeys('b')).toHaveLength(0);

    expect(await store.read()).toBe(doc);
    // After an app restart (a new store over the same bridge) it is still there.
    expect(await new BridgeStore(bridge).read()).toBe(doc);
    expect(await new BridgeStore(bridge).load()).toEqual({ status: 'ok', document: doc });
  });

  it('each write goes to the inactive slot, then the head flips and the previous revision is blanked', async () => {
    const bridge = new FakeBridge();
    const store = new BridgeStore(bridge);
    const one = documentOf(4000, 'one');
    const two = documentOf(7000, 'two');
    const three = documentOf(1000, 'three');
    expect(await store.write(one)).toBe(true);
    expect(parseBridgeHead(bridge.data.get(BRIDGE_HEAD_KEY)!)!.slot).toBe('a');

    bridge.sets.length = 0;
    expect(await store.write(two)).toBe(true);
    expect(parseBridgeHead(bridge.data.get(BRIDGE_HEAD_KEY)!)!.slot).toBe('b');
    // Order on the bridge: every chunk of slot b, then the head, then the blanking of slot a.
    const order = bridge.sets.map(([k]) => k);
    const headAt = order.indexOf(BRIDGE_HEAD_KEY);
    expect(order.slice(0, headAt).every((k) => k.startsWith('tc.v1.b.'))).toBe(true);
    expect(order.slice(0, headAt)).toHaveLength(splitChunks(two).length);
    expect(order.slice(headAt + 1).every((k) => k.startsWith('tc.v1.a.'))).toBe(true);
    expect(bridge.sets.slice(headAt + 1).every(([, v]) => v === '')).toBe(true);
    expect(bridge.chunkKeys('a')).toHaveLength(0);
    expect(await store.read()).toBe(two);

    expect(await store.write(three)).toBe(true);
    expect(parseBridgeHead(bridge.data.get(BRIDGE_HEAD_KEY)!)!).toMatchObject({ slot: 'a', n: 1 });
    expect(bridge.chunkKeys('b')).toHaveLength(0);
    expect(await new BridgeStore(bridge).read()).toBe(three);
  });

  it('a store that has not read yet finds the head before its first write (it never writes over the active slot)', async () => {
    const bridge = new FakeBridge();
    const one = documentOf(3000, 'one');
    const two = documentOf(3000, 'two');
    expect(await new BridgeStore(bridge).write(one)).toBe(true);
    const fresh = new BridgeStore(bridge);
    // Fail the head flip: the active slot (a) must be untouched.
    bridge.sets.length = 0;
    bridge.gets.length = 0;
    bridge.onSet = (key) => (key === BRIDGE_HEAD_KEY ? 'reject' : null);
    expect(await fresh.write(two)).toBe(false);
    expect(bridge.gets[0]).toBe(BRIDGE_HEAD_KEY);
    expect(bridge.sets.filter(([k]) => k.startsWith('tc.v1.a.'))).toEqual([]);
    expect(bridge.sets.filter(([k]) => k.startsWith('tc.v1.b.'))).toHaveLength(splitChunks(two).length);
    bridge.onSet = () => null;
    expect(await new BridgeStore(bridge).read()).toBe(one);
  });

  describe('torn write: the previous revision stays readable', () => {
    const cases: Array<{ name: string; arm: (b: FakeBridge) => void }> = [
      { name: 'the bridge rejects the third chunk', arm: (b) => (b.onSet = (key) => (key === bridgeChunkKey('b', 2) ? 'reject' : null)) },
      { name: 'the bridge stops answering at the third chunk', arm: (b) => (b.onSet = (key) => (key === bridgeChunkKey('b', 2) ? 'hang' : null)) },
      { name: 'the bridge accepts a chunk but does not keep it', arm: (b) => (b.onSet = (key) => (key === bridgeChunkKey('b', 1) ? 'drop' : null)) },
      { name: 'the bridge rejects the head flip', arm: (b) => (b.onSet = (key) => (key === BRIDGE_HEAD_KEY ? 'reject' : null)) },
      { name: 'the bridge accepts the head flip but does not keep it', arm: (b) => (b.onSet = (key) => (key === BRIDGE_HEAD_KEY ? 'drop' : null)) },
      { name: 'the bridge throws synchronously', arm: (b) => (b.onSet = (key) => (key === bridgeChunkKey('b', 0) ? 'throw' : null)) },
      { name: 'reading back the new chunks fails', arm: (b) => (b.onGet = (key) => (key.startsWith('tc.v1.b.') ? 'reject' : null)) },
    ];
    for (const { name, arm } of cases) {
      it(name, async () => {
        const bridge = new FakeBridge();
        const store = new BridgeStore(bridge, { timeoutMs: 30 });
        const previous = documentOf(6000, 'previous');
        const next = documentOf(9000, 'next');
        expect(await store.write(previous)).toBe(true);
        const headBefore = bridge.data.get(BRIDGE_HEAD_KEY);

        arm(bridge);
        expect(await store.write(next)).toBe(false);
        bridge.onSet = () => null;
        bridge.onGet = () => null;

        expect(bridge.data.get(BRIDGE_HEAD_KEY)).toBe(headBefore);
        expect(await store.read()).toBe(previous);
        expect(await new BridgeStore(bridge).read()).toBe(previous); // and after a restart
        // The bridge works again: the next save succeeds and replaces it.
        expect(await store.write(next)).toBe(true);
        expect(await new BridgeStore(bridge).read()).toBe(next);
      });
    }

    it('a crash between the chunks and the head (the app is killed) leaves the previous revision', async () => {
      const bridge = new FakeBridge();
      const previous = documentOf(6000, 'previous');
      expect(await new BridgeStore(bridge).write(previous)).toBe(true);
      // The new revision's chunks are on the bridge, the head never flipped.
      splitChunks(documentOf(9000, 'next')).forEach((c, i) => bridge.data.set(bridgeChunkKey('b', i), c));
      expect(await new BridgeStore(bridge).read()).toBe(previous);
    });
  });

  describe('a saved value that does not match its head reads as null', () => {
    const saved = async (): Promise<{ bridge: FakeBridge; doc: string; n: number }> => {
      const bridge = new FakeBridge();
      const doc = documentOf(5000);
      expect(await new BridgeStore(bridge).write(doc)).toBe(true);
      return { bridge, doc, n: parseBridgeHead(bridge.data.get(BRIDGE_HEAD_KEY)!)!.n };
    };

    it('hash mismatch (one character changed, same length)', async () => {
      const { bridge } = await saved();
      const key = bridgeChunkKey('a', 1);
      const chunk = bridge.data.get(key)!;
      bridge.data.set(key, `${chunk.slice(0, 10)}X${chunk.slice(11)}`);
      const store = new BridgeStore(bridge);
      expect(await store.read()).toBeNull();
      expect(await store.load()).toEqual({ status: 'corrupt' });
    });

    it('hash mismatch (the head names another hash)', async () => {
      const { bridge, n } = await saved();
      bridge.data.set(BRIDGE_HEAD_KEY, JSON.stringify({ v: 1, slot: 'a', n, sha256: nodeSha('something else') }));
      expect(await new BridgeStore(bridge).read()).toBeNull();
    });

    it('count mismatch (a chunk is missing, or the head counts more or fewer chunks)', async () => {
      const a = await saved();
      a.bridge.data.delete(bridgeChunkKey('a', a.n - 1));
      expect(await new BridgeStore(a.bridge).read()).toBeNull();
      for (const n of [0, 1, 99]) {
        const b = await saved();
        b.bridge.data.set(BRIDGE_HEAD_KEY, JSON.stringify({ v: 1, slot: 'a', n: n === 1 ? b.n - 1 : n === 0 ? 0 : b.n + 1, sha256: nodeSha(b.doc) }));
        expect(await new BridgeStore(b.bridge).read(), `n case ${n}`).toBeNull();
      }
    });

    it('an over-long chunk, a head that points at the empty slot, and a head that is not a head', async () => {
      const a = await saved();
      a.bridge.data.set(bridgeChunkKey('a', 0), 'x'.repeat(1501));
      expect(await new BridgeStore(a.bridge).read()).toBeNull();
      const b = await saved();
      b.bridge.data.set(BRIDGE_HEAD_KEY, JSON.stringify({ v: 1, slot: 'b', n: b.n, sha256: nodeSha(b.doc) }));
      expect(await new BridgeStore(b.bridge).read()).toBeNull();
      for (const head of ['{', 'null', '[]', '"x"', '{"v":2,"slot":"a","n":1,"sha256":"' + 'a'.repeat(64) + '"}', '{"v":1,"slot":"c","n":1,"sha256":"' + 'a'.repeat(64) + '"}', '{"v":1,"slot":"a","n":-1,"sha256":"' + 'a'.repeat(64) + '"}', '{"v":1,"slot":"a","n":1.5,"sha256":"' + 'a'.repeat(64) + '"}', '{"v":1,"slot":"a","n":1,"sha256":"ABC"}', '{"v":1,"slot":"a","n":1,"sha256":"' + 'a'.repeat(64) + '","extra":1}', '{"v":1,"slot":"a","n":99999999,"sha256":"' + 'a'.repeat(64) + '"}']) {
        expect(parseBridgeHead(head), head).toBeNull();
        const c = await saved();
        c.bridge.data.set(BRIDGE_HEAD_KEY, head);
        const store = new BridgeStore(c.bridge);
        expect(await store.read(), head).toBeNull();
        expect((await store.load()).status).toBe('corrupt');
      }
    });

    it('after such a value the next save works and is readable again', async () => {
      const { bridge } = await saved();
      bridge.data.set(bridgeChunkKey('a', 0), 'tampered');
      const store = new BridgeStore(bridge);
      expect(await store.read()).toBeNull();
      const next = documentOf(3000, 'next');
      expect(await store.write(next)).toBe(true);
      expect(await new BridgeStore(bridge).read()).toBe(next);
    });
  });

  describe('a bridge that fails or never answers cannot hang or throw', () => {
    const within = async <T>(p: Promise<T>, ms: number): Promise<T> => {
      const started = Date.now();
      const v = await p;
      expect(Date.now() - started).toBeLessThan(ms);
      return v;
    };

    it('bridge timeout returns null (head never answers)', async () => {
      const bridge = new FakeBridge();
      expect(await new BridgeStore(bridge).write(documentOf(4000))).toBe(true);
      bridge.onGet = () => 'hang';
      const store = new BridgeStore(bridge, { timeoutMs: 25 });
      expect(await within(store.read(), 1000)).toBeNull();
      expect(await within(store.load(), 1000)).toEqual({ status: 'unavailable' });
    });

    it('bridge timeout returns null (a chunk never answers)', async () => {
      const bridge = new FakeBridge();
      expect(await new BridgeStore(bridge).write(documentOf(4000))).toBe(true);
      bridge.onGet = (key) => (key === bridgeChunkKey('a', 1) ? 'hang' : null);
      const store = new BridgeStore(bridge, { timeoutMs: 25 });
      expect(await within(store.read(), 1000)).toBeNull();
      expect(await store.load()).toEqual({ status: 'unavailable' });
    });

    it('a rejecting or throwing bridge returns null and false, never an exception', async () => {
      for (const fault of ['reject', 'throw'] as const) {
        const bridge = new FakeBridge();
        bridge.onGet = () => fault;
        bridge.onSet = () => fault;
        const store = new BridgeStore(bridge, { timeoutMs: 25 });
        expect(await store.read()).toBeNull();
        expect(await store.write('{"v":2}')).toBe(false);
        expect(await store.probe()).toBe(false);
        expect(await store.erase()).toBe(false);
        expect(await store.getPending()).toBeNull();
        expect(await store.setPending('{"kind":"checkout"}')).toBe(false);
        expect(await store.clearPending()).toBe(false);
      }
    });

    it('a dead bridge: write, probe and the pending accessors all give up within their timeouts', async () => {
      const bridge = new FakeBridge();
      bridge.onGet = () => 'hang';
      bridge.onSet = () => 'hang';
      const store = new BridgeStore(bridge, { timeoutMs: 20 });
      expect(await within(store.write(documentOf(4000)), 1000)).toBe(false);
      expect(await within(store.probe(), 1000)).toBe(false);
      expect(await within(store.getPending(), 1000)).toBeNull();
      expect(await within(store.setPending('{"a":1}'), 1000)).toBe(false);
      expect(await within(store.clearPending(), 1000)).toBe(false);
      expect(await within(store.erase(), 2000)).toBe(false);
    });

    it('an unreadable head before the first write means no write at all (nothing is overwritten blind)', async () => {
      const bridge = new FakeBridge();
      bridge.onGet = (key) => (key === BRIDGE_HEAD_KEY ? 'reject' : null);
      expect(await new BridgeStore(bridge, { timeoutMs: 20 }).write('{"v":2}')).toBe(false);
      expect(bridge.sets).toEqual([]);
    });

    it('a value that is not a string counts as a bridge error', async () => {
      const bridge = new FakeBridge();
      const store = new BridgeStore({ get: () => Promise.resolve(undefined as unknown as string), set: (k, v) => bridge.set(k, v) });
      expect(await store.read()).toBeNull();
      expect((await store.load()).status).toBe('unavailable');
      expect(await store.probe()).toBe(false);
    });

    it('a document over the size bound is refused', async () => {
      const bridge = new FakeBridge();
      expect(await new BridgeStore(bridge).write('a'.repeat(2_000_001))).toBe(false);
      expect(bridge.sets).toEqual([]);
    });
  });

  it('probe: true only when a fresh value really reads back; the reported boolean is not what decides', async () => {
    const ok = new FakeBridge();
    expect(await new BridgeStore(ok).probe()).toBe(true);
    expect(ok.sets[0]![0]).toBe(BRIDGE_PROBE_KEY);
    expect(ok.data.has(BRIDGE_PROBE_KEY)).toBe(false); // emptied afterwards
    const second = new BridgeStore(ok);
    expect(await second.probe()).toBe(true);
    expect(ok.sets.filter(([k, v]) => k === BRIDGE_PROBE_KEY && v !== '').map(([, v]) => v).length).toBe(2);

    const dropped = new FakeBridge();
    dropped.onSet = () => 'drop';
    expect(await new BridgeStore(dropped).probe()).toBe(false);

    const stale = new FakeBridge();
    stale.data.set(BRIDGE_PROBE_KEY, 'an older probe');
    stale.onSet = () => 'drop';
    expect(await new BridgeStore(stale).probe()).toBe(false);

    // The SDK reports false when the host answers nothing: the value is there, so storage works.
    const silent = new FakeBridge();
    silent.setAnswer = false;
    const store = new BridgeStore(silent);
    expect(await store.probe()).toBe(true);
    expect(await store.write('{"v":2,"x":1}')).toBe(true);
    expect(await store.read()).toBe('{"v":2,"x":1}');
  });

  it('erase removes the head, both slots and the pending handoff', async () => {
    const bridge = new FakeBridge();
    const store = new BridgeStore(bridge);
    expect(await store.write(documentOf(5000, 'one'))).toBe(true);
    expect(await store.write(documentOf(8000, 'two'))).toBe(true);
    // Left-overs in the inactive slot (a blanking that failed earlier) are swept too.
    bridge.data.set(bridgeChunkKey('a', 0), 'left over');
    bridge.data.set(bridgeChunkKey('a', 1), 'left over');
    expect(await store.setPending('{"kind":"etherfi"}')).toBe(true);
    expect(await store.erase()).toBe(true);
    expect([...bridge.data.keys()]).toEqual([]);
    expect(await store.load()).toEqual({ status: 'empty' });
    expect(await store.getPending()).toBeNull();
    // And it can be used again afterwards.
    expect(await store.write('{"v":2}')).toBe(true);
    expect(await new BridgeStore(bridge).read()).toBe('{"v":2}');
  });

  it('a host that does not keep an empty value: erase and clear still take effect (a marker is written instead)', async () => {
    const bridge = new FakeBridge();
    bridge.ignoresEmpty = true;
    const store = new BridgeStore(bridge);
    const doc = documentOf(4000);
    expect(await store.write(doc)).toBe(true);
    expect(await store.setPending('{"kind":"checkout"}')).toBe(true);
    expect(await store.clearPending()).toBe(true);
    expect(await store.getPending()).toBeNull();
    expect(await store.read()).toBe(doc);
    expect(await store.erase()).toBe(true);
    expect(await store.read()).toBeNull();
    const fresh = new BridgeStore(bridge);
    expect(await fresh.load()).toEqual({ status: 'empty' });
    expect(await fresh.getPending()).toBeNull();
    expect([...bridge.data.values()].some((v) => v.includes('"tag"'))).toBe(false); // no document text is left
    expect(await fresh.write(doc)).toBe(true);
    expect(await new BridgeStore(bridge).read()).toBe(doc);
  });

  it('writes and reads are serialised: overlapping calls end in a consistent, readable state', async () => {
    const bridge = new FakeBridge();
    const store = new BridgeStore(bridge);
    const docs = [documentOf(3000, 'a'), documentOf(9000, 'b'), documentOf(1600, 'c')];
    const results = await Promise.all([store.write(docs[0]!), store.read(), store.write(docs[1]!), store.read(), store.write(docs[2]!), store.read()]);
    expect(results).toEqual([true, docs[0], true, docs[1], true, docs[2]]);
    expect(await new BridgeStore(bridge).read()).toBe(docs[2]);
  });
});

describe('BridgeStore: the pending handoff', () => {
  it('set, get and clear one small JSON string under tc.v1.pending', async () => {
    const bridge = new FakeBridge();
    const store = new BridgeStore(bridge);
    expect(await store.getPending()).toBeNull();
    const pending = JSON.stringify({ kind: 'etherfi', handoffId: 'h_1', matchCode: 'K7Q2MX', expiresAtIso: '2026-12-01T10:10:00.000Z' });
    expect(await store.setPending(pending)).toBe(true);
    expect(bridge.data.get(BRIDGE_PENDING_KEY)).toBe(pending);
    expect(BRIDGE_PENDING_KEY).toBe('tc.v1.pending');
    expect(await store.getPending()).toBe(pending);
    expect(await new BridgeStore(bridge).getPending()).toBe(pending); // after a restart
    const other = JSON.stringify({ kind: 'checkout', sessionId: 'cs_test_1' });
    expect(await store.setPending(other)).toBe(true);
    expect(await store.getPending()).toBe(other);
    expect(await store.clearPending()).toBe(true);
    expect(await store.getPending()).toBeNull();
    expect(bridge.data.has(BRIDGE_PENDING_KEY)).toBe(false);
    expect(await store.clearPending()).toBe(true); // clearing nothing is fine
  });

  it('at most 4,000 characters, and it must be JSON', async () => {
    const bridge = new FakeBridge();
    const store = new BridgeStore(bridge);
    expect(BRIDGE_PENDING_MAX_CHARS).toBe(4000);
    const atLimit = JSON.stringify({ s: 'a'.repeat(4000 - 8) });
    expect(atLimit).toHaveLength(4000);
    expect(await store.setPending(atLimit)).toBe(true);
    expect(await store.getPending()).toBe(atLimit);
    const over = JSON.stringify({ s: 'a'.repeat(4000 - 7) });
    expect(over).toHaveLength(4001);
    expect(await store.setPending(over)).toBe(false);
    expect(await store.getPending()).toBe(atLimit); // unchanged
    for (const bad of ['', 'not json', '{', undefined as unknown as string, 42 as unknown as string]) expect(await store.setPending(bad)).toBe(false);
    expect(await store.getPending()).toBe(atLimit);
    // A value on the bridge that is not JSON, or too long, reads as none.
    bridge.data.set(BRIDGE_PENDING_KEY, 'garbage');
    expect(await store.getPending()).toBeNull();
    bridge.data.set(BRIDGE_PENDING_KEY, JSON.stringify('a'.repeat(4100)));
    expect(await store.getPending()).toBeNull();
  });

  it('is independent of the document, and a save that does not read back answers false', async () => {
    const bridge = new FakeBridge();
    const store = new BridgeStore(bridge);
    const doc = documentOf(4000);
    expect(await store.write(doc)).toBe(true);
    expect(await store.setPending('{"kind":"checkout"}')).toBe(true);
    expect(await store.write(documentOf(4000, 'y'))).toBe(true);
    expect(await store.getPending()).toBe('{"kind":"checkout"}');
    expect(await store.clearPending()).toBe(true);
    expect(await store.read()).toBe(documentOf(4000, 'y'));
    bridge.onSet = (key) => (key === BRIDGE_PENDING_KEY ? 'drop' : null);
    expect(await store.setPending('{"kind":"portal"}')).toBe(false);
  });
});

describe('BridgeDocumentStore under the app persistence', () => {
  const emptyApp = (): SavedApp => ({ v: 1, onboarding: { source: 'demo', chain: null, skipped: false }, setup: null, cash: [], saved: [] });
  const timers = (): { setTimer: (fn: () => void) => unknown; clearTimer: () => void; fire: () => void; pending: () => boolean } => {
    let queued: (() => void) | null = null;
    return {
      setTimer: (fn) => {
        queued = fn;
        return 1;
      },
      clearTimer: () => {
        queued = null;
      },
      fire: () => {
        const f = queued;
        queued = null;
        f?.();
      },
      pending: () => queued !== null,
    };
  };

  it('open: nothing saved or an unreadable value starts fresh and can save; a bridge that does not answer is memory only', async () => {
    const empty = new FakeBridge();
    expect(await new BridgeDocumentStore(new BridgeStore(empty)).open()).toEqual({ status: 'ready', plaintext: null });

    const saved = new FakeBridge();
    expect(await new BridgeStore(saved).write('{"v":2,"app":null}')).toBe(true);
    expect(await new BridgeDocumentStore(new BridgeStore(saved)).open()).toEqual({ status: 'ready', plaintext: '{"v":2,"app":null}' });

    saved.data.set(bridgeChunkKey('a', 0), 'tampered');
    expect(await new BridgeDocumentStore(new BridgeStore(saved)).open()).toEqual({ status: 'ready', plaintext: null });

    const dead = new FakeBridge();
    dead.onGet = () => 'hang';
    expect(await new BridgeDocumentStore(new BridgeStore(dead, { timeoutMs: 20 })).open()).toEqual({ status: 'memory-only', plaintext: null });
  });

  it('debounced save, restore on the next launch, and clear: the same semantics as on the website, stored as plain JSON', async () => {
    const bridge = new FakeBridge();
    const t = timers();
    const first = new AppPersistence(new BridgeDocumentStore(new BridgeStore(bridge)), emptyApp, t);
    const loaded = await first.load();
    expect(loaded.app).toBeNull();
    expect(first.memoryOnly).toBe(false);

    // Debounced: schedule() queues one write and nothing is on the bridge until the timer fires or flush() runs.
    first.schedule();
    first.schedule();
    expect(t.pending()).toBe(true);
    expect(bridge.data.has(BRIDGE_HEAD_KEY)).toBe(false);
    await first.flush();
    expect(bridge.data.has(BRIDGE_HEAD_KEY)).toBe(true);

    expect(await first.setNote('Saving for a bike 🚲')).toBe('saved');
    expect(await first.setByok({ provider: 'openai', key: `sk-${'a'.repeat(48)}` })).toBe(true);

    // On the bridge it is the plain JSON document (no envelope, no ciphertext).
    const text = (await new BridgeStore(bridge).read())!;
    const doc = JSON.parse(text) as { v: number; note: string; app: SavedApp; byok: { provider: string } };
    expect(doc.v).toBe(2);
    expect(doc.note).toBe('Saving for a bike 🚲');
    expect(doc.app.onboarding).toEqual({ source: 'demo', chain: null, skipped: false });
    expect(doc.byok.provider).toBe('openai');
    expect(text).not.toMatch(/"iv"|"ct"/);

    // Next launch.
    const second = new AppPersistence(new BridgeDocumentStore(new BridgeStore(bridge)), emptyApp, timers());
    const again = await second.load();
    expect(again.app?.onboarding).toEqual({ source: 'demo', chain: null, skipped: false });
    expect(again.note).toBe('Saving for a bike 🚲');
    expect(second.note()).toBe('Saving for a bike 🚲');
    expect(second.byok()?.provider).toBe('openai');

    // Reset app data.
    await second.clear();
    expect([...bridge.data.keys()]).toEqual([]);
    const third = new AppPersistence(new BridgeDocumentStore(new BridgeStore(bridge)), emptyApp, timers());
    expect((await third.load()).app).toBeNull();
    expect(third.note()).toBeNull();
    expect(third.byok()).toBeNull();
  });

  it('a failed bridge write is reported like a failed save (the last durable value is kept)', async () => {
    const bridge = new FakeBridge();
    const p = new AppPersistence(new BridgeDocumentStore(new BridgeStore(bridge, { timeoutMs: 20 })), emptyApp, timers());
    await p.load();
    expect(await p.setNote('first')).toBe('saved');
    bridge.onSet = (key) => (key === BRIDGE_HEAD_KEY ? 'reject' : null);
    expect(await p.setNote('second')).toBe('failed');
    expect(p.note()).toBe('first');
    bridge.onSet = () => null;
    const next = new AppPersistence(new BridgeDocumentStore(new BridgeStore(bridge)), emptyApp, timers());
    expect((await next.load()).note).toBe('first');
  });

  it('a bridge that does not answer at start: memory only, and nothing is ever written over the unread document', async () => {
    const bridge = new FakeBridge();
    expect(await new BridgeStore(bridge).write('{"v":2,"app":null,"connection":null,"byok":null,"exchange":null,"note":"kept"}')).toBe(true);
    const before = new Map(bridge.data);
    bridge.onGet = () => 'hang';
    const p = new AppPersistence(new BridgeDocumentStore(new BridgeStore(bridge, { timeoutMs: 20 })), emptyApp, timers());
    const loaded = await p.load();
    expect(loaded.note).toBeUndefined();
    expect(p.memoryOnly).toBe(true);
    bridge.onGet = () => null;
    bridge.sets.length = 0;
    p.schedule();
    await p.flush();
    expect(await p.setNote('new')).toBe('memory-only');
    expect(bridge.sets).toEqual([]);
    expect(new Map(bridge.data)).toEqual(before);
  });

  it('erase also erases the browser store that was the fallback, and survives it throwing', async () => {
    const bridge = new FakeBridge();
    let erased = 0;
    const browser: DocumentStore = {
      open: async () => ({ status: 'ready', plaintext: null }),
      write: async () => true,
      erase: async () => {
        erased += 1;
      },
    };
    const store = new BridgeDocumentStore(new BridgeStore(bridge), browser);
    expect(await store.write('{"v":2}')).toBe(true);
    await store.erase();
    expect(erased).toBe(1);
    expect([...bridge.data.keys()]).toEqual([]);
    const throwing = new BridgeDocumentStore(new BridgeStore(bridge), { ...browser, erase: () => Promise.reject(new Error('blocked')) });
    await expect(throwing.erase()).resolves.toBeUndefined();
  });
});
