import { describe, expect, it } from 'vitest';
import {
  EGRESS_CORRECTION_KEYS, EGRESS_DTO_KEYS, EgressRejectedError, MAX_CORRECTIONS, MAX_TRANSCRIPT_CHARS, buildEgressDto,
} from '../src/interpret/index.ts';
import { SYNTHETIC_SESSION_SNAPSHOT } from '../src/engine/index.ts';

const corr = (i: number) => ({
  phraseNormalized: `phrase${i}`,
  categoryId: i % 2 ? 'dining' : `custom_${i}`,
  updatedAtIso: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
});

describe('interpret egress DTO', () => {
  it('has exactly the four allowlisted keys and nothing financial', () => {
    const dto = buildEgressDto({ locale: 'en', transcript: 'coffee 5 euros', userCategoryCorrections: [corr(1)] });
    expect(Object.keys(dto).sort()).toEqual([...EGRESS_DTO_KEYS].sort());
    expect(Object.keys(dto.userCategoryCorrections[0]!).sort()).toEqual([...EGRESS_CORRECTION_KEYS].sort());
    const json = JSON.stringify(dto);
    for (const banned of ['budget', 'balance', 'cap', 'bill', 'goal', 'verdict', 'safe', 'payday', 'snapshot']) {
      expect(json.toLowerCase()).not.toContain(banned);
    }
  });

  it('ignores extra properties even when a whole snapshot (or hostile fields) is smuggled in', () => {
    const smuggled = {
      ...SYNTHETIC_SESSION_SNAPSHOT,
      locale: 'en' as const,
      transcript: 'coffee 5 euros',
      userCategoryCorrections: [],
      verdict: 'YES',
      balances: [1],
    };
    const dto = buildEgressDto(smuggled);
    expect(Object.keys(dto).sort()).toEqual([...EGRESS_DTO_KEYS].sort());
    const json = JSON.stringify(dto);
    expect(json).not.toContain(SYNTHETIC_SESSION_SNAPSHOT.snapshotId);
    expect(json).not.toContain('balances');
  });

  it('strips extra fields from corrections and drops malformed ones', () => {
    const dto = buildEgressDto({
      locale: 'en',
      transcript: 'x 1 euro',
      userCategoryCorrections: [
        { ...corr(1), secret: 'leak' } as never,
        { phraseNormalized: '', categoryId: 'dining', updatedAtIso: '2026-01-01T00:00:00Z' },
        { phraseNormalized: 'ok', categoryId: 'bad id!', updatedAtIso: '2026-01-01T00:00:00Z' },
        { phraseNormalized: 'ok', categoryId: 'dining', updatedAtIso: 'not-a-date' },
      ],
    });
    expect(dto.userCategoryCorrections).toHaveLength(1);
    expect(JSON.stringify(dto)).not.toContain('leak');
  });

  it('caps corrections at 50, newest first, and allowed ids cover only what is sent', () => {
    const many = Array.from({ length: 80 }, (_, i) => corr(i));
    const dto = buildEgressDto({ locale: 'en', transcript: 'x 1 euro', userCategoryCorrections: many });
    expect(dto.userCategoryCorrections).toHaveLength(MAX_CORRECTIONS);
    expect(dto.userCategoryCorrections[0]!.phraseNormalized).toBe('phrase79');
    expect(dto.allowedCategoryIds).toContain('groceries');
    expect(dto.allowedCategoryIds).toContain('custom_78');
    expect(dto.allowedCategoryIds).not.toContain('custom_0');
  });

  it('rejects empty and over-long transcripts instead of truncating', () => {
    expect(() => buildEgressDto({ locale: 'en', transcript: '   ' })).toThrow(EgressRejectedError);
    expect(() => buildEgressDto({ locale: 'en', transcript: 'a'.repeat(MAX_TRANSCRIPT_CHARS + 1) })).toThrow(EgressRejectedError);
    expect(buildEgressDto({ locale: 'en', transcript: 'a'.repeat(MAX_TRANSCRIPT_CHARS) }).transcript).toHaveLength(MAX_TRANSCRIPT_CHARS);
  });

  it('returns frozen output', () => {
    const dto = buildEgressDto({ locale: 'en', transcript: 'x 1 euro' });
    expect(Object.isFrozen(dto)).toBe(true);
    expect(Object.isFrozen(dto.allowedCategoryIds)).toBe(true);
  });

  it('rejects an unsupported runtime locale', () => {
    expect(() => buildEgressDto({ locale: 'de' as never, transcript: 'x 1 euro' })).toThrow(EgressRejectedError);
  });
});
