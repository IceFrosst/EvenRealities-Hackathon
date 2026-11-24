import { describe, expect, it } from 'vitest';
import {
  ContractValidationError,
  SUPPORTED_LOCALES,
  assertEurCurrency,
  assertPositiveEurCents,
  assertSupportedLocale,
  formatEurCentsPlain,
  validateBudgetSnapshot,
  validateCashConfirmRequest,
  validateCashDraft,
  validateCashUndoRequest,
  validateExplainRequest,
  validateExplainResponse,
  validatePurchaseIntent,
  validateVerdictResult,
  validateWishlistItem,
  validateWishlistSaveRequest,
} from '../src/contracts/index.ts';

const VALID_FACTS = {
  verdict: 'NO' as const,
  reasonCode: 'GOAL_AT_RISK' as const,
  amountCents: 4250,
  currency: 'EUR' as const,
  categoryId: 'dining',
  safeBeforeCents: 3000,
  safeAfterCents: -1250,
  preExistingShortfallCents: 0,
  projectedShortfallCents: 1250,
  goalImpactCents: -1250,
  dataMode: 'SYNTHETIC_SESSION' as const,
};

describe('M1 Frozen Core Contracts', () => {
  it('enforces integer-cent EUR checks and rejects floats, NaN, <=0, and non-EUR', () => {
    expect(assertPositiveEurCents(4250, 'amountCents')).toBe(4250);
    expect(formatEurCentsPlain(4250)).toBe('€42.50');
    expect(formatEurCentsPlain(-1250)).toBe('-€12.50');

    for (const bad of [42.5, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, '4250']) {
      expect(() => assertPositiveEurCents(bad, 'amountCents')).toThrow(ContractValidationError);
    }

    expect(assertEurCurrency('EUR', 'currency')).toBe('EUR');
    expect(() => assertEurCurrency('USD', 'currency')).toThrow(ContractValidationError);
    expect(() => assertEurCurrency('LTL', 'currency')).toThrow(ContractValidationError);
  });

  it('enforces exact 7 SupportedLocale values and rejects Lithuanian (lt)', () => {
    expect(SUPPORTED_LOCALES).toEqual(['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn']);
    for (const loc of SUPPORTED_LOCALES) {
      expect(assertSupportedLocale(loc)).toBe(loc);
    }
    expect(() => assertSupportedLocale('lt')).toThrow(ContractValidationError);
    expect(() => assertSupportedLocale('de')).toThrow(ContractValidationError);
  });

  it('validates BudgetSnapshot and rejects unknown dataMode, non-EUR accounts, or invalid freshnessMaxAgeSeconds', () => {
    const validSnapshot = {
      schemaVersion: '1',
      snapshotId: 'snap-1',
      dataMode: 'SYNTHETIC_SESSION',
      asOfIso: '2026-11-24T20:00:00Z',
      nextPaydayIso: '2026-11-30T08:00:00Z',
      freshnessMaxAgeSeconds: 3600,
      accounts: [
        {
          id: 'acct-main',
          name: 'Synthetic Checking',
          type: 'BANK_EUR',
          currency: 'EUR',
          balanceCents: 20000,
          includedInSpendable: true,
        },
      ],
      activeHolds: [],
      postedDebits: [],
      recurringBills: [],
      protectedGoals: [],
      categoryCaps: [],
      userCategoryCorrections: [],
    };
    expect(validateBudgetSnapshot(validSnapshot).dataMode).toBe('SYNTHETIC_SESSION');

    expect(() =>
      validateBudgetSnapshot({ ...validSnapshot, dataMode: 'LIVE_REVOLUT' }),
    ).toThrow(ContractValidationError);

    expect(() =>
      validateBudgetSnapshot({
        ...validSnapshot,
        accounts: [{ ...validSnapshot.accounts[0], balanceCents: 200.5 }],
      }),
    ).toThrow(ContractValidationError);

    for (const badAge of [0, -10, 12.5, Number.NaN]) {
      expect(() =>
        validateBudgetSnapshot({ ...validSnapshot, freshnessMaxAgeSeconds: badAge }),
      ).toThrow(ContractValidationError);
    }
  });

  it('validates PurchaseIntent and VerdictResult with mutually exclusive reasonCode and saveForLater rule', () => {
    const intent = validatePurchaseIntent({
      schemaVersion: '1',
      intentId: 'int-1',
      amountCents: 4250,
      currency: 'EUR',
      categoryId: 'dining',
      categoryConfidence: 'HIGH',
      locale: 'en',
      requestedAtIso: '2026-11-24T20:01:00Z',
    });
    expect(intent.amountCents).toBe(4250);

    const noVerdict = validateVerdictResult({
      schemaVersion: '1',
      verdict: 'NO',
      reasonCode: 'GOAL_AT_RISK',
      amountCents: 4250,
      currency: 'EUR',
      categoryId: 'dining',
      safeBeforeCents: 3000,
      safeAfterCents: -1250,
      preExistingShortfallCents: 0,
      projectedShortfallCents: 1250,
      goalImpactCents: -1250,
      affectedGoalName: 'Laptop',
      saveForLaterEligible: true,
      evaluatedAtIso: '2026-11-24T20:01:01Z',
      dataMode: 'KEYLESS_FIXTURE',
    });
    expect(noVerdict.saveForLaterEligible).toBe(true);

    // Mismatched reasonCode for YES must fail
    expect(() =>
      validateVerdictResult({
        ...noVerdict,
        verdict: 'YES',
        reasonCode: 'GOAL_AT_RISK',
        saveForLaterEligible: false,
      }),
    ).toThrow(ContractValidationError);

    // saveForLaterEligible = true on YES must fail
    expect(() =>
      validateVerdictResult({
        ...noVerdict,
        verdict: 'YES',
        reasonCode: 'WITHIN_SAFE_SPEND',
        saveForLaterEligible: true,
      }),
    ).toThrow(ContractValidationError);

    // saveForLaterEligible = false on NO must fail
    expect(() =>
      validateVerdictResult({
        ...noVerdict,
        saveForLaterEligible: false,
      }),
    ).toThrow(ContractValidationError);
  });

  it('enforces strict ExplainRequest allowlist and ExplainResponse provider vs verified_facts_fallback rules', () => {
    const validReq = {
      schemaVersion: '1',
      provider: 'claude',
      locale: 'fr',
      facts: VALID_FACTS,
    };
    expect(validateExplainRequest(validReq).provider).toBe('claude');

    // Reject unknown top-level key
    expect(() =>
      validateExplainRequest({ ...validReq, extraField: 'nope' }),
    ).toThrow(/unknown field/i);

    // Reject raw bank history / merchant / IBAN / name / transcript in facts
    for (const piiKey of ['rawHistory', 'merchant', 'name', 'iban', 'spokenTranscript']) {
      expect(() =>
        validateExplainRequest({
          ...validReq,
          facts: { ...VALID_FACTS, [piiKey]: 'sensitive' },
        }),
      ).toThrow(/unknown field/i);
    }

    // Reject Lithuanian in ExplainRequest
    expect(() =>
      validateExplainRequest({ ...validReq, locale: 'lt' }),
    ).toThrow(ContractValidationError);

    // ExplainResponse: provider without fallbackReason passes
    const providerResp = validateExplainResponse({
      schemaVersion: '1',
      provider: 'claude',
      locale: 'en',
      explanationText: 'Protects Laptop goal.',
      source: 'provider',
    });
    expect(providerResp.source).toBe('provider');

    // ExplainResponse: provider WITH fallbackReason fails
    expect(() =>
      validateExplainResponse({
        schemaVersion: '1',
        provider: 'claude',
        locale: 'en',
        explanationText: 'Protects Laptop goal.',
        source: 'provider',
        fallbackReason: 'timeout',
      }),
    ).toThrow(ContractValidationError);

    // ExplainResponse: verified_facts_fallback WITH fallbackReason passes
    const fallbackResp = validateExplainResponse({
      schemaVersion: '1',
      provider: 'openai',
      locale: 'es',
      explanationText: 'Protege meta Laptop.',
      source: 'verified_facts_fallback',
      fallbackReason: 'keyless_fixture',
    });
    expect(fallbackResp.fallbackReason).toBe('keyless_fixture');

    // ExplainResponse: verified_facts_fallback WITHOUT fallbackReason fails
    expect(() =>
      validateExplainResponse({
        schemaVersion: '1',
        provider: 'openai',
        locale: 'es',
        explanationText: 'Protege meta Laptop.',
        source: 'verified_facts_fallback',
      }),
    ).toThrow(ContractValidationError);
  });

  it('validates separate read-only WishlistItem/WishlistSaveRequest (NO-only reasonCode) vs mutating CashDraft/Confirm/Undo contracts', () => {
    const validWish = {
      schemaVersion: '1',
      itemId: 'w-1',
      amountCents: 4250,
      currency: 'EUR',
      categoryId: 'dining',
      locale: 'en',
      savedAtIso: '2026-11-24T20:02:00Z',
      sourceVerdict: 'NO',
      sourceReasonCode: 'GOAL_AT_RISK',
      recheckCount: 0,
    };
    const wish = validateWishlistItem(validWish);
    expect(wish.sourceVerdict).toBe('NO');

    const validWishSaveReq = {
      schemaVersion: '1',
      itemId: 'w-1',
      amountCents: 4250,
      currency: 'EUR',
      categoryId: 'dining',
      locale: 'en',
      sourceReasonCode: 'CATEGORY_CAP_EXCEEDED',
      idempotencyKey: 'idem-wish-1',
    };
    expect(validateWishlistSaveRequest(validWishSaveReq).sourceReasonCode).toBe(
      'CATEGORY_CAP_EXCEEDED',
    );

    // Reject non-NO sourceReasonCode in both WishlistItem and WishlistSaveRequest
    for (const nonNoReason of ['WITHIN_SAFE_SPEND', 'AMBIGUOUS_INPUT', 'UNCERTAIN_DATA']) {
      expect(() =>
        validateWishlistItem({ ...validWish, sourceReasonCode: nonNoReason }),
      ).toThrow(ContractValidationError);
      expect(() =>
        validateWishlistSaveRequest({ ...validWishSaveReq, sourceReasonCode: nonNoReason }),
      ).toThrow(ContractValidationError);
    }

    const draft = validateCashDraft({
      schemaVersion: '1',
      draftId: 'cd-1',
      amountCents: 850,
      currency: 'EUR',
      categoryId: 'coffee',
      locale: 'es',
      createdAtIso: '2026-11-24T20:03:00Z',
    });
    expect(draft.amountCents).toBe(850);

    const confirm = validateCashConfirmRequest({
      schemaVersion: '1',
      draftId: 'cd-1',
      idempotencyKey: 'idem-confirm-1',
      payloadHash: 'sha256:abc',
    });
    expect(confirm.idempotencyKey).toBe('idem-confirm-1');

    const undo = validateCashUndoRequest({
      schemaVersion: '1',
      entryId: 'ce-1',
      idempotencyKey: 'idem-undo-1',
      reason: 'USER_UNDO',
    });
    expect(undo.entryId).toBe('ce-1');

    expect(() =>
      validateCashConfirmRequest({ ...confirm, idempotencyKey: '   ' }),
    ).toThrow(ContractValidationError);
  });
});
