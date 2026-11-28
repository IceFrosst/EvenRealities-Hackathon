import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import type { CashEntry } from '../src/contracts/index.ts';
import {
  PhoneController,
  buildMonthlySummary,
  confirmKeyFor,
  dateInputToIso,
  deriveBills,
  deriveCategories,
  eurCompact,
  parseEurInput,
  slugCategoryId,
  undoKeyFor,
  type PhonePort,
} from '../src/phone/index.ts';
import { FIXTURE_CLOCK_ISO, FixturePhonePort } from '../src/phone/fixtures/fixturePort.ts';

const now = (): string => FIXTURE_CLOCK_ISO;

function setup(port = new FixturePhonePort()) {
  let n = 0;
  const controller = new PhoneController(port, { now, newId: () => `phone-draft-${String(++n).padStart(4, '0')}` });
  return { port, controller };
}

function cashOnHand(c: PhoneController): number | undefined {
  return c.getState().data?.snapshot.accounts.find((a) => a.type === 'CASH_EUR')?.balanceCents;
}

function bankBalance(c: PhoneController): number | undefined {
  return c.getState().data?.snapshot.accounts.find((a) => a.type === 'BANK_EUR')?.balanceCents;
}

describe('M4 phone: strict EUR input', () => {
  it.each([
    ['12', 1200],
    ['12.5', 1250],
    ['12.50', 1250],
    ['12,50', 1250],
    ['€ 12.50', 1250],
    ['12.50 EUR', 1250],
    ['1 250.00', 125000],
    ['0.01', 1],
  ])('accepts %s', (raw, cents) => {
    expect(parseEurInput(raw)).toEqual({ ok: true, cents });
  });

  it.each(['', '-5', '12.505', '1,250.00', '1.250,00', '1e3', 'abc', '0', '0.00', '10000000.01', 'NaN', 'Infinity'])(
    'rejects %s',
    (raw) => {
      expect(parseEurInput(raw).ok).toBe(false);
    },
  );

  it('allows zero only when asked (balances, saved amounts)', () => {
    expect(parseEurInput('0', { allowZero: true })).toEqual({ ok: true, cents: 0 });
  });

  it('date input keeps the base time of day and rejects impossible dates', () => {
    expect(dateInputToIso('2026-12-01', '2026-11-30T08:00:00Z')).toBe('2026-12-01T08:00:00.000Z');
    expect(dateInputToIso('2026-02-30', '2026-11-30T08:00:00Z')).toBeNull();
    expect(dateInputToIso('', '2026-11-30T08:00:00Z')).toBeNull();
  });
});

describe('M4 phone: read-only projections', () => {
  it('lists the 8 starter categories first, then user categories from caps', () => {
    const snap = { ...SYNTHETIC_SESSION_SNAPSHOT, categoryCaps: [...SYNTHETIC_SESSION_SNAPSHOT.categoryCaps, { categoryId: 'pets', label: 'Pets', monthlyLimitCents: 4000, spentCents: 0 }] };
    const cats = deriveCategories(snap);
    expect(cats.slice(0, 8).every((c) => c.starter)).toBe(true);
    expect(cats.map((c) => c.id)).toContain('pets');
    expect(cats.find((c) => c.id === 'groceries')).toMatchObject({ monthlyLimitCents: 25000, spentCents: 17000 });
    expect(slugCategoryId('  Pet food & vet ')).toBe('pet-food-vet');
    expect(slugCategoryId('!')).toBeNull();
  });

  it('orders bills: suggestions, then reserved, then paid', () => {
    const rows = deriveBills(SYNTHETIC_SESSION_SNAPSHOT);
    expect(rows.map((r) => [r.bill.id, r.state])).toEqual([
      ['bill-streaming-suggested', 'SUGGESTED'],
      ['bill-internet', 'RESERVED'],
      ['bill-rent', 'PAID'],
    ]);
  });

  it('monthly summary: caps are authoritative, uncapped debits added, own transfers excluded', () => {
    const s = buildMonthlySummary(SYNTHETIC_SESSION_SNAPSHOT, []);
    expect(s.monthKey).toBe('2026-11');
    // caps 170 + 45 + 80 + 0, plus uncapped housing rent 350; the capped €15 lunch debit is NOT added again.
    expect(s.totalSpentCents).toBe(17000 + 4500 + 8000 + 0 + 35000);
    expect(s.ownTransfersCents).toBe(10000);
    expect(s.rows.find((r) => r.categoryId === 'housing')).toMatchObject({ spentCents: 35000, overLimit: false });
    expect(s.rows.find((r) => r.categoryId === 'housing')?.limitCents).toBeUndefined();
    expect(s.rows.find((r) => r.categoryId === 'discretionary')).toMatchObject({ percentOfLimit: 80, overLimit: false });
  });

  it('monthly summary counts cash once: capped via projected caps, uncapped via entries; undone and other months ignored', () => {
    const entry = (id: string, categoryId: string, amountCents: number, status: CashEntry['status'], at = FIXTURE_CLOCK_ISO): CashEntry => ({
      schemaVersion: '1', entryId: id, draftId: `d-${id}`, amountCents, currency: 'EUR', categoryId, confirmedAtIso: at, status,
      idempotencyKey: `k-${id}-xxxx`, payloadHash: 'h',
    });
    const projected = {
      ...SYNTHETIC_SESSION_SNAPSHOT,
      categoryCaps: SYNTHETIC_SESSION_SNAPSHOT.categoryCaps.map((c) => (c.categoryId === 'dining' ? { ...c, spentCents: c.spentCents + 1250 } : c)),
    };
    const s = buildMonthlySummary(projected, [
      entry('a', 'dining', 1250, 'POSTED'),
      entry('b', 'health', 900, 'POSTED'),
      entry('c', 'health', 500, 'UNDONE'),
      entry('d', 'health', 700, 'POSTED', '2026-10-31T23:59:00Z'),
    ]);
    expect(s.rows.find((r) => r.categoryId === 'dining')).toMatchObject({ spentCents: 5750, cashCents: 1250 });
    expect(s.rows.find((r) => r.categoryId === 'health')).toMatchObject({ spentCents: 900, cashCents: 900 });
    expect(s.totalCashCents).toBe(2150);
    expect(s.totalSpentCents).toBe(17000 + 5750 + 8000 + 0 + 35000 + 900);
  });
});

describe('M4 phone: cash preview -> explicit confirm -> undo', () => {
  it('preview is read-only and nothing is logged without confirm', async () => {
    const { port, controller } = setup();
    await controller.load();
    await controller.previewCash({ amountText: '12.50', categoryId: 'dining' });
    const s = controller.getState();
    expect(s.cash.step).toBe('PREVIEW');
    if (s.cash.step === 'PREVIEW') {
      expect(s.cash.preview).toMatchObject({ balanceBeforeCents: 5000, balanceAfterCents: 3750 });
      expect(s.cash.preview.draft).toMatchObject({ amountCents: 1250, categoryId: 'dining', currency: 'EUR', locale: 'en' });
    }
    await controller.load();
    expect(port.postedCount()).toBe(0);
    expect(cashOnHand(controller)).toBe(5000);
    expect(port.calls).not.toContain('confirmCashSpend');
  });

  it('invalid amount or category never reaches the port', async () => {
    const { port, controller } = setup();
    await controller.load();
    await controller.previewCash({ amountText: '12.505', categoryId: 'dining' });
    expect(controller.getState().cash).toMatchObject({ step: 'EDIT', error: { code: 'INVALID_AMOUNT' } });
    await controller.previewCash({ amountText: '5', categoryId: 'not-a-category' });
    expect(controller.getState().cash).toMatchObject({ step: 'EDIT', error: { code: 'INVALID_INPUT' } });
    expect(port.calls).not.toContain('previewCashSpend');
  });

  it('a second preview is refused while one awaits a decision', async () => {
    const { port, controller } = setup();
    await controller.load();
    await controller.previewCash({ amountText: '5', categoryId: 'dining' });
    await controller.previewCash({ amountText: '6', categoryId: 'dining' });
    expect(port.calls.filter((c) => c === 'previewCashSpend')).toHaveLength(1);
  });

  it('duplicate confirm taps log exactly once and bank balance is untouched', async () => {
    const { port, controller } = setup(new FixturePhonePort({ delayMs: 5 }));
    await controller.load();
    const bankBefore = bankBalance(controller);
    await controller.previewCash({ amountText: '12.50', categoryId: 'dining' });
    await Promise.all([controller.confirmCash(), controller.confirmCash(), controller.confirmCash()]);
    expect(port.calls.filter((c) => c === 'confirmCashSpend')).toHaveLength(1);
    expect(port.postedCount()).toBe(1);
    const s = controller.getState();
    expect(s.cash.step).toBe('POSTED');
    expect(cashOnHand(controller)).toBe(3750);
    expect(bankBalance(controller)).toBe(bankBefore);
    expect(s.data?.snapshot.categoryCaps.find((c) => c.categoryId === 'dining')?.spentCents).toBe(4500 + 1250);
    await controller.confirmCash(); // POSTED: ignored
    expect(port.postedCount()).toBe(1);
  });

  it('confirm uses the deterministic key derived from the draft', async () => {
    const seen: string[] = [];
    const base = new FixturePhonePort();
    const port: PhonePort = Object.assign(Object.create(base) as FixturePhonePort, {
      confirmCashSpend: (req: Parameters<PhonePort['confirmCashSpend']>[0]) => {
        seen.push(req.idempotencyKey);
        return base.confirmCashSpend(req);
      },
    });
    const { controller } = setup(port as FixturePhonePort);
    await controller.load();
    await controller.previewCash({ amountText: '3', categoryId: 'transport' });
    await controller.confirmCash();
    expect(seen).toEqual([confirmKeyFor('phone-draft-0001')]);
    expect(seen[0]).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
  });

  it('cancel drops the preview without logging', async () => {
    const { port, controller } = setup();
    await controller.load();
    await controller.previewCash({ amountText: '9', categoryId: 'groceries' });
    await controller.cancelCash();
    expect(controller.getState().cash.step).toBe('EDIT');
    expect(port.calls).toContain('cancelCashDraft');
    await controller.confirmCash();
    expect(port.calls).not.toContain('confirmCashSpend');
    expect(port.postedCount()).toBe(0);
  });

  it('unknown outcome (port throws after applying) -> retry replays with the same key, logs once', async () => {
    const base = new FixturePhonePort();
    const keys: string[] = [];
    let throwOnce = true;
    const port = Object.assign(Object.create(base) as FixturePhonePort, {
      confirmCashSpend: async (req: Parameters<PhonePort['confirmCashSpend']>[0]) => {
        keys.push(req.idempotencyKey);
        const r = await base.confirmCashSpend(req);
        if (throwOnce) {
          throwOnce = false;
          throw new Error('connection dropped after write');
        }
        return r;
      },
    });
    const { controller } = setup(port);
    await controller.load();
    await controller.previewCash({ amountText: '20', categoryId: 'dining' });
    await controller.confirmCash();
    const failed = controller.getState().cash;
    expect(failed).toMatchObject({ step: 'PREVIEW', error: { code: 'PORT_ERROR', unknownOutcome: true } });
    if (failed.step === 'PREVIEW') expect(failed.error?.message).toMatch(/safe/i);
    await controller.confirmCash();
    const s = controller.getState().cash;
    expect(s.step).toBe('POSTED');
    if (s.step === 'POSTED') expect(s.write.replayed).toBe(true);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(base.postedCount()).toBe(1);
  });

  it('domain refusal is shown and nothing is logged', async () => {
    const { port, controller } = setup();
    await controller.load();
    await controller.previewCash({ amountText: '60', categoryId: 'dining' });
    expect(controller.getState().cash).toMatchObject({ step: 'EDIT', error: { code: 'INSUFFICIENT_CASH' } });
    const s = controller.getState().cash;
    if (s.step === 'EDIT') expect(s.error?.message).toMatch(/more than your cash on hand/);
    await controller.previewCash({ amountText: '10', categoryId: 'dining' });
    port.failNext('confirmCashSpend', { code: 'DRAFT_NOT_FOUND' });
    await controller.confirmCash();
    expect(controller.getState().cash).toMatchObject({ step: 'PREVIEW', error: { code: 'DRAFT_NOT_FOUND', unknownOutcome: false } });
    expect(port.postedCount()).toBe(0);
  });

  it('undo: duplicate taps undo once; replays after done keep the same key', async () => {
    const base = new FixturePhonePort({ delayMs: 5 });
    const undoKeys: string[] = [];
    const port = Object.assign(Object.create(base) as FixturePhonePort, {
      undoCashSpend: (req: Parameters<PhonePort['undoCashSpend']>[0]) => {
        undoKeys.push(req.idempotencyKey);
        return base.undoCashSpend(req);
      },
    });
    const { controller } = setup(port);
    await controller.load();
    await controller.previewCash({ amountText: '12.50', categoryId: 'dining' });
    await controller.confirmCash();
    const flow = controller.getState().cash;
    if (flow.step !== 'POSTED') throw new Error('expected POSTED');
    const entryId = flow.write.entry.entryId;
    await Promise.all([controller.undoCash(entryId), controller.undoCash(entryId)]);
    expect(undoKeys).toEqual([undoKeyFor(entryId)]);
    expect(cashOnHand(controller)).toBe(5000);
    expect(controller.getState().data?.cashEntries[0]?.status).toBe('UNDONE');
    expect(controller.op(`undo:${entryId}`)).toMatchObject({ kind: 'DONE' });
    await controller.undoCash(entryId); // after DONE: replay, same key, no second reversal
    expect(undoKeys).toEqual([undoKeyFor(entryId), undoKeyFor(entryId)]);
    expect(cashOnHand(controller)).toBe(5000);
    const after = controller.getState().cash;
    if (after.step === 'POSTED') expect(after.write.entry.status).toBe('UNDONE');
  });

  it('undo failure is reported and retry is possible', async () => {
    const { port, controller } = setup();
    await controller.load();
    await controller.previewCash({ amountText: '1', categoryId: 'dining' });
    await controller.confirmCash();
    const flow = controller.getState().cash;
    if (flow.step !== 'POSTED') throw new Error('expected POSTED');
    port.failNext('undoCashSpend', 'throw');
    await controller.undoCash(flow.write.entry.entryId);
    expect(controller.op(`undo:${flow.write.entry.entryId}`)).toMatchObject({ kind: 'FAILED', failure: { unknownOutcome: true } });
    await controller.undoCash(flow.write.entry.entryId);
    expect(controller.op(`undo:${flow.write.entry.entryId}`)).toMatchObject({ kind: 'DONE' });
    expect(cashOnHand(controller)).toBe(5000);
  });
});

describe('M4 phone: setup writes', () => {
  it('profile: validates before the port, saves through it', async () => {
    const { port, controller } = setup();
    await controller.load();
    const base = { bankBalanceText: '800', paydayDate: '2026-11-30', goalName: 'Laptop', goalTargetText: '600', goalSavedText: '450' };
    expect(await controller.saveProfile({ ...base, paydayDate: '2026-11-20' })).toBe(false);
    expect(controller.op('profile')).toMatchObject({ kind: 'FAILED', failure: { message: 'Next payday must be after today.' } });
    expect(await controller.saveProfile({ ...base, goalSavedText: '700' })).toBe(false);
    expect(await controller.saveProfile({ ...base, bankBalanceText: '-1' })).toBe(false);
    expect(port.calls).not.toContain('saveProfile');
    expect(await controller.saveProfile(base)).toBe(true);
    expect(bankBalance(controller)).toBe(80000);
    expect(controller.op('profile')).toMatchObject({ kind: 'DONE', message: 'Profile saved.' });
  });

  it('category caps: edit existing, add new, refuse duplicates, remove', async () => {
    const { port, controller } = setup();
    await controller.load();
    expect(await controller.saveCategoryCap({ categoryId: 'dining', label: 'Dining', limitText: '150' })).toBe(true);
    expect(controller.getState().data?.snapshot.categoryCaps.find((c) => c.categoryId === 'dining')?.monthlyLimitCents).toBe(15000);
    expect(await controller.saveCategoryCap({ label: 'Pets', limitText: '40' })).toBe(true);
    expect(deriveCategories(controller.getState().data!.snapshot).find((c) => c.id === 'pets')).toMatchObject({ starter: false, monthlyLimitCents: 4000 });
    const calls = port.calls.length;
    expect(await controller.saveCategoryCap({ label: 'pets', limitText: '10' })).toBe(false);
    expect(await controller.saveCategoryCap({ label: 'Groceries', limitText: '10' })).toBe(false);
    expect(await controller.saveCategoryCap({ label: 'Fun', limitText: 'ten' })).toBe(false);
    expect(port.calls.length).toBe(calls);
    expect(await controller.removeCategoryCap('pets')).toBe(true);
    expect(controller.getState().data?.snapshot.categoryCaps.some((c) => c.categoryId === 'pets')).toBe(false);
  });

  it('corrections: normalized, replace same phrase, removable, no amounts', async () => {
    const { controller } = setup();
    await controller.load();
    expect(await controller.addCorrection({ phrase: '  Corner   SHOP ', categoryId: 'groceries' })).toBe(true);
    expect(await controller.addCorrection({ phrase: 'corner shop', categoryId: 'discretionary' })).toBe(true);
    const corr = controller.getState().data?.snapshot.userCategoryCorrections ?? [];
    expect(corr).toEqual([{ phraseNormalized: 'corner shop', categoryId: 'discretionary', updatedAtIso: FIXTURE_CLOCK_ISO }]);
    expect(await controller.addCorrection({ phrase: 'shop 5', categoryId: 'groceries' })).toBe(false);
    expect(await controller.removeCorrection('corner shop')).toBe(true);
    expect(controller.getState().data?.snapshot.userCategoryCorrections).toEqual([]);
  });

  it('bills: confirm a suggestion once even with duplicate taps; dismiss removes a suggestion', async () => {
    const { port, controller } = setup(new FixturePhonePort({ delayMs: 5 }));
    await controller.load();
    await Promise.all([
      controller.decideBill('bill-streaming-suggested', 'CONFIRM'),
      controller.decideBill('bill-streaming-suggested', 'CONFIRM'),
    ]);
    expect(port.calls.filter((c) => c === 'decideBill')).toHaveLength(1);
    expect(deriveBills(controller.getState().data!.snapshot)[0]).toMatchObject({ state: 'RESERVED' });

    const second = setup();
    await second.controller.load();
    await second.controller.decideBill('bill-streaming-suggested', 'DISMISS');
    expect(second.controller.getState().data?.snapshot.recurringBills.some((b) => b.id === 'bill-streaming-suggested')).toBe(false);
  });

  it('write failure is visible and changes nothing', async () => {
    const { port, controller } = setup();
    await controller.load();
    port.failNext('setCategoryCap', 'throw');
    expect(await controller.saveCategoryCap({ categoryId: 'dining', label: 'Dining', limitText: '1' })).toBe(false);
    expect(controller.op('cap')).toMatchObject({ kind: 'FAILED', failure: { code: 'PORT_ERROR' } });
    await controller.load();
    expect(controller.getState().data?.snapshot.categoryCaps.find((c) => c.categoryId === 'dining')?.monthlyLimitCents).toBe(12000);
  });
});

describe('M4 phone: wishlist recheck and load', () => {
  it('recheck is read-only; result changes only with explicit inputs', async () => {
    const { port, controller } = setup();
    await controller.load();
    const id = 'wl-fixture-headphones';
    await controller.recheck(id);
    expect(controller.getState().rechecks[id]).toMatchObject({ status: 'RECHECKED', decision: 'NO' });
    await controller.recheck(id);
    expect(controller.getState().rechecks[id]).toMatchObject({ status: 'UNCHANGED', decision: 'NO' });
    expect(controller.getState().data?.wishlist[0]?.recheckCount).toBe(1);
    expect(port.postedCount()).toBe(0);
    await controller.saveProfile({ bankBalanceText: '800', paydayDate: '2026-11-30', goalName: 'Laptop', goalTargetText: '600', goalSavedText: '450' });
    await controller.recheck(id);
    expect(controller.getState().rechecks[id]).toMatchObject({ status: 'RECHECKED', decision: 'YES' });
    expect(controller.getState().data?.wishlist).toHaveLength(1); // never auto-removed
    expect(controller.getState().data?.wishlist[0]).toMatchObject({ recheckCount: 2, lastRecheckVerdict: 'YES' });
  });

  it('load failure is reported, then reload recovers', async () => {
    const port = new FixturePhonePort();
    port.failNext('readData', 'throw');
    const { controller } = setup(port);
    await controller.load();
    expect(controller.getState().load).toMatchObject({ kind: 'FAILED', failure: { code: 'PORT_ERROR' } });
    expect(controller.getState().data).toBeUndefined();
    await controller.load();
    expect(controller.getState().load.kind).toBe('READY');
  });

  it('a malformed port response is treated as an unknown outcome, not success', async () => {
    const base = new FixturePhonePort();
    const port = Object.assign(Object.create(base) as FixturePhonePort, {
      previewCashSpend: async () => undefined as never,
    });
    const { controller } = setup(port);
    await controller.load();
    await controller.previewCash({ amountText: '1', categoryId: 'dining' });
    expect(controller.getState().cash).toMatchObject({ step: 'EDIT', error: { code: 'PORT_ERROR' } });
  });
});

describe('M4 phone: isolation and safety (static)', () => {
  const dir = path.resolve(__dirname, '../src/phone');
  const files = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
  const sources = files(dir).filter((f) => f.endsWith('.ts'));

  it('no network, storage, innerHTML or eval in the phone module', () => {
    for (const f of sources) {
      const text = fs.readFileSync(f, 'utf8');
      for (const banned of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'localStorage', 'sessionStorage', 'indexedDB', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'eval(', 'new Function']) {
        expect(text.includes(banned), `${path.relative(dir, f)} uses ${banned}`).toBe(false);
      }
    }
  });

  it('does not import the shell, checkout session, BFF or provider code (production port: shared state only)', () => {
    for (const f of sources) {
      const rel = path.relative(dir, f);
      const imports = [...fs.readFileSync(f, 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
      for (const spec of imports) {
        // M4 integration: the production port reads/writes the shared session state, nothing else of the shell.
        if (rel === 'sessionPort.ts' && spec === '../shell/sessionState.ts') continue;
        expect(spec, `${rel} imports ${spec}`).not.toMatch(/shell|bff|checkoutSession|provider|checkout\/checkout|checkout\/explain|checkout\/wishlist/);
      }
    }
  });

  it('is wired into the app over the production port, and the fixture double is neither exported nor used by the app', () => {
    const main = fs.readFileSync(path.resolve(__dirname, '../src/main.ts'), 'utf8');
    expect(main).toMatch(/from '\.\/phone\/index\.ts'/);
    expect(main).toMatch(/new SessionPhonePort\(state\)/);
    expect(main).not.toMatch(/fixturePort|FixturePhonePort/);
    const indexCode = fs.readFileSync(path.join(dir, 'index.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//, '');
    expect(indexCode).not.toMatch(/fixture/i);
  });
});

describe('eurCompact hero formatter', () => {
  it('omits trailing .00 on whole amounts and preserves non-zero cents', () => {
    expect(eurCompact(2000, 'EUR')).toBe('€20');
    expect(eurCompact(-2000, 'EUR')).toBe('-€20');
    expect(eurCompact(0, 'EUR')).toBe('€0');
    expect(eurCompact(3750, 'EUR')).toBe('€37.50');
    expect(eurCompact(5000, 'USD')).toBe('$50');
    expect(eurCompact(5000, 'GBP')).toBe('£50');
  });
});
