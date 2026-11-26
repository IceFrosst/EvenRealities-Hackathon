import { describe, expect, it } from 'vitest';
import { CHAINS, COPY, OnboardingModel, validateEvmAddress } from '../src/onboarding/index.ts';

const ADDR = '0x' + 'ab12'.repeat(10);

describe('onboarding chains and address', () => {
  it('offers Ethereum, Base and Arbitrum One with fixed IDs and no default', () => {
    expect(CHAINS.map((c) => [c.id, c.label, c.chainId])).toEqual([
      ['ethereum', 'Ethereum', 1],
      ['base', 'Base', 8453],
      ['arbitrum', 'Arbitrum One', 42161],
    ]);
    expect(new OnboardingModel().chain).toBeNull();
  });
  it('validates address format without echoing input', () => {
    expect(validateEvmAddress(ADDR)).toEqual({ ok: true });
    expect(validateEvmAddress(`  ${ADDR} `)).toEqual({ ok: true });
    for (const bad of ['', '0x123', ADDR.slice(2), '0x' + 'g'.repeat(40), ADDR + '00', '0x' + '0'.repeat(40)]) {
      const r = validateEvmAddress(bad);
      expect(r.ok).toBe(false);
      if (!r.ok && bad.length > 5) expect(r.error).not.toContain(bad);
    }
  });
  it('wallet draft requires an explicit chain and a valid address', () => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    expect(Object.keys(m.validateSource()).sort()).toEqual(['address', 'chain']);
    expect(m.next()).toBe(false);
    m.setAddress(ADDR);
    expect(m.validateSource()).toEqual({ chain: COPY.chainRequired });
    expect(m.next()).toBe(false);
    m.setChain('base');
    expect(m.next()).toBe(true);
    expect(m.step).toBe(2);
  });
  it('ignores unknown chains', () => {
    const m = new OnboardingModel();
    m.setChain('solana' as never);
    expect(m.chain).toBeNull();
  });
});

describe('onboarding flow and copy', () => {
  it('completes with demo and no AI; back and chain change work', () => {
    const m = new OnboardingModel();
    expect(m.source).toBe('demo');
    expect(m.next()).toBe(true);
    m.continueWithoutAi();
    expect(m.step).toBe('done');
    const w = new OnboardingModel();
    w.setSource('wallet');
    w.setChain('ethereum');
    w.setAddress(ADDR);
    w.next();
    w.back();
    expect(w.step).toBe(1);
    w.setChain('arbitrum');
    expect(w.next()).toBe(true);
    expect(w.chain).toBe('arbitrum');
    expect(w.effectiveData()).toBe('demo');
  });
  it('skip needs nothing and drops wallet draft', () => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    m.setChain('base');
    m.setAddress(ADDR);
    m.skip();
    expect(m.step).toBe('done');
    expect(m.summary()).toMatchObject({ source: 'demo', chain: null, hasAddress: false, skipped: true });
  });
  it('never exposes the address in serialised state', () => {
    const m = new OnboardingModel();
    m.setAddress(ADDR);
    expect(JSON.stringify(m)).not.toContain(ADDR);
    expect(JSON.stringify(Object.entries(m))).not.toContain(ADDR);
  });
  it('plan and ChatGPT copy is truthful and unavailable', () => {
    expect(COPY.managedPlan).toContain('$2/month or $20/year (save $4)');
    expect(COPY.managedStatus).toMatch(/Planned, unavailable/);
    expect(COPY.chatgptButton).toBe('Sign in with ChatGPT');
    expect(COPY.chatgptStatus).toMatch(/Unavailable.*not signed in/);
    expect(COPY.noAiButton).toBe('Continue without AI');
    expect(COPY.etherfiStatus).toMatch(/Not connected/);
    expect(COPY.etherfiGuide.join(' ')).toMatch(/read-only Balances/);
    expect(COPY.walletNotice).toMatch(/does not query or read on-chain balances/);
    expect(COPY.walletNotice).toMatch(/synthetic checkout/);
  });
});
