/**
 * M9: pending session holds on the phone (Spending area, Remove action), the Demo-page wiring, and the
 * architecture rules (pure session folder; checkout and engine know nothing about it).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PhoneController, SessionPhonePort } from '../src/phone/index.ts';
import { deriveSafeToSpend } from '../src/phone/derive.ts';
import { SyntheticSessionState } from '../src/shell/index.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');
const files = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
const HOLD = { id: 'session-hold:p1', label: 'Trip', amountCents: 4500, currency: 'EUR', createdAtIso: '2026-11-24T18:05:00Z' } as const;

describe('phone: pending session holds are visible and removable', () => {
  it('readData lists them (label, amount) and omits the field when there are none', async () => {
    const state = new SyntheticSessionState();
    const port = new SessionPhonePort(state);
    const none = await port.readData();
    expect(none.ok && none.data.sessionHolds).toBeUndefined();
    state.addSessionHold(HOLD);
    const some = await port.readData();
    expect(some.ok && some.data.sessionHolds).toEqual([{ id: 'session-hold:p1', label: 'Trip', amountCents: 4500 }]);
  });

  it('Remove puts the money back (safe to spend) and a second Remove is a plain failure', async () => {
    const state = new SyntheticSessionState();
    const before = deriveSafeToSpend(state.snapshot(), state.nowIso()).safeCents;
    state.addSessionHold(HOLD);
    const phone = new PhoneController(new SessionPhonePort(state), { now: () => state.nowIso() });
    await phone.load();
    const data = (): { sessionHolds?: readonly { id: string }[] } => (phone.getState() as unknown as { data: { sessionHolds?: readonly { id: string }[] } }).data;
    expect(data().sessionHolds).toHaveLength(1);
    expect(deriveSafeToSpend(state.snapshot(), state.nowIso()).safeCents).toBe(before - 4500);
    expect(await phone.removeSessionHold('session-hold:p1')).toBe(true);
    expect(state.listSessionHolds()).toEqual([]);
    expect(data().sessionHolds).toBeUndefined();
    expect(deriveSafeToSpend(state.snapshot(), state.nowIso()).safeCents).toBe(before);
    expect(await phone.removeSessionHold('session-hold:p1')).toBe(false);
    expect(phone.op('remove-hold:session-hold:p1').kind).toBe('FAILED');
  });

  it('the Spending area shows "<label> · <amount> · pending" with a Remove button, existing markup untouched', () => {
    const view = read('src/phone/view.ts');
    expect(view).toContain("testId: 'session-holds'");
    expect(view).toContain('`${h.label} · ${eur(h.amountCents)} · pending`');
    expect(view).toContain('`session-hold-remove-${h.id}`');
    expect(view).toContain('controller.removeSessionHold(h.id)');
    // existing ids next to it are still there
    for (const id of ["'cash-entries'", "'cash-entries-empty'", "'summary-total'", "'section-summary'", "'wish-remove-undo'"]) expect(view).toContain(id);
  });
});

describe('Demo page (#/demo)', () => {
  const main = read('src/main.ts');

  it('sends the Say form and the chips through the lens router, never straight to checkout', () => {
    expect(main).toContain("void hooks.lens.submitTranscript(input.value, 'typed');");
    expect(main).toContain("void hooks.lens.submitTranscript(phrase.transcript, 'fixture');");
    expect(main).not.toContain("void session.submitTranscript(input.value, 'typed')");
    expect(main).not.toContain("void session.submitTranscript(phrase.transcript, 'fixture')");
    expect(main).toContain('speech.setTranscriptSink(lensRouter);');
    expect(main).toContain('lensRouter.register(spendingSession);');
    expect(main).toContain('session.setLensGuard(() => lensRouter.ownsLens());');
  });

  it('has the three session chips and, for the browser harness only, real Tap / Double tap glasses events', () => {
    expect(main).toContain("'Drinks, twelve'");
    expect(main).toContain("'Taxi, forty-five'");
    expect(main).toMatch(/Tonight, fifty \$\{spokenWord\(\)\}/);
    const guard = main.indexOf('if (harness instanceof BrowserHarnessBridgeAdapter) {');
    expect(guard).toBeGreaterThan(0);
    const block = main.slice(guard, guard + 900);
    expect(block).toContain('harness.emitTestEvent(');
    expect(block).toContain("'Tap'");
    expect(block).toContain("'Double tap'");
    expect(block).toContain('OsEventTypeList.CLICK_EVENT');
    expect(block).toContain('OsEventTypeList.DOUBLE_CLICK_EVENT');
    expect(main.slice(0, guard)).not.toContain("'harness-tap'");
  });

  it('remembers the session across launches and shows it again after boot', () => {
    expect(main).toContain('{ collectSpending: () => spendingSession.collect() }');
    expect(main).toContain('spendingSession.restore(loaded.spendingSession)');
    expect(main).toContain('spendingSession.subscribe(() => persistence.schedule())');
  });
});

describe('architecture', () => {
  const imports = (f: string): string[] => [...fs.readFileSync(f, 'utf8').matchAll(/(?:from|import)\s+'([^']+)'/g)].map((m) => m[1]!);

  it('src/session is pure: no DOM, no SDK, no shell, no network, no storage', () => {
    for (const f of files(path.join(root, 'src/session')).filter((x) => x.endsWith('.ts'))) {
      const code = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const spec of imports(f)) expect(spec, `${path.basename(f)} imports ${spec}`).not.toMatch(/shell|even_hub_sdk|phone|app\/|bff|sources/);
      expect(code, path.basename(f)).not.toMatch(/\b(?:document|window|localStorage|sessionStorage|indexedDB|fetch\(|Date\.now|Math\.random|console\.)/);
    }
  });

  it('nothing under src/checkout or src/engine imports session code', () => {
    for (const dir of ['src/checkout', 'src/engine']) {
      for (const f of files(path.join(root, dir)).filter((x) => x.endsWith('.ts'))) {
        for (const spec of imports(f)) expect(spec, `${path.relative(root, f)} imports ${spec}`).not.toMatch(/session\/|spendingSession|lensRouter/);
      }
    }
  });

  it('the session flow never calls the cash ledger', () => {
    for (const rel of ['src/shell/spendingSession.ts', 'src/session/machine.ts', 'src/session/cards.ts', 'src/session/parse.ts']) {
      const code = read(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(code, rel).not.toMatch(/confirmCash|undoCash|stageCashDraft|CashLedger|cash\/index|saveToWishlist|runCheckout/);
    }
  });
});
