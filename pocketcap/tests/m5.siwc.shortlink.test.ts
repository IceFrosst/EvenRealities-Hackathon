/** The short loopback address forwards to the sign-in link, lives only as long as the attempt, and never logs the link. */
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ConfigStore } from '../scripts/siwc/config.ts';
import { createRuntime } from '../scripts/siwc/runtime.ts';
import { SignIn } from '../scripts/siwc/signin.ts';

const freePort = () => new Promise<number>(r => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
const get = (port: number, path: string) => new Promise<{ status: number; location?: string }>((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path }, res => { res.resume(); res.on('end', () => resolve({ status: res.statusCode ?? 0, location: res.headers.location })); }).on('error', reject);
});

describe('short sign-in address', () => {
  it('forwards GET / to the authorization URL, 404s anything else, is never logged with the link, and closes with the attempt', async () => {
    const port = await freePort(), shortPort = await freePort();
    const logs: string[] = [];
    const config = new ConfigStore(mkdtempSync(join(tmpdir(), 'siwc-short-')));
    const rt = createRuntime({ callbackPort: port, log: l => logs.push(l), fetcher: vi.fn<typeof fetch>(async () => { throw new Error('no network'); }), config });
    const si = new SignIn({ sessions: rt.sessions, config, port, log: l => logs.push(l), ttlMs: 60_000, heartbeatMs: 60_000, shortPort });
    const started = await si.start();
    const r = await get(shortPort, '/');
    expect(r.status).toBe(302);
    expect(r.location).toBe(started.url);
    expect(r.location!.startsWith('https://auth.openai.com/api/accounts/authorize?')).toBe(true);
    expect((await get(shortPort, '/anything-else')).status).toBe(404);
    const text = logs.join('\n');
    expect(text).toContain(`http://127.0.0.1:${shortPort}/`);
    expect(text).not.toContain(started.url);
    expect(text).not.toMatch(/state=|nonce=|code_challenge/);
    si.cancel();
    await started.done;
    await expect(get(shortPort, '/')).rejects.toThrow();
  });
  it('a busy short port never blocks the sign-in (falls back to the link file)', async () => {
    const port = await freePort(), shortPort = await freePort();
    const blocker = http.createServer().listen(shortPort, '127.0.0.1');
    await new Promise(r => blocker.once('listening', r));
    const logs: string[] = [];
    const config = new ConfigStore(mkdtempSync(join(tmpdir(), 'siwc-short-')));
    const rt = createRuntime({ callbackPort: port, log: l => logs.push(l), fetcher: vi.fn<typeof fetch>(async () => { throw new Error('no network'); }), config });
    const si = new SignIn({ sessions: rt.sessions, config, port, log: l => logs.push(l), ttlMs: 60_000, heartbeatMs: 60_000, shortPort });
    const started = await si.start();
    expect(logs.join('\n')).not.toContain('>>> Open this address');
    expect(logs.join('\n')).toContain('siwc-link.txt');
    si.cancel(); await started.done; blocker.close();
  });
});
