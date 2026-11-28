import { describe, expect, it } from 'vitest';
import { CHAINS, COPY, OnboardingModel, chainById, validateEvmAddress } from '../src/onboarding/index.ts';

const ADDR = '0x' + 'ab12'.repeat(10);
const SOL = 'So11111111111111111111111111111111111111112';
const TON = 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N';

describe('onboarding chains and address', () => {
  it('offers seven explicit mainnets with fixed IDs and no default', () => {
    expect(CHAINS.map((c) => [c.id, c.label, c.family, c.chainId])).toEqual([
      ['ethereum', 'Ethereum', 'evm', 1],
      ['base', 'Base', 'evm', 8453],
      ['arbitrum', 'Arbitrum One', 'evm', 42161],
      ['avalanche', 'Avalanche C-Chain', 'evm', 43114],
      ['robinhood', 'Robinhood Chain', 'evm', 4663],
      ['solana', 'Solana Mainnet', 'solana', null],
      ['ton', 'TON Mainnet', 'ton', null],
    ]);
    expect(Object.isFrozen(CHAINS) && CHAINS.every((c) => Object.isFrozen(c))).toBe(true);
    expect(new OnboardingModel().chain).toBeNull();
    expect(chainById(null)).toBeUndefined();
  });
  it('has dynamic per-network guidance that never mentions unsupported formats as accepted', () => {
    for (const c of CHAINS) expect(c.hint.length).toBeGreaterThan(20);
    expect(chainById('avalanche')?.hint).toMatch(/X-Chain and P-Chain addresses .* are not supported/);
    expect(chainById('solana')?.hint).toMatch(/Base58.*case-sensitive/);
    expect(chainById('ton')?.hint).toMatch(/48-character.*Testnet and raw 0:… addresses are not accepted/);
    expect(chainById('robinhood')?.hint).toMatch(/not a Robinhood brokerage account/);
    for (const id of ['ethereum', 'base', 'arbitrum', 'avalanche', 'robinhood'] as const) expect(chainById(id)?.hint).toMatch(/never guesses the network/);
  });
  it('validates EVM address format without echoing input', () => {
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
  it('never infers the chain from the address, for any family', () => {
    for (const a of [ADDR, SOL, TON]) {
      const m = new OnboardingModel();
      m.setSource('wallet');
      m.setAddress(a);
      expect(m.validateSource()).toEqual({ chain: COPY.chainRequired });
      expect(m.chain).toBeNull();
    }
  });
  it.each([
    ['avalanche', ADDR],
    ['robinhood', ADDR],
    ['solana', SOL],
    ['ton', TON],
  ] as const)('accepts a valid %s address', (chain, addr) => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    m.setChain(chain);
    m.setAddress(addr);
    expect(m.next()).toBe(true);
    expect(m.summary()).toMatchObject({ chain, hasAddress: true });
  });
  it.each([
    ['ethereum', SOL, COPY.addressInvalid],
    ['robinhood', TON, COPY.addressInvalid],
    ['avalanche', 'X-avax1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq', COPY.avalancheXP],
    ['avalanche', 'P-avax1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq', COPY.avalancheXP],
    ['solana', ADDR, COPY.solanaNotEvm],
    ['solana', TON, COPY.solanaInvalid],
    ['ton', ADDR, COPY.tonNotEvm],
    ['ton', SOL, COPY.tonInvalid],
  ] as const)('blocks wrong-chain input on %s with guidance', (chain, addr, error) => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    m.setChain(chain);
    m.setAddress(addr);
    expect(m.validateSource()).toEqual({ address: error });
    expect(error).not.toContain(addr);
    expect(m.next()).toBe(false);
  });
  it('ignores unknown chains', () => {
    const m = new OnboardingModel();
    m.setChain('polygon' as never);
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
  it('switching an EVM draft to a non-EVM chain re-validates against the new chain', () => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    m.setChain('avalanche');
    m.setAddress(ADDR);
    expect(m.validateSource()).toEqual({});
    m.setChain('solana');
    expect(m.validateSource()).toEqual({ address: COPY.solanaNotEvm });
  });
  it('Robinhood guide is a non-blocking guide that keeps demo data', () => {
    const m = new OnboardingModel();
    m.setSource('robinhood');
    expect(m.validateSource()).toEqual({});
    expect(m.next()).toBe(true);
    expect(m.effectiveData()).toBe('demo');
  });
  it('skip needs nothing and drops wallet draft', () => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    m.setChain('ton');
    m.setAddress(TON);
    m.skip();
    expect(m.step).toBe('done');
    expect(m.summary()).toMatchObject({ source: 'demo', chain: null, hasAddress: false, skipped: true, homeCurrency: 'EUR' });
  });
  it('skipToPlan resets draft to demo and enters step 2 without completing onboarding; back clears skipped', () => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    m.setChain('ton');
    m.setAddress(TON);
    m.skipToPlan();
    expect(m.summary()).toMatchObject({ step: 2, source: 'demo', chain: null, hasAddress: false, skipped: true, homeCurrency: 'EUR' });
    expect(m.homeCurrencyLocked).toBe(false);
    m.back();
    expect(m.step).toBe(1);
    expect(m.skipped).toBe(false);
    expect(m.next()).toBe(true);
    m.complete();
    expect(m.step).toBe('done');
    expect(m.homeCurrencyLocked).toBe(true);
  });
  it('Skip on the glasses tip keeps the chosen source and address (Settings > Change shows the same draft)', () => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    m.setChain('base');
    m.setAddress(ADDR);
    expect(m.next()).toBe(true);
    m.continueWithoutAi(); // what Skip does on the tip
    expect(m.summary()).toMatchObject({ step: 'done', source: 'wallet', chain: 'base', hasAddress: true, skipped: false });
    m.reset();
    expect(m.validateSource()).toEqual({}); // the address the view still shows is the one the model holds
  });
  it('a remembered setup restores the choice only: never an address, skipped means sample data', () => {
    const m = new OnboardingModel();
    m.restore({ source: 'wallet', chain: 'ton', skipped: false });
    expect(m.summary()).toEqual({ step: 'done', source: 'wallet', chain: 'ton', hasAddress: false, skipped: false, homeCurrency: 'EUR' });
    const s = new OnboardingModel();
    s.restore({ source: 'etherfi', chain: 'base', skipped: true });
    expect(s.summary()).toEqual({ step: 'done', source: 'demo', chain: null, hasAddress: false, skipped: true, homeCurrency: 'EUR' });
  });
  it.each([ADDR, SOL, TON])('never exposes the address %s in serialised state', (a) => {
    const m = new OnboardingModel();
    m.setSource('wallet');
    m.setAddress(a);
    expect(JSON.stringify(m)).not.toContain(a);
    expect(JSON.stringify(Object.entries(m))).not.toContain(a);
    expect(String(Object.keys(m))).not.toContain(a);
  });
  it('the first run offers no unavailable AI providers; no plan price in the first run', () => {
    // ChatGPT / OpenRouter are not built: the first run does not show them at all.
    expect(JSON.stringify(COPY)).not.toMatch(/ChatGPT|OpenRouter|api key|password|pay now/i);
    expect(COPY.soon).toBe('Soon');
    // The paid plan is mentioned only in Settings > Explanations (src/phone/messages.ts).
    expect(JSON.stringify(COPY)).not.toMatch(/\$\d|per month|\/month|\/year/);
    expect(COPY.etherfiStatus).toMatch(/Not connected/);
    expect(COPY.etherfiGuide.join(' ')).toMatch(/read-only Balances/);
    expect(COPY.walletNotice).toMatch(/does not query or read on-chain balances/);
    expect(COPY.walletNotice).toMatch(/sample data/);
    expect(COPY).not.toHaveProperty('welcomeSample');
  });
  it('Robinhood copy: brokerage unsupported, Wallet addresses only, no Avalanche/TON claim', () => {
    const g = COPY.robinhoodGuide.join(' ');
    expect(g).toMatch(/brokerage and custodial accounts are not supported/);
    expect(g).toMatch(/cash, stocks or crypto held in the Robinhood app/);
    expect(g).toMatch(/Robinhood Wallet is a separate self-custody wallet/);
    expect(g).toMatch(/including Robinhood Chain/);
    expect(COPY.robinhoodStatus).toMatch(/Not connected/);
    const all = [g, COPY.robinhoodStatus, COPY.robinhoodHandoff, COPY.robinhoodToWallet, COPY.robinhoodLabel].join(' ');
    expect(all).not.toMatch(/Avalanche|TON|Solana/);
  });
});
