import { describe, expect, it, vi } from 'vitest';
import { BFF_MAX_STT_BYTES, createSttClient, type BffTransport } from '../src/bff/index.ts';
import type { BffFetch } from '../src/bff/explainService.ts';
import { MAX_STT_PCM_BYTES, STT_UPSTREAMS, handleStt, wrapPcmAsWav } from '../src/bff/stt.ts';
import { createBffServer } from '../src/bff/server.ts';

const ENV = { POCKETCAP_STT_ENABLED: '1', POCKETCAP_STT_PROVIDER: 'openai', OPENAI_API_KEY: 'test-openai-key' };
const pcm = (n = 3200) => new Uint8Array(n).fill(1);
const ok = () => new Response(JSON.stringify({ text: ' coffee twelve euros ' }));

describe('M5 STT adapter', () => {
  it('wraps PCM into a valid mono 16 kHz 16-bit WAV', () => {
    const wav = wrapPcmAsWav(pcm(3200));
    const dv = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(wav.subarray(8, 12))).toBe('WAVE');
    expect(dv.getUint16(22, true)).toBe(1);
    expect(dv.getUint32(24, true)).toBe(16000);
    expect(dv.getUint16(34, true)).toBe(16);
    expect(dv.getUint32(40, true)).toBe(3200);
    expect(wav.byteLength).toBe(3244);
    expect(BFF_MAX_STT_BYTES).toBe(MAX_STT_PCM_BYTES);
  });

  it('sends only to the fixed provider with consent; keyless/disabled/no-consent make zero calls', async () => {
    const f = vi.fn<BffFetch>(async () => ok());
    const r = await handleStt(pcm(), 'granted', { env: ENV, fetch: f });
    expect(r).toEqual({ status: 200, body: { transcript: 'coffee twelve euros' } });
    expect(f.mock.calls[0]![0]).toBe(STT_UPSTREAMS.openai);
    expect(f.mock.calls[0]![1].body).toBeInstanceOf(FormData);

    const g = vi.fn<BffFetch>();
    expect((await handleStt(pcm(), undefined, { env: ENV, fetch: g })).status).toBe(403);
    expect((await handleStt(pcm(), 'granted', { env: {}, fetch: g })).status).toBe(503);
    expect((await handleStt(pcm(), 'granted', { env: { ...ENV, POCKETCAP_STT_ENABLED: '0' }, fetch: g })).status).toBe(503);
    expect((await handleStt(pcm(), 'granted', { env: { ...ENV, POCKETCAP_STT_PROVIDER: 'evil' }, fetch: g })).status).toBe(503);
    expect(g).not.toHaveBeenCalled();
  });

  it('rejects empty, short, odd, oversize PCM without a call', async () => {
    const g = vi.fn<BffFetch>();
    for (const n of [0, 100, 3201, MAX_STT_PCM_BYTES + 2]) {
      expect((await handleStt(pcm(n), 'granted', { env: ENV, fetch: g })).status).toBe(400);
    }
    expect(g).not.toHaveBeenCalled();
  });

  it('times out and cancels', async () => {
    const hang: BffFetch = (_u, i) => new Promise((_a, rej) => i.signal!.addEventListener('abort', () => rej(new Error('x'))));
    expect((await handleStt(pcm(), 'granted', { env: ENV, fetch: hang, timeoutMs: 20 })).status).toBe(504);
    const c = new AbortController();
    const p = handleStt(pcm(), 'granted', { env: ENV, fetch: hang, timeoutMs: 5000 }, c.signal);
    c.abort();
    expect((await p).status).toBe(504);
  });

  it('client requires per-clip consent before any transport call', async () => {
    const post = vi.fn(async () => ({ status: 200, body: { transcript: 'hi' } }));
    const client = createSttClient({ post } as unknown as BffTransport);
    const signal = new AbortController().signal;
    await expect(client.transcribe(pcm(), { signal, consent: false })).rejects.toThrow();
    await expect(client.transcribe(pcm(BFF_MAX_STT_BYTES + 2), { signal, consent: true })).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
    await expect(client.transcribe(pcm(), { signal, consent: true })).resolves.toEqual({ transcript: 'hi' });
  });
});

describe('M5 loopback server', () => {
  it('refuses non-loopback binding and has no CORS; rejects foreign Host/Origin', async () => {
    expect(() => createBffServer({ env: {}, host: '0.0.0.0' as never })).toThrow();
    const f = vi.fn<BffFetch>();
    const server = createBffServer({ env: {}, fetch: f });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as { port: number }).port;
    try {
      const base = `http://127.0.0.1:${port}`;
      const a = await fetch(`${base}/v1/explain`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
      expect(a.status).toBe(403);
      expect(a.headers.get('access-control-allow-origin')).toBeNull();
      const b = await fetch(`${base}/v1/explain`, { method: 'GET' });
      expect(b.status).toBe(405);
      const c = await fetch(`${base}/v1/stt`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: pcm() });
      expect(c.status).toBe(403);
      expect(f).not.toHaveBeenCalled();
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
