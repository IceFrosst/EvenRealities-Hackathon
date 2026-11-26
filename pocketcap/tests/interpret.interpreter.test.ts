import { describe, expect, it, vi } from 'vitest';
import {
  BYOK_INTERPRET_ENABLED, MAX_TRANSCRIPT_CHARS, createLocalOnlyInterpreter, createModelValidatedInterpreter, selectInterpreter,
  type InterpretRequest, type ModelClient,
} from '../src/interpret/index.ts';

const req = (transcript: string, locale: InterpretRequest['locale'] = 'en'): InterpretRequest => ({
  transcript, locale, requestId: 'r1', nowIso: '2026-11-25T12:00:00Z', userCategoryCorrections: [],
});

describe('interpreter selection and kill-switch', () => {
  it('kill-switch defaults to true; the model interpreter is chosen iff a BYOK credential is set (and a client exists)', () => {
    expect(BYOK_INTERPRET_ENABLED).toBe(true);
    const client = vi.fn<ModelClient>();
    expect(selectInterpreter({ client }).mode).toBe('LOCAL_ONLY'); // no credential
    expect(selectInterpreter({ hasByokCredential: false, client }).mode).toBe('LOCAL_ONLY');
    expect(selectInterpreter({ hasByokCredential: true }).mode).toBe('LOCAL_ONLY'); // no client
    expect(selectInterpreter({ hasByokCredential: true, client }).mode).toBe('MODEL_VALIDATED');
    expect(selectInterpreter({ hasByokCredential: true, client, enabled: false }).mode).toBe('LOCAL_ONLY'); // kill-switch
    expect(client).not.toHaveBeenCalled();
  });
});

describe('LocalOnly interpreter (hardened Arm A)', () => {
  const local = createLocalOnlyInterpreter();
  it('resolves exact utterances without any network (fetch is never touched)', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const o = await local.interpret(req('groceries 18.50 euros'));
    expect(o.kind === 'INTENT' && o.intent).toMatchObject({ amountCents: 1850, categoryId: 'groceries' });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it.each<[InterpretRequest['locale'], string]>([
    ['bn', 'দুটো কফি প্রতিটা ৩ ইউরো'], ['zh', '晚饭六块五'], ['zh', '晚饭6块5'], ['en', 'coffee 3 euros each'],
    ['en', 'lunch 20 euros plus tip'], ['fr', 'deux cafés 3 euros chacun'],
  ])('%s "%s" -> CLARIFY', async (loc, t) => {
    expect((await local.interpret(req(t, loc))).kind).toBe('CLARIFY');
  });
});

describe('model-validated interpreter (injected client only)', () => {
  const local = createLocalOnlyInterpreter();
  const good = { action: 'RESOLVE', amountCents: 500, categoryId: 'dining', amountSpan: '5 euros' };

  it('sends only the egress DTO to the client', async () => {
    const client = vi.fn<ModelClient>().mockResolvedValue(good);
    const m = createModelValidatedInterpreter({ client, fallback: local });
    const o = await m.interpret({ ...req('coffee 5 euros'), ...({ snapshot: { balance: 1 } } as object) } as InterpretRequest);
    expect(o.kind).toBe('INTENT');
    const dto = client.mock.calls[0]![0];
    expect(Object.keys(dto).sort()).toEqual(['allowedCategoryIds', 'locale', 'transcript', 'userCategoryCorrections']);
  });

  it('fails closed to CLARIFY when the model answers but validation fails (no fallback to local)', async () => {
    // The local parser WOULD resolve "coffee 5 euros"; a bad model answer must not be rescued by it.
    const client = vi.fn<ModelClient>().mockResolvedValue({ ...good, amountCents: 900, amountSpan: '9 euros' });
    const fallback = { mode: 'LOCAL_ONLY' as const, interpret: vi.fn(local.interpret) };
    const o = await createModelValidatedInterpreter({ client, fallback }).interpret(req('coffee 5 euros'));
    expect(o).toMatchObject({ kind: 'CLARIFY', reason: 'UNGROUNDED_AMOUNT' });
    expect(fallback.interpret).not.toHaveBeenCalled();
  });

  it('falls back to LocalOnly on transport error and on timeout only', async () => {
    const fail = vi.fn<ModelClient>().mockRejectedValue(new Error('offline'));
    const a = await createModelValidatedInterpreter({ client: fail, fallback: local }).interpret(req('coffee 5 euros'));
    expect(a).toMatchObject({ kind: 'INTENT', source: 'LOCAL_ONLY' });
    const hang = vi.fn<ModelClient>().mockImplementation(() => new Promise(() => {}));
    const b = await createModelValidatedInterpreter({ client: hang, fallback: local, timeoutMs: 20 }).interpret(req('coffee 5 euros'));
    expect(b).toMatchObject({ kind: 'INTENT', source: 'LOCAL_ONLY' });
  });

  it('never calls the client for an over-long transcript', async () => {
    const client = vi.fn<ModelClient>();
    const o = await createModelValidatedInterpreter({ client, fallback: local }).interpret(req('a'.repeat(MAX_TRANSCRIPT_CHARS + 1)));
    expect(o).toMatchObject({ kind: 'CLARIFY', reason: 'TRANSCRIPT_TOO_LONG' });
    expect(client).not.toHaveBeenCalled();
  });
});

describe('model-validated interpreter: unsupported locale', () => {
  it('maps LOCALE_UNSUPPORTED to UNSUPPORTED_LOCALE and never calls the client', async () => {
    const client = vi.fn<ModelClient>();
    const m = createModelValidatedInterpreter({ client, fallback: createLocalOnlyInterpreter() });
    const o = await m.interpret(req('coffee 5 euros', 'xx' as InterpretRequest['locale']));
    expect(o).toMatchObject({ kind: 'CLARIFY', reason: 'UNSUPPORTED_LOCALE' });
    expect(client).not.toHaveBeenCalled();
  });
});
