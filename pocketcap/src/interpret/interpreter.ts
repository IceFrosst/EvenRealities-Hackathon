/**
 * Interpreter interface + the keyless LocalOnly implementation (hardened Arm A).
 * The interpreter never receives a budget snapshot: only the transcript, locale and the user's taught
 * phrases. The output is a PurchaseIntent (or CLARIFY) for the unchanged `evaluatePurchase`.
 * LocalOnly makes ZERO network calls. The model-backed variant takes an INJECTED client (no provider wired).
 */
import type { SupportedCurrency, SupportedLocale, UserCategoryCorrection } from '../contracts/index.ts';
import { parseTranscript } from '../checkout/parse.ts';
import { parseLocaleTranscript } from '../i18n/checkout/index.ts';
import { buildEgressDto, EgressRejectedError, type EgressDto } from './egress.ts';
import { INTERPRETER_CLOUD_ENABLED } from './flags.ts';
import { closedWorldAmountGate } from '../i18n/checkout/closedWorld.ts';
import { hasCurrencyViolation, hasDerivedTotalCue } from './guards.ts';
import { buildIntent, validateModelOutput, type InterpretOutcome } from './validator.ts';

export interface InterpretRequest {
  readonly transcript: string;
  readonly locale: SupportedLocale;
  readonly requestId: string;
  readonly nowIso: string;
  readonly userCategoryCorrections: readonly UserCategoryCorrection[];
  /** Home currency of the budget (default EUR). Never sent to a model: it only parameterises the local parsers/guards. */
  readonly homeCurrency?: SupportedCurrency;
}

export interface Interpreter {
  readonly mode: 'LOCAL_ONLY' | 'MODEL_VALIDATED';
  interpret(req: InterpretRequest): Promise<InterpretOutcome>;
}

export function createLocalOnlyInterpreter(): Interpreter {
  return {
    mode: 'LOCAL_ONLY',
    interpret(req: InterpretRequest): Promise<InterpretOutcome> {
      return Promise.resolve(interpretLocally(req));
    },
  };
}

/** Hardened Arm A: the deterministic parser plus the shared currency / derived-total guards. */
export function interpretLocally(req: InterpretRequest): InterpretOutcome {
  const fail = (reason: Extract<InterpretOutcome, { kind: 'CLARIFY' }>['reason'], c: readonly string[] = []): InterpretOutcome =>
    ({ kind: 'CLARIFY', reason, candidateCategoryIds: c, source: 'LOCAL_ONLY' });
  const home = req.homeCurrency ?? 'EUR';
  if (hasCurrencyViolation(req.transcript, req.locale, home)) return fail('CURRENCY');
  if (hasDerivedTotalCue(req.transcript, req.locale, home)) return fail('DERIVED_TOTAL');
  // Closed-world gate first: one modelled amount expression in the whole utterance, else AMBIGUOUS_AMOUNT.
  if (!closedWorldAmountGate(req.transcript, req.locale, home).ok) return fail('AMBIGUOUS_AMOUNT');
  const parsed =
    req.locale === 'en'
      ? parseTranscript(req.transcript, req.locale, req.userCategoryCorrections, home)
      : parseLocaleTranscript(req.transcript, req.locale, req.userCategoryCorrections, home);
  if (!parsed.ok) return fail(parsed.reason, parsed.candidateCategoryIds);
  const cat = parsed.category;
  try {
    return {
      kind: 'INTENT',
      source: 'LOCAL_ONLY',
      intent: buildIntent(req, parsed.amountCents, cat.categoryId, cat.confidence === 'AMBIGUOUS' ? cat.candidateCategoryIds : []),
    };
  } catch {
    return fail('SCHEMA_INVALID');
  }
}

/** Injected transport. Resolves to the model's parsed JSON object; throws/rejects on transport failure. */
export type ModelClient = (dto: EgressDto, opts: { readonly signal: AbortSignal }) => Promise<unknown>;

export const DEFAULT_MODEL_TIMEOUT_MS = 2000;

/**
 * Model + validator. Transport failure/timeout -> fallback (LocalOnly). A model RESPONSE that fails any
 * validator gate -> CLARIFY, never the fallback.
 */
export function createModelValidatedInterpreter(args: {
  readonly client: ModelClient;
  readonly fallback: Interpreter;
  readonly timeoutMs?: number;
}): Interpreter {
  const timeoutMs = args.timeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS;
  return {
    mode: 'MODEL_VALIDATED',
    async interpret(req: InterpretRequest): Promise<InterpretOutcome> {
      let dto: EgressDto;
      try {
        dto = buildEgressDto(req);
      } catch (e) {
        if (e instanceof EgressRejectedError && e.code === 'TRANSCRIPT_TOO_LONG') {
          return { kind: 'CLARIFY', reason: 'TRANSCRIPT_TOO_LONG', candidateCategoryIds: [], source: 'MODEL_VALIDATED' };
        }
        if (e instanceof EgressRejectedError && e.code === 'LOCALE_UNSUPPORTED') {
          return { kind: 'CLARIFY', reason: 'UNSUPPORTED_LOCALE', candidateCategoryIds: [], source: 'MODEL_VALIDATED' };
        }
        return { kind: 'CLARIFY', reason: 'EMPTY_INPUT', candidateCategoryIds: [], source: 'MODEL_VALIDATED' };
      }
      const ac = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let raw: unknown;
      try {
        raw = await Promise.race([
          args.client(dto, { signal: ac.signal }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              ac.abort();
              reject(new Error('interpreter timeout'));
            }, timeoutMs);
          }),
        ]);
      } catch {
        return args.fallback.interpret(req); // transport/timeout only
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
      return validateModelOutput(raw, {
        transcript: dto.transcript,
        locale: req.locale,
        requestId: req.requestId,
        nowIso: req.nowIso,
        allowedCategoryIds: dto.allowedCategoryIds,
        userCategoryCorrections: req.userCategoryCorrections,
        ...(req.homeCurrency !== undefined ? { homeCurrency: req.homeCurrency } : {}),
      });
    },
  };
}

/**
 * Chooses the interpreter. Cloud is used only if the build flag is on AND the user opted in AND a client is
 * injected. Default (flag false, no client): LocalOnly. No provider adapter is wired in this repo.
 */
export function selectInterpreter(opts: {
  readonly userOptIn?: boolean;
  readonly client?: ModelClient;
  readonly cloudFlag?: boolean;
  readonly timeoutMs?: number;
} = {}): Interpreter {
  const local = createLocalOnlyInterpreter();
  const flag = opts.cloudFlag ?? INTERPRETER_CLOUD_ENABLED;
  if (!flag || opts.userOptIn !== true || opts.client === undefined) return local;
  return createModelValidatedInterpreter({
    client: opts.client,
    fallback: local,
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
  });
}
