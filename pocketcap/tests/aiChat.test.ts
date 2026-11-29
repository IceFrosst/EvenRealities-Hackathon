import { describe, it, expect, vi } from 'vitest';
import { ChatSession, safeChatText, type ChatContext } from '../src/app/aiChat.ts';
const context = (): ChatContext => ({ homeCurrency: 'EUR', asOf: '2026-01-01T00:00:00.000Z', coverage: { from: '2026-01-01', to: '2026-01-01', source: 'sample', missing: ['payday'], truncated: false }, balances: { balanceMinor: 1000, cashMinor: null }, spending: [], goals: [], bills: [], payday: null, limits: [], note: 'Private note' });
const key = { provider: 'openai' as const, key: 'sk-test-fixture-only' };
const hosted = { provider: 'openrouter' as const, hosted: true as const };
const reply = (provider = 'openai') => new Response(JSON.stringify({ version: 1, provider, advisoryOnly: true, text: '<b>Information only</b>' }));
describe('session chat transport (mock only)', () => {
  it('accepts normal words, rejects key patterns, and notifies subscribers', () => {
    for (const ok of ['Is a risk-free goal realistic?', 'Whisk-Bakery', 'desk_top']) expect(safeChatText(ok, 2000)).toBe(true);
    for (const bad of ['sk-proj-1234567890abcdef', 'sk_live_1234567890abcdef']) expect(safeChatText(bad, 2000)).toBe(false);
    const chat = new ChatSession(vi.fn(async () => reply())); const fn = vi.fn();
    const off = chat.subscribe(fn);
    chat.configure(true, key); expect(fn).toHaveBeenCalledTimes(1);
    chat.configure(true, key); expect(fn).toHaveBeenCalledTimes(1);
    off(); chat.configure(false, key); expect(fn).toHaveBeenCalledTimes(1);
  });
  it('requires capability, saved key or hosted auth, and explicit consent before egress', async () => {
    const fetcher = vi.fn(async () => reply()); const chat = new ChatSession(fetcher);
    chat.configure(false, key); chat.consent();
    await expect(chat.send('Question', context())).rejects.toThrow();
    chat.configure(true, null); chat.consent();
    await expect(chat.send('Question', context())).rejects.toThrow();
    chat.configure(true, key);
    await expect(chat.send('Question', context())).rejects.toThrow();
    chat.configure(true, hosted);
    await expect(chat.send('Question', context())).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('projects allowlisted fields and excludes note unless opted in', async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => reply());
    const chat = new ChatSession(fetcher); chat.configure(true, key); chat.consent();
    const data = { ...context(), accountId: 'must-not-relay' };
    expect(await chat.send('Question', data)).toBe('<b>Information only</b>');
    const body = JSON.parse(fetcher.mock.calls[0]![1].body as string);
    expect(body.context.note).toBe(''); expect(body.context.coverage.missing).toContain('note');
    expect(JSON.stringify(body)).not.toContain('must-not-relay'); expect(JSON.stringify(body)).not.toContain(key.key);
    chat.revoke(); chat.consent(true); await chat.send('Question', context());
    expect(JSON.parse(fetcher.mock.calls[1]![1].body as string).context.note).toBe('Private note');
  });
  it('supports hosted sample-only OpenRouter auth, refuses live context, omits note, and revokes on mode switch', async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => reply('openrouter'));
    const chat = new ChatSession(fetcher);
    chat.configure(true, hosted);
    expect(chat.available).toBe(true);
    expect(chat.mode).toBe('hosted');
    expect(chat.activeProvider).toBe('openrouter');
    chat.consent(true);
    // Live context must never leave the device on hosted mode.
    const liveCtx: ChatContext = { ...context(), coverage: { ...context().coverage, source: 'live' } };
    await expect(chat.send('Question', liveCtx)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    // Sample context succeeds without BYOK headers and never includes the personal note.
    expect(await chat.send('Question', context())).toBe('<b>Information only</b>');
    const init = fetcher.mock.calls[0]![1];
    const headers = init.headers as Record<string, string>;
    expect('x-user-ai-provider' in headers).toBe(false);
    expect('x-user-ai-key' in headers).toBe(false);
    expect(JSON.parse(init.body as string)).toMatchObject({
      provider: 'openrouter',
      consent: { granted: true, provider: 'openrouter' },
      context: { note: '' },
    });
    chat.configure(true, { provider: 'openrouter', key: 'sk-or-fixture' });
    expect(chat.mode).toBe('byok');
    expect(chat.consented).toBe(false);
    expect(chat.messages).toEqual([]);
  });
  it.each(['revoke', 'replace', 'capability', 'mode'] as const)('aborts and ignores pending reply on %s', async change => {
    let resolve!: (r: Response) => void;
    const fetcher = vi.fn((_url: string, _init: RequestInit) => new Promise<Response>(r => { resolve = r; }));
    const chat = new ChatSession(fetcher); chat.configure(true, key); chat.consent();
    const pending = chat.send('Question', context());
    if (change === 'revoke') chat.revoke();
    if (change === 'replace') chat.configure(true, { ...key, key: 'sk-replacement-fixture' });
    if (change === 'capability') chat.configure(false, key);
    if (change === 'mode') chat.configure(true, hosted);
    expect(fetcher.mock.calls[0]![1].signal?.aborted).toBe(true);
    resolve(reply()); expect(await pending).toBeNull(); expect(chat.messages).toEqual([]); expect(chat.consented).toBe(false);
  });
  it('rejects unsafe financial text, invalid dates and fractional money before egress', async () => {
    const fetcher = vi.fn(async () => reply()); const chat = new ChatSession(fetcher);
    chat.configure(true, key); chat.consent();
    const bad = context(); bad.spending = [{ date: '2026-01-01', merchant: 'sk-secret-fixture', category: 'Food', amountMinor: 100 }];
    await expect(chat.send('Question', bad)).rejects.toThrow('not safe');
    const badDate = context(); badDate.coverage.from = '2026-02-30';
    await expect(chat.send('Question', badDate)).rejects.toThrow('not safe');
    const badMoney = context(); badMoney.balances.balanceMinor = 1.5;
    await expect(chat.send('Question', badMoney)).rejects.toThrow('not safe');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('maps saved Claude credentials to the reviewed anthropic contract', async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify({ version: 1, provider: 'anthropic', advisoryOnly: true, text: 'Information' })));
    const chat = new ChatSession(fetcher); chat.configure(true, { provider: 'claude', key: 'sk-ant-fixture' }); chat.consent();
    await chat.send('Question', context());
    expect(JSON.parse(fetcher.mock.calls[0]![1].body as string).provider).toBe('anthropic');
    expect(fetcher.mock.calls[0]![1].headers).toMatchObject({ 'x-user-ai-provider': 'anthropic' });
  });
  it('uses generic errors without upstream details', async () => {
    const chat = new ChatSession(async () => new Response('sensitive upstream failure', { status: 502 }));
    chat.configure(true, key); chat.consent();
    await expect(chat.send('Question', context())).rejects.toThrow('Chat unavailable. Please try again later.');
  });
});
