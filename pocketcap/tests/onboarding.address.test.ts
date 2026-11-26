import { describe, expect, it } from 'vitest';
import {
  CHAINS,
  COPY,
  crc16Ccitt,
  decodeBase58,
  encodeBase58,
  validateAddress,
  validateSolanaAddress,
  validateTonAddress,
} from '../src/onboarding/index.ts';

const EVM = '0x' + 'ab12'.repeat(10);
// Public, well-known program/mint keys (not user wallets) used as format vectors only.
const SOL_WSOL = 'So11111111111111111111111111111111111111112';
const SOL_TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
// Public TON mainnet address in bounceable (EQ) and non-bounceable (UQ) forms.
const TON_EQ = 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N';
const TON_UQ = 'UQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqEBI';
const TON_ELECTOR = 'Ef8zMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzM0vF'; // masterchain (-1)

/** Builds a TON user-friendly address from parts with a correct CRC (independent of the validator). */
function ton(flag: number, workchain: number, hash: Uint8Array, alphabet: 'base64' | 'base64url' = 'base64url'): string {
  const b = new Uint8Array(36);
  b[0] = flag;
  b[1] = workchain & 0xff;
  b.set(hash, 2);
  const crc = crc16Ccitt(b.subarray(0, 34));
  b[34] = crc >> 8;
  b[35] = crc & 0xff;
  return Buffer.from(b).toString(alphabet);
}
const HASH = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 251) & 0xff);

describe('CRC16-CCITT', () => {
  it('matches the XMODEM check value and real TON addresses', () => {
    expect(crc16Ccitt(new TextEncoder().encode('123456789'))).toBe(0x31c3);
    expect(crc16Ccitt(new Uint8Array())).toBe(0);
    for (const a of [TON_EQ, TON_UQ, TON_ELECTOR]) {
      const b = Buffer.from(a, 'base64url');
      expect(crc16Ccitt(b.subarray(0, 34))).toBe(b.readUInt16BE(34));
    }
  });
});

describe('Base58 (Solana)', () => {
  it('decodes real keys to 32 bytes and round-trips canonically', () => {
    for (const k of [SOL_WSOL, SOL_TOKEN]) {
      const b = decodeBase58(k);
      expect(b?.length).toBe(32);
      expect(encodeBase58(b!)).toBe(k);
    }
    for (let n = 0; n < 200; n += 1) {
      const b = Uint8Array.from({ length: 32 }, (_, i) => (i < n % 5 ? 0 : (n * 131 + i * 17) & 0xff));
      expect(Array.from(decodeBase58(encodeBase58(b))!)).toEqual(Array.from(b));
    }
  });
  it('preserves leading zero bytes as leading 1s', () => {
    expect(Array.from(decodeBase58('1112')!)).toEqual([0, 0, 0, 1]);
    expect(decodeBase58('1'.repeat(32))!.every((x) => x === 0)).toBe(true);
  });
  it('rejects non-alphabet characters and is case-sensitive', () => {
    for (const ch of ['0', 'O', 'I', 'l', '+', '/', ' ', '_', 'é']) expect(decodeBase58(`2${ch}2`)).toBeNull();
    expect(decodeBase58('')).toBeNull();
    // Case changes give a different (or invalid) key; never normalised.
    expect(validateSolanaAddress(SOL_TOKEN.toUpperCase())).toEqual({ ok: false, error: COPY.solanaInvalid });
    const swapped = 'tOKENKEGqFEzYINwajNBgkpfxcwUbVF9sS623vq5da';
    const a = decodeBase58(swapped);
    expect(a === null || Buffer.from(a).toString('hex') !== Buffer.from(decodeBase58(SOL_TOKEN)!).toString('hex')).toBe(true);
  });
  it('validates Solana addresses: exactly 32 bytes, not all zero', () => {
    expect(validateSolanaAddress(SOL_WSOL)).toEqual({ ok: true });
    expect(validateSolanaAddress(` ${SOL_TOKEN}\n`)).toEqual({ ok: true });
    expect(validateSolanaAddress('1'.repeat(32))).toEqual({ ok: false, error: COPY.solanaZero });
    expect(validateSolanaAddress('')).toEqual({ ok: false, error: COPY.addressRequired });
    expect(validateSolanaAddress(EVM)).toEqual({ ok: false, error: COPY.solanaNotEvm });
    const b33 = new Uint8Array(33).fill(7);
    const b31 = new Uint8Array(31).fill(7);
    for (const bad of [encodeBase58(b33), encodeBase58(b31), SOL_WSOL.slice(0, -1), SOL_WSOL + '2', SOL_TOKEN.replace('k', 'l'), 'x'.repeat(200)]) {
      const r = validateSolanaAddress(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).not.toContain(bad);
    }
    // 33-byte value that would still fit the 32..44 length window must fail on decoded length.
    const near = encodeBase58(Uint8Array.from([1, ...new Uint8Array(32).fill(0)]));
    expect(near.length).toBeLessThanOrEqual(44);
    expect(validateSolanaAddress(near)).toEqual({ ok: false, error: COPY.solanaInvalid });
  });
});

describe('TON user-friendly addresses', () => {
  it('accepts mainnet basechain bounceable and non-bounceable, both alphabets', () => {
    expect(validateTonAddress(TON_EQ)).toEqual({ ok: true });
    expect(validateTonAddress(TON_UQ)).toEqual({ ok: true });
    const std = ton(0x11, 0, HASH, 'base64');
    const url = ton(0x51, 0, HASH, 'base64url');
    expect(std).toMatch(/[+/]/);
    expect(url).toMatch(/[-_]/);
    expect(std.length).toBe(48);
    expect(validateTonAddress(std)).toEqual({ ok: true });
    expect(validateTonAddress(url)).toEqual({ ok: true });
    expect(validateTonAddress(ton(0x11, 0, HASH, 'base64url'))).toEqual({ ok: true });
  });
  it('rejects testnet flags', () => {
    expect(validateTonAddress(ton(0x91, 0, HASH))).toEqual({ ok: false, error: COPY.tonTestnet });
    expect(validateTonAddress(ton(0xd1, 0, HASH))).toEqual({ ok: false, error: COPY.tonTestnet });
  });
  it('rejects unsupported workchains and unknown flags', () => {
    expect(validateTonAddress(TON_ELECTOR)).toEqual({ ok: false, error: COPY.tonWorkchain });
    expect(validateTonAddress(ton(0x11, -1, HASH))).toEqual({ ok: false, error: COPY.tonWorkchain });
    expect(validateTonAddress(ton(0x11, 7, HASH))).toEqual({ ok: false, error: COPY.tonWorkchain });
    for (const f of [0x00, 0x10, 0x12, 0x31, 0x50, 0xff]) expect(validateTonAddress(ton(f, 0, HASH))).toEqual({ ok: false, error: COPY.tonInvalid });
    expect(validateTonAddress(ton(0x11, 0, new Uint8Array(32)))).toEqual({ ok: false, error: COPY.tonZero });
  });
  it('rejects bad checksum, length, padding, mixed alphabets and raw form', () => {
    const flipped = TON_EQ.slice(0, 10) + (TON_EQ[10] === 'A' ? 'B' : 'A') + TON_EQ.slice(11);
    expect(validateTonAddress(flipped)).toEqual({ ok: false, error: COPY.tonChecksum });
    const std = ton(0x11, 0, HASH, 'base64');
    const mixed = std.replace(/[A-Za-z0-9]/, '_');
    expect(mixed).toMatch(/[+/]/);
    expect(mixed).toMatch(/_/);
    expect(validateTonAddress(mixed)).toEqual({ ok: false, error: COPY.tonInvalid });
    for (const bad of [TON_EQ.slice(0, 47), TON_EQ + 'A', TON_EQ.slice(0, 46) + '==', TON_EQ.slice(0, 47) + '=', TON_EQ.replace('E', ' '), 'é'.repeat(48)]) {
      const r = validateTonAddress(bad);
      expect(r).toEqual({ ok: false, error: COPY.tonInvalid });
    }
    expect(validateTonAddress('0:' + 'ab'.repeat(32))).toEqual({ ok: false, error: COPY.tonRaw });
    expect(validateTonAddress('-1:' + 'ab'.repeat(32))).toEqual({ ok: false, error: COPY.tonRaw });
    expect(validateTonAddress(EVM)).toEqual({ ok: false, error: COPY.tonNotEvm });
    expect(validateTonAddress('')).toEqual({ ok: false, error: COPY.addressRequired });
  });
});

describe('validateAddress dispatches on the chosen chain only', () => {
  it('EVM chains accept the same 0x address and reject non-EVM input', () => {
    for (const c of CHAINS.filter((x) => x.family === 'evm')) {
      expect(validateAddress(c.id, EVM)).toEqual({ ok: true });
      for (const bad of [SOL_WSOL, TON_EQ, '0x' + '0'.repeat(40)]) expect(validateAddress(c.id, bad).ok).toBe(false);
    }
  });
  it('Avalanche rejects X-/P-/C- bech32 forms with C-Chain guidance', () => {
    for (const a of ['X-avax1abcdefghjklmnpqrstuvwxyz023456789acdef', 'P-avax1abcdef', 'p-avax1abcdef', 'C-avax1abcdef']) {
      expect(validateAddress('avalanche', a)).toEqual({ ok: false, error: COPY.avalancheXP });
    }
    expect(COPY.avalancheXP).toMatch(/C-Chain address: 0x/);
    expect(validateAddress('ethereum', 'X-avax1abcdef')).toEqual({ ok: false, error: COPY.addressInvalid });
  });
  it('non-EVM chains reject EVM input and accept their own format', () => {
    expect(validateAddress('solana', SOL_TOKEN)).toEqual({ ok: true });
    expect(validateAddress('solana', EVM)).toEqual({ ok: false, error: COPY.solanaNotEvm });
    expect(validateAddress('ton', TON_UQ)).toEqual({ ok: true });
    expect(validateAddress('ton', EVM)).toEqual({ ok: false, error: COPY.tonNotEvm });
    expect(validateAddress('ton', SOL_TOKEN)).toEqual({ ok: false, error: COPY.tonInvalid });
    expect(validateAddress('solana', TON_EQ).ok).toBe(false);
  });
  it('bounds very long input and unknown chains', () => {
    expect(validateAddress('solana', '2'.repeat(10_000))).toEqual({ ok: false, error: COPY.solanaInvalid });
    expect(validateAddress('ton', 'A'.repeat(10_000))).toEqual({ ok: false, error: COPY.tonInvalid });
    expect(validateAddress('base', 'a'.repeat(10_000))).toEqual({ ok: false, error: COPY.addressInvalid });
    expect(validateAddress('polygon' as never, EVM)).toEqual({ ok: false, error: COPY.chainRequired });
  });
});
