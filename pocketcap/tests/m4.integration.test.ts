/**
 * M4 integration: the phone setup/review UI (PhoneController + production SessionPhonePort)
 * and the glasses checkout session share ONE authoritative SyntheticSessionState
 * (accepted CashLedger + session WishlistStore + editable synthetic setup).
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';
import { runCheckout } from '../src/checkout/index.ts';
import {
  BrowserHarnessBridgeAdapter,
  CHECKOUT_FIXTURE_PHRASES,
  PocketCapCheckoutSession,
  PocketCapShellController,
  SyntheticSessionState,
  startCheckoutShell,
} from '../src/shell/index.ts';
import {
  M4_PHONE_UI_STATUS,
  PhoneController,
  SessionPhonePort,
  buildMonthlySummary,
  confirmKeyFor,
  undoKeyFor,
  wishlistRowView,
  type PhoneState,
} from '../src/phone/index.ts';

const phrase = (id: string): string => CHECKOUT_FIXTURE_PHRASES.find((p) => p.id === id)!.transcript;

/** Harness whose rebuildPageContainer calls can be held open and released manually. */
class DeferredRebuildAdapter extends BrowserHarnessBridgeAdapter {
  hold = false;
  readonly pending: Array<() => void> = [];
  override async rebuildPageContainer(container: Parameters<BrowserHarnessBridgeAdapter['rebuildPageContainer']>[0]): Promise<boolean> {
    const ok = await super.rebuildPageContainer(container);
    if (!this.hold) return ok;
    await new Promise<void>((resolve) => this.pending.push(resolve));
    return ok;
  }
  override async textContainerUpgrade(upgrade: Parameters<BrowserHarnessBridgeAdapter['textContainerUpgrade']>[0]): Promise<boolean> {
    const ok = await super.textContainerUpgrade(upgrade);
    if (!this.hold) return ok;
    await new Promise<void>((resolve) => this.pending.push(resolve));
    return ok;
  }
  releaseAll(): void {
    for (const r of this.pending.splice(0)) r();
  }
}

async function setup(adapter: BrowserHarnessBridgeAdapter = new BrowserHarnessBridgeAdapter()) {
  const state = new SyntheticSessionState();
  const port = new SessionPhonePort(state);
  let n = 0;
  const phone = new PhoneController(port, { now: () => state.nowIso(), newId: () => `phone-draft-${String(++n).padStart(4, '0')}` });
  state.subscribe(() => void phone.load());
  const shell = new PocketCapShellController({ adapter });
  const session = new PocketCapCheckoutSession(shell, { sharedState: state });
  await startCheckoutShell(shell, session);
  await phone.load();
  return { state, port, phone, session, shell, adapter };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const bank = (s: PhoneState) => s.data!.snapshot.accounts.find((a) => a.type === 'BANK_EUR')!.balanceCents;
const cash = (s: PhoneState) => s.data!.snapshot.accounts.find((a) => a.type === 'CASH_EUR')!.balanceCents;

/** Fresh deterministic checkout against the shared snapshot (what the glasses would show). */
function check(state: SyntheticSessionState, transcript: string) {
  return runCheckout(state.snapshot(), { transcript, requestId: `t-${transcript.length}`, nowIso: state.nowIso() });
}

async function logCash(phone: PhoneController, amountText: string, categoryId: string) {
  await phone.previewCash({ amountText, categoryId });
  await phone.confirmCash();
  const flow = phone.getState().cash;
  if (flow.step !== 'POSTED') throw new Error(`expected POSTED, got ${flow.step}`);
  return flow.write.entry;
}

describe('M4 integration: phone UI + cash ledger + checkout on one session state', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('is the production wiring: main.ts mounts the phone over SessionPhonePort and the shared state, never the fixture', () => {
    expect(M4_PHONE_UI_STATUS).toBe('INTEGRATED_M4_PHONE_UI');
    const main = fs.readFileSync(path.resolve(import.meta.dirname, '../src/main.ts'), 'utf8');
    expect(main).toMatch(/new SyntheticSessionState\(\)/);
    expect(main).toMatch(/new PocketCapCheckoutSession\(controller, \{\s*sharedState: state,\s*afford: \{\s*client: createAffordClient\(transport[^]*?demoSample: demoSampleAi,?\s*\},\s*explain: \{ client: explainClient, route: 'keyless' \},\s*interpret: \{ client: createInterpretClient\(transport, \(\) => byokCred(?:, \{ allowHosted: isHostedActive \})?\), credential: (?:activeInterpretCred|\(\) => byokCred) \},?\s*\}\)/);
    expect(main).toMatch(/new PhoneController\(new SessionPhonePort\(state\)/);
    expect(main).toMatch(/mountPhoneSetup\(/);
    expect(main).not.toMatch(/fixturePort|FixturePhonePort/);
    const dist = path.resolve(import.meta.dirname, '../dist');
    if (fs.existsSync(dist)) {
      const js = fs
        .readdirSync(path.join(dist, 'assets'))
        .filter((f) => f.endsWith('.js'))
        .map((f) => fs.readFileSync(path.join(dist, 'assets', f), 'utf8'))
        .join('\n');
      expect(/fixture: injected|wl-fixture-headphones/.test(js)).toBe(false);
      expect(js.includes('Cash you logged')).toBe(true); // the phone UI is in the shipped bundle
      expect(js.includes('Synthetic: +€200 cash')).toBe(false); // M3-only control is not offered
    }
  });

  it('preview spends nothing: snapshot, cash, bank, entries and journal unchanged', async () => {
    const { state, phone } = await setup();
    const before = state.snapshot();
    await phone.previewCash({ amountText: '12.50', categoryId: 'dining' });
    const flow = phone.getState().cash;
    expect(flow.step).toBe('PREVIEW');
    if (flow.step === 'PREVIEW') expect(flow.preview).toMatchObject({ balanceBeforeCents: 5000, balanceAfterCents: 3750 });
    expect(state.snapshot()).toBe(before);
    expect(state.cashEntries()).toEqual([]);
    expect(state.cashJournal()).toEqual([]);
    expect(check(state, phrase('no')).verdict?.safeBeforeCents).toBe(5000);
    await phone.cancelCash();
    expect(state.snapshot().snapshotId).toBe(before.snapshotId);
  });

  it('confirmed cash lowers cash on hand only; bank untouched; checkout and ledger agree; undo restores', async () => {
    const { state, phone, session } = await setup();
    const bankBefore = bank(phone.getState());
    const entry = await logCash(phone, '20', 'groceries');
    await settle();
    const s = phone.getState();
    expect(bank(s)).toBe(bankBefore);
    expect(cash(s)).toBe(3000);
    expect(state.cashBalanceCents()).toBe(3000);
    // The glasses checkout reads the same projected snapshot: safe-to-spend drops by exactly €20.
    // €18.50 groceries was YES at €50 safe; at €30 the unconfirmed €30 streaming bill now decides
    // the answer, so the uncertainty gate asks for a refresh instead of guessing.
    const after = await session.submitTranscript(phrase('yes'), 'fixture');
    expect(after.result?.decision).toBe('REFRESH_REQUIRED');
    expect(check(state, phrase('yes')).verdict).toMatchObject({ safeBeforeCents: 3000, safeAfterCents: 1150 });
    expect(after.syntheticState.description).toMatch(/cash on hand €30\.00/);
    // Groceries cap now includes the cash.
    expect(state.snapshot().categoryCaps.find((c) => c.categoryId === 'groceries')?.spentCents).toBe(19000);

    await phone.undoCash(entry.entryId);
    await settle();
    expect(cash(phone.getState())).toBe(5000);
    expect(bank(phone.getState())).toBe(bankBefore);
    expect(check(state, phrase('yes')).verdict?.safeBeforeCents).toBe(5000);
    expect((await session.submitTranscript(phrase('yes'), 'fixture')).result?.decision).toBe('YES');
    expect(state.cashJournal().map((r) => r.kind)).toEqual(['DEBIT', 'REVERSAL']);
  });

  it('repeat confirm / undo is safe: double taps, port replays and key conflicts never double-count', async () => {
    const { state, port, phone } = await setup();
    await phone.previewCash({ amountText: '7.40', categoryId: 'dining' });
    const flow = phone.getState().cash;
    if (flow.step !== 'PREVIEW') throw new Error('no preview');
    await Promise.all([phone.confirmCash(), phone.confirmCash(), phone.confirmCash()]);
    expect(state.cashEntries().filter((e) => e.status === 'POSTED')).toHaveLength(1);
    expect(state.cashBalanceCents()).toBe(5000 - 740);

    const req = {
      schemaVersion: '1' as const,
      draftId: flow.preview.draft.draftId,
      idempotencyKey: confirmKeyFor(flow.preview.draft.draftId),
      payloadHash: flow.preview.payloadHash,
    };
    const replay = await port.confirmCashSpend(req);
    expect(replay.ok && replay.replayed).toBe(true);
    const conflict = await port.confirmCashSpend({ ...req, payloadHash: `sha256:${'0'.repeat(64)}` });
    expect(conflict).toMatchObject({ ok: false, code: 'IDEMPOTENCY_CONFLICT' });
    expect(state.cashBalanceCents()).toBe(5000 - 740);

    const entryId = state.cashEntries()[0]!.entryId;
    await Promise.all([phone.undoCash(entryId), phone.undoCash(entryId)]);
    const undoReplay = await port.undoCashSpend({ schemaVersion: '1', entryId, idempotencyKey: undoKeyFor(entryId) });
    expect(undoReplay.ok && undoReplay.replayed).toBe(true);
    const otherKey = await port.undoCashSpend({ schemaVersion: '1', entryId, idempotencyKey: 'other-undo-key-0001' });
    expect(otherKey).toMatchObject({ ok: false, code: 'ENTRY_ALREADY_UNDONE' });
    expect(state.cashBalanceCents()).toBe(5000);
    expect(state.cashJournal().map((r) => r.kind)).toEqual(['DEBIT', 'REVERSAL']);
    // A replayed confirm after undo reports the entry as UNDONE and logs nothing.
    const late = await port.confirmCashSpend(req);
    expect(late.ok && late.entry.status).toBe('UNDONE');
    expect(state.cashBalanceCents()).toBe(5000);
  });

  it('more cash than on hand is refused and nothing is staged or logged', async () => {
    const { state, phone } = await setup();
    await phone.previewCash({ amountText: '50.01', categoryId: 'dining' });
    expect(phone.getState().cash).toMatchObject({ step: 'EDIT', error: { code: 'INSUFFICIENT_CASH' } });
    expect(state.cashEntries()).toEqual([]);
  });

  it('saved and rechecked items are shared between the glasses session and the phone; nothing is bought', async () => {
    const { state, phone, session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    const saved = await session.save();
    expect(saved.saveStatus).toBe('SAVED');
    await settle();
    const itemId = saved.savedItem!.itemId;
    expect(phone.getState().data!.wishlist.map((i) => i.itemId)).toEqual([itemId]);
    const before = state.snapshot();

    // Phone recheck, unchanged state -> UNCHANGED; after a labelled bank deposit -> RECHECKED YES.
    await phone.recheck(itemId);
    expect(phone.getState().rechecks[itemId]).toMatchObject({ status: 'UNCHANGED', decision: 'NO' });
    session.applySyntheticChange('ADD_BANK_DEPOSIT');
    await phone.recheck(itemId);
    await settle();
    expect(phone.getState().rechecks[itemId]).toMatchObject({ status: 'RECHECKED', decision: 'YES' });
    expect(phone.getState().data!.wishlist).toHaveLength(1);
    expect(phone.getState().data!.wishlist[0]!.recheckCount).toBe(1);
    // The glasses session sees the phone's recheck on the same item (no copy, no duplicate).
    expect(session.getView().savedItem?.recheckCount).toBe(1);
    expect(session.getView().savedCount).toBe(1);
    expect((await session.recheck()).recheckStatus).toBe('UNCHANGED');
    // Nothing bought, logged or removed.
    expect(state.cashEntries()).toEqual([]);
    expect(cash(phone.getState())).toBe(5000);
    expect(bank(phone.getState())).toBe(before.accounts[0]!.balanceCents + 20000);

    // Stale data -> REFRESH_REQUIRED on the phone too; the item stays saved.
    session.applySyntheticChange('GO_STALE');
    await phone.recheck(itemId);
    expect(phone.getState().rechecks[itemId]?.decision).toBe('REFRESH_REQUIRED');
    expect(state.listWishlist()).toHaveLength(1);
  });

  it('a glasses recheck after a phone NO recheck replaces the stale phone answer (NO -> YES)', async () => {
    const { phone, session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    const itemId = (await session.save()).savedItem!.itemId;
    await settle();

    await phone.recheck(itemId);
    expect(phone.getState().rechecks[itemId]).toMatchObject({ status: 'UNCHANGED', decision: 'NO' });
    expect(phone.op(`recheck:${itemId}`)).toEqual({ kind: 'DONE', message: 'No change since the last check.' });

    session.applySyntheticChange('ADD_BANK_DEPOSIT');
    const glasses = await session.recheck();
    expect(glasses.recheckStatus).toBe('RECHECKED');
    expect(glasses.result?.decision).toBe('YES');
    await settle();

    const s = phone.getState();
    expect(s.rechecks[itemId]).toBeUndefined();
    expect(phone.op(`recheck:${itemId}`).kind).toBe('IDLE');
    const item = s.data!.wishlist.find((i) => i.itemId === itemId)!;
    expect(item).toMatchObject({ recheckCount: 1, lastRecheckVerdict: 'YES' });
    expect(wishlistRowView(s, item)).toEqual({ resultText: 'Last answer: Yes.', decision: 'YES', recheckCount: 1 });
    expect(session.getView().savedItem).toMatchObject({ recheckCount: 1, lastRecheckVerdict: 'YES' });
  });

  it('a glasses recheck after a phone YES recheck and stale data replaces the stale phone YES (YES -> REFRESH_REQUIRED)', async () => {
    const { state, phone, session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    const itemId = (await session.save()).savedItem!.itemId;
    await settle();

    session.applySyntheticChange('ADD_BANK_DEPOSIT');
    await phone.recheck(itemId);
    expect(phone.getState().rechecks[itemId]).toMatchObject({ status: 'RECHECKED', decision: 'YES' });
    expect(wishlistRowView(phone.getState(), phone.getState().data!.wishlist[0]!)).toMatchObject({ decision: 'YES', recheckCount: 1 });

    session.applySyntheticChange('GO_STALE');
    const glasses = await session.recheck();
    expect(glasses.result?.decision).toBe('REFRESH_REQUIRED');
    await settle();

    const s = phone.getState();
    expect(s.rechecks[itemId]).toBeUndefined();
    expect(phone.op(`recheck:${itemId}`).kind).toBe('IDLE');
    const item = s.data!.wishlist.find((i) => i.itemId === itemId)!;
    expect(item).toMatchObject({ recheckCount: 2, lastRecheckVerdict: 'REFRESH_REQUIRED' });
    const row = wishlistRowView(s, item);
    expect(row).toEqual({ resultText: 'Last answer: Needs fresh data.', decision: 'REFRESH_REQUIRED', recheckCount: 2 });
    expect(row.resultText).not.toMatch(/YES/);
    // Read-only throughout: nothing bought or logged, item kept.
    expect(state.cashEntries()).toEqual([]);
    expect(state.listWishlist()).toHaveLength(1);

    // A new phone recheck becomes the current answer again and agrees with the shared item.
    await phone.recheck(itemId);
    const after = phone.getState();
    expect(after.rechecks[itemId]).toMatchObject({ status: 'UNCHANGED', decision: 'REFRESH_REQUIRED' });
    expect(wishlistRowView(after, after.data!.wishlist[0]!)).toMatchObject({ decision: 'REFRESH_REQUIRED', recheckCount: 2 });
  });

  it('a glasses recheck landing while the phone recheck refreshes drops the phone answer and its note', async () => {
    const { phone, session } = await setup();
    await session.submitTranscript(phrase('no'), 'fixture');
    const itemId = (await session.save()).savedItem!.itemId;
    await settle();

    // Phone recheck: UNCHANGED (NO). Before its post-recheck refresh settles, the glasses recheck
    // after a deposit (YES) advances the shared item.
    const pending = phone.recheck(itemId);
    session.applySyntheticChange('ADD_BANK_DEPOSIT');
    const glasses = await session.recheck();
    expect(glasses.result?.decision).toBe('YES');
    await pending;
    await settle();

    const s = phone.getState();
    expect(s.rechecks[itemId]).toBeUndefined();
    expect(phone.op(`recheck:${itemId}`).kind).toBe('IDLE'); // no stale "No change since the last check."
    const item = s.data!.wishlist[0]!;
    expect(wishlistRowView(s, item)).toEqual({ resultText: 'Last answer: Yes.', decision: 'YES', recheckCount: 1 });
  });

  it('a NO card stops being saveable when cash is logged on the phone, and is saveable again after undo', async () => {
    const { phone, session } = await setup();
    const no = await session.submitTranscript(phrase('no'), 'fixture');
    expect(no.canSave).toBe(true);
    const entry = await logCash(phone, '5', 'dining');
    expect(session.getView().canSave).toBe(false);
    expect((await session.save()).savedCount).toBe(0);
    await phone.undoCash(entry.entryId);
    expect(session.getView().canSave).toBe(true); // identical content -> identical state again
  });

  it('category edits: remembered corrections drive the checkout; new limits start from real spend; unitemized spend is protected', async () => {
    const { state, phone } = await setup();
    expect(check(state, 'corner shop 12 euros').verdict?.categoryId).toBe('shopping');
    expect(await phone.addCorrection({ phrase: 'Corner shop', categoryId: 'groceries' })).toBe(true);
    const corrected = check(state, 'corner shop 12 euros');
    expect(corrected.verdict?.categoryId).toBe('groceries');
    expect(corrected.categorySource).toBe('CORRECTION');
    expect(phone.getState().data!.snapshot.userCategoryCorrections.map((c) => c.phraseNormalized)).toEqual(['corner shop']);

    // New limit for an uncapped category: starts from this month's bank spend (rent €350).
    expect(await phone.saveCategoryCap({ label: 'Housing', limitText: '400' })).toBe(true);
    expect(state.snapshot().categoryCaps.find((c) => c.categoryId === 'housing')).toMatchObject({ spentCents: 35000, monthlyLimitCents: 40000 });
    // User category + cash entry counted once in the summary.
    expect(await phone.saveCategoryCap({ label: 'Pet food', limitText: '40' })).toBe(true);
    await logCash(phone, '6', 'pet-food');
    const summary = buildMonthlySummary(phone.getState().data!.snapshot, phone.getState().data!.cashEntries);
    expect(summary.rows.find((r) => r.categoryId === 'pet-food')).toMatchObject({ spentCents: 600, cashCents: 600, limitCents: 4000 });
    expect(summary.rows.find((r) => r.categoryId === 'housing')).toMatchObject({ spentCents: 35000, limitCents: 40000 });

    // Removing a starter limit whose spend is not itemized would hide spend: refused.
    expect(await phone.removeCategoryCap('groceries')).toBe(false);
    expect(phone.op('cap-remove:groceries')).toMatchObject({ kind: 'FAILED', failure: { code: 'CAP_HAS_UNITEMIZED_SPEND' } });
    expect(state.snapshot().categoryCaps.some((c) => c.categoryId === 'groceries')).toBe(true);
    expect(await phone.removeCategoryCap('electronics')).toBe(true);
    expect(await phone.removeCorrection('corner shop')).toBe(true);
    expect(check(state, 'corner shop 12 euros').verdict?.categoryId).toBe('shopping');
  });

  it('bill confirmation resolves the uncertainty gate; repeated decisions are harmless', async () => {
    const { state, phone } = await setup();
    expect(check(state, 'groceries 40 euros').decision).toBe('REFRESH_REQUIRED'); // suggested bill: bounds disagree
    expect(await phone.decideBill('bill-streaming-suggested', 'CONFIRM')).toBe(true);
    expect(state.snapshot().recurringBills.find((b) => b.id === 'bill-streaming-suggested')?.status).toBe('CONFIRMED');
    const after = check(state, 'groceries 40 euros');
    expect(after.decision).toBe('NO');
    expect(after.verdict?.safeBeforeCents).toBe(2000);
    expect(await phone.decideBill('bill-streaming-suggested', 'CONFIRM')).toBe(true); // replay no-op
    expect(await phone.decideBill('bill-streaming-suggested', 'DISMISS')).toBe(false);
    expect(state.snapshot().recurringBills).toHaveLength(3);
  });

  it('dismissing a suggested bill removes it from reservations; a repeated dismiss is a replay', async () => {
    const { state, phone } = await setup();
    expect(await phone.decideBill('bill-streaming-suggested', 'DISMISS')).toBe(true);
    expect(await phone.decideBill('bill-streaming-suggested', 'DISMISS')).toBe(true);
    expect(state.snapshot().recurringBills.map((b) => b.id)).not.toContain('bill-streaming-suggested');
    expect(check(state, 'groceries 40 euros').decision).toBe('YES');
  });

  it('truthful monthly summary: confirmed cash counted once, undone cash and own transfers never', async () => {
    const { phone } = await setup();
    const e1 = await logCash(phone, '20', 'groceries');
    await phone.cancelCash();
    await logCash(phone, '9', 'health');
    await phone.cancelCash();
    await phone.undoCash(e1.entryId);
    await settle();
    const { snapshot, cashEntries } = phone.getState().data!;
    const s = buildMonthlySummary(snapshot, cashEntries);
    expect(s.rows.find((r) => r.categoryId === 'groceries')).toMatchObject({ spentCents: 17000, cashCents: 0 });
    expect(s.rows.find((r) => r.categoryId === 'health')).toMatchObject({ spentCents: 900, cashCents: 900 });
    expect(s.totalCashCents).toBe(900);
    expect(s.ownTransfersCents).toBe(10000);
    expect(s.totalSpentCents).toBe(17000 + 4500 + 8000 + 0 + 35000 + 900);
  });

  it('profile edits feed the checkout; the typed bank balance absorbs the deposit (never counted twice)', async () => {
    const { state, phone, session } = await setup();
    session.applySyntheticChange('ADD_BANK_DEPOSIT');
    await settle();
    expect(bank(phone.getState())).toBe(75000);
    expect(
      await phone.saveProfile({ bankBalanceText: '750.00', paydayDate: '2026-11-30', goalName: 'Laptop', goalTargetText: '600', goalSavedText: '450' }),
    ).toBe(true);
    expect(bank(phone.getState())).toBe(75000);
    expect(state.getDepositCents()).toBe(0);
    session.applySyntheticChange('RESET');
    expect(state.snapshot().accounts.find((a) => a.type === 'BANK_EUR')?.balanceCents).toBe(75000);
    expect(
      await phone.saveProfile({ bankBalanceText: '400', paydayDate: '2026-11-30', goalName: 'Laptop', goalTargetText: '600', goalSavedText: '450' }),
    ).toBe(true);
    expect(check(state, phrase('yes')).decision).toBe('NO');
    expect(cash(phone.getState())).toBe(5000);
  });

  it('setup can never change cash on hand or account identity; the base fixture is never mutated', async () => {
    const before = JSON.stringify(SYNTHETIC_SESSION_SNAPSHOT);
    const { state } = await setup();
    const s = state.getSetup();
    const r = state.replaceSetup({
      ...structuredClone(s),
      accounts: s.accounts.map((a) => (a.type === 'CASH_EUR' ? { ...a, balanceCents: a.balanceCents + 1 } : { ...a })),
    });
    expect(r).toMatchObject({ ok: false, code: 'INVALID_SETUP' });
    expect(state.replaceSetup({ ...structuredClone(s), snapshotId: 'other' })).toMatchObject({ ok: false });
    expect(state.cashBalanceCents()).toBe(5000);
    expect(JSON.stringify(SYNTHETIC_SESSION_SNAPSHOT)).toBe(before);
  });

  it('the shared session refuses the M3-only +cash change and makes no network call anywhere', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('network is forbidden')));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const { state, phone, session } = await setup();
    const v = session.applySyntheticChange('ADD_CASH');
    expect(v.notice).toMatch(/only through a confirmed cash entry/);
    expect(state.cashBalanceCents()).toBe(5000);
    await session.submitTranscript(phrase('no'), 'fixture');
    await session.save();
    await logCash(phone, '3', 'transport');
    await phone.recheck(session.getView().savedItem!.itemId);
    await phone.addCorrection({ phrase: 'bus ride', categoryId: 'transport' });
    await phone.decideBill('bill-streaming-suggested', 'CONFIRM');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('Phone -> Glasses: a phone recheck supersedes a glasses recheck result', () => {
    /** Saves the €150 headphones NO, then rechecks it on the glasses after a deposit (YES, count 1). */
    async function glassesYes(adapter?: BrowserHarnessBridgeAdapter) {
      const ctx = await setup(adapter);
      await ctx.session.submitTranscript(phrase('no'), 'fixture');
      const itemId = (await ctx.session.save()).savedItem!.itemId;
      await settle();
      ctx.session.applySyntheticChange('ADD_BANK_DEPOSIT');
      const yes = await ctx.session.recheck();
      expect(yes).toMatchObject({ recheckStatus: 'RECHECKED', result: { kind: 'RECHECK', decision: 'YES' } });
      expect(yes.savedItem?.recheckCount).toBe(1);
      const yesCard = ctx.shell.getSnapshot().card!;
      expect(ctx.shell.getSnapshot().state).toBe('CHECKOUT');
      expect(yesCard.headlineLine).toMatch(/^YES/);
      await settle();
      return { ...ctx, itemId, yesCard };
    }

    /** The glasses view and lens must not keep a superseded recheck verdict. */
    function expectInvalidated(
      ctx: Awaited<ReturnType<typeof glassesYes>>,
      staleCard: { readonly headlineLine: string },
      answer: string,
      count: number,
    ) {
      const v = ctx.session.getView();
      expect(v.result).toBeNull();
      expect(v.recheckStatus).toBe('NONE');
      expect(v.savedItem).toMatchObject({ recheckCount: count, lastRecheckVerdict: answer });
      expect(v.canRecheck).toBe(true);
      expect(v.canSave).toBe(false);
      expect(v.notice).toBe(`Saved item was rechecked on the phone (last answer: ${answer}). Press Recheck to view it on the glasses.`);
      const lens = ctx.shell.getSnapshot();
      expect(lens.state).toBe('CHECKOUT');
      expect(lens.card).not.toBe(staleCard);
      expect(lens.card).toMatchObject({ headlineLine: 'Saved item updated', reasonLine: 'Rechecked on the phone' });
      expect(lens.card!.bodyText).not.toMatch(/\b(YES|NO)\b/);
      // The phone row tells the same story.
      const s = ctx.phone.getState();
      expect(wishlistRowView(s, s.data!.wishlist.find((i) => i.itemId === ctx.itemId)!)).toMatchObject({ decision: answer, recheckCount: count });
    }

    it('a. glasses YES -> stale data -> phone REFRESH_REQUIRED: no stale YES on the panel or the lens', async () => {
      const ctx = await glassesYes();
      ctx.session.applySyntheticChange('GO_STALE');
      await ctx.phone.recheck(ctx.itemId);
      await settle();
      expect(ctx.phone.getState().rechecks[ctx.itemId]).toMatchObject({ status: 'RECHECKED', decision: 'REFRESH_REQUIRED' });
      expectInvalidated(ctx, ctx.yesCard, 'REFRESH_REQUIRED', 2);
      expect(ctx.state.cashEntries()).toEqual([]);
      expect(ctx.state.listWishlist()).toHaveLength(1);
    });

    it('b. glasses YES -> phone balance drop + cash logged -> phone NO: no stale YES on the panel or the lens', async () => {
      const ctx = await glassesYes();
      expect(
        await ctx.phone.saveProfile({ bankBalanceText: '400.00', paydayDate: '2026-11-30', goalName: 'Laptop', goalTargetText: '600', goalSavedText: '450' }),
      ).toBe(true);
      await logCash(ctx.phone, '5', 'dining');
      // Money changes alone do not re-evaluate: the glasses still show their own (labelled) recheck.
      expect(ctx.session.getView()).toMatchObject({ recheckStatus: 'RECHECKED', result: { kind: 'RECHECK', decision: 'YES' } });
      await ctx.phone.recheck(ctx.itemId);
      await settle();
      expect(ctx.phone.getState().rechecks[ctx.itemId]).toMatchObject({ status: 'RECHECKED', decision: 'NO' });
      expectInvalidated(ctx, ctx.yesCard, 'NO', 2);
    });

    it('c. glasses NO/UNCHANGED -> deposit -> phone YES: no stale "NO (recheck)" and no stale UNCHANGED', async () => {
      const ctx = await setup();
      await ctx.session.submitTranscript(phrase('no'), 'fixture');
      const itemId = (await ctx.session.save()).savedItem!.itemId;
      await settle();
      const unchanged = await ctx.session.recheck();
      expect(unchanged).toMatchObject({ recheckStatus: 'UNCHANGED', result: { kind: 'RECHECK', decision: 'NO' } });
      expect(unchanged.savedItem?.recheckCount).toBe(0);
      const noCard = ctx.shell.getSnapshot().card!;
      expect(noCard.headlineLine).toMatch(/^NO/);
      ctx.session.applySyntheticChange('ADD_BANK_DEPOSIT');
      await ctx.phone.recheck(itemId);
      await settle();
      expect(ctx.phone.getState().rechecks[itemId]).toMatchObject({ status: 'RECHECKED', decision: 'YES' });
      expectInvalidated({ ...ctx, itemId, yesCard: noCard }, noCard, 'YES', 1);
    });

    it('d. a phone recheck landing while a glasses recheck render is in flight: the superseded verdict never sticks', async () => {
      const adapter = new DeferredRebuildAdapter();
      const ctx = await setup(adapter);
      await ctx.session.submitTranscript(phrase('no'), 'fixture');
      const itemId = (await ctx.session.save()).savedItem!.itemId;
      await settle();
      ctx.session.applySyntheticChange('ADD_BANK_DEPOSIT');
      adapter.hold = true;
      const pending = ctx.session.recheck(); // YES (count 1); its lens rebuild is held open
      await settle();
      expect(adapter.pending).toHaveLength(1);
      expect(ctx.session.getView()).toMatchObject({ recheckStatus: 'RECHECKED', result: { decision: 'YES' } });

      ctx.session.applySyntheticChange('GO_STALE');
      await ctx.phone.recheck(itemId); // REFRESH_REQUIRED (count 2) on the phone
      expect(ctx.session.getView().result).toBeNull();
      adapter.hold = false;
      adapter.releaseAll();
      const late = await pending;
      await settle();
      await settle();
      expect(late.result).toBeNull();
      expect(late.recheckStatus).toBe('NONE');
      const v = ctx.session.getView();
      expect(v.result).toBeNull();
      expect(v.recheckStatus).toBe('NONE');
      expect(v.savedItem).toMatchObject({ recheckCount: 2, lastRecheckVerdict: 'REFRESH_REQUIRED' });
      expect(v.notice).toMatch(/rechecked on the phone \(last answer: REFRESH_REQUIRED\)/);
      const lens = ctx.shell.getSnapshot();
      expect(lens.state).toBe('CHECKOUT');
      expect(lens.card).toMatchObject({ headlineLine: 'Saved item updated' });
      expect(lens.card!.bodyText).not.toMatch(/\bYES\b/);
      expect(wishlistRowView(ctx.phone.getState(), ctx.phone.getState().data!.wishlist[0]!)).toMatchObject({ decision: 'REFRESH_REQUIRED', recheckCount: 2 });
    });

    it('d2. an in-flight stale recheck render never replaces a newer glasses checkout card', async () => {
      const adapter = new DeferredRebuildAdapter();
      const ctx = await setup(adapter);
      await ctx.session.submitTranscript(phrase('no'), 'fixture');
      const itemId = (await ctx.session.save()).savedItem!.itemId;
      await settle();
      ctx.session.applySyntheticChange('ADD_BANK_DEPOSIT');
      adapter.hold = true;
      const pending = ctx.session.recheck();
      ctx.session.applySyntheticChange('GO_STALE');
      await ctx.phone.recheck(itemId);
      const newer = ctx.session.submitTranscript(phrase('yes'), 'fixture'); // newer glasses card
      await settle();
      adapter.hold = false;
      adapter.releaseAll();
      await pending;
      const v = await newer;
      await settle();
      expect(v.result).toMatchObject({ kind: 'CHECKOUT', decision: 'REFRESH_REQUIRED' });
      const lens = ctx.shell.getSnapshot();
      expect(lens.state).toBe('CHECKOUT');
      expect(lens.card!.headlineLine).toMatch(/^REFRESH/);
      expect(lens.card!.headlineLine).not.toBe('Saved item updated');
    });

    it('never interrupts LISTENING or CAPTURED: the stale card is only replaced while it is still on the lens', async () => {
      const ctx = await glassesYes();
      expect(await ctx.shell.startPttListening()).toBe(true);
      ctx.session.applySyntheticChange('GO_STALE');
      await ctx.phone.recheck(ctx.itemId);
      await settle();
      expect(ctx.shell.getSnapshot().state).toBe('LISTENING');
      expect(ctx.session.getView()).toMatchObject({ result: null, recheckStatus: 'NONE' });
      await ctx.shell.stopPttListening();
      expect(ctx.shell.getSnapshot().state).toBe('CAPTURED');
      ctx.session.applySyntheticChange('RESET');
      await ctx.phone.recheck(ctx.itemId); // another phone answer while CAPTURED
      await settle();
      expect(ctx.shell.getSnapshot().state).toBe('CAPTURED');
      expect(ctx.shell.getSnapshot().card!.headlineLine).toBe('Captured Audio');
      // The glasses view follows the newest phone answer without inventing a glasses result.
      expect(ctx.session.getView()).toMatchObject({ result: null, recheckStatus: 'NONE', savedItem: { recheckCount: 3, lastRecheckVerdict: 'NO' } });
      expect(ctx.session.getView().notice).not.toMatch(/^Recheck:/);
    });

    it('e. a self-originated glasses recheck keeps its own result, status and notice', async () => {
      const ctx = await glassesYes();
      const v = ctx.session.getView();
      expect(v).toMatchObject({ recheckStatus: 'RECHECKED', result: { kind: 'RECHECK', decision: 'YES' } });
      expect(v.savedItem).toMatchObject({ recheckCount: 1, lastRecheckVerdict: 'YES' });
      expect(v.notice).toBe('Recheck: now YES. Read-only; the item stays saved and nothing was bought.');
      expect(v.notice).not.toMatch(/on the phone/);
      expect(ctx.shell.getSnapshot().card).toBe(ctx.yesCard);
      // A second self recheck (stale -> RECHECKED again) is also not treated as a phone recheck:
      // the synchronous shared-state notify must not flash a phone notice or a neutral lens card.
      ctx.session.applySyntheticChange('GO_STALE');
      const notices: string[] = [];
      const headlines: string[] = [];
      const unsubView = ctx.session.subscribe((view) => notices.push(view.notice));
      const unsubLens = ctx.shell.subscribe((snap) => headlines.push(snap.card?.headlineLine ?? ''));
      const rebuildsBefore = ctx.adapter.callLog.filter((c) => c.method === 'textContainerUpgrade').length;
      const again = await ctx.session.recheck();
      await settle();
      unsubView();
      unsubLens();
      expect(notices.some((n) => /on the phone/.test(n))).toBe(false);
      expect(headlines).not.toContain('Saved item updated');
      expect(ctx.adapter.callLog.filter((c) => c.method === 'textContainerUpgrade').length).toBe(rebuildsBefore + 1);
      expect(again).toMatchObject({ recheckStatus: 'RECHECKED', result: { kind: 'RECHECK', decision: 'REFRESH_REQUIRED' } });
      expect(again.savedItem?.recheckCount).toBe(2);
      expect(again.notice).toMatch(/^Recheck: now REFRESH_REQUIRED/);
      expect(ctx.shell.getSnapshot().card!.headlineLine).toMatch(/^REFRESH/);
    });

    it('f. a glasses Recheck after invalidation shows the current answer, consistent with the phone row', async () => {
      const ctx = await glassesYes();
      ctx.session.applySyntheticChange('GO_STALE');
      await ctx.phone.recheck(ctx.itemId);
      await settle();
      expectInvalidated(ctx, ctx.yesCard, 'REFRESH_REQUIRED', 2);
      const fresh = await ctx.session.recheck();
      await settle();
      expect(fresh).toMatchObject({ recheckStatus: 'UNCHANGED', result: { kind: 'RECHECK', decision: 'REFRESH_REQUIRED' } });
      expect(fresh.savedItem).toMatchObject({ recheckCount: 2, lastRecheckVerdict: 'REFRESH_REQUIRED' });
      expect(fresh.notice).not.toMatch(/on the phone/);
      expect(ctx.shell.getSnapshot().card!.headlineLine).toMatch(/^REFRESH/);
      const s = ctx.phone.getState();
      expect(wishlistRowView(s, s.data!.wishlist[0]!)).toMatchObject({ decision: fresh.result!.decision, recheckCount: fresh.savedItem!.recheckCount });
    });
  });
});
