export const OPENAI_URL: string;
export const MODEL: string;
export const INTERPRET_MAX_OUTPUT_TOKENS: number;
export const EXPLAIN_MAX_OUTPUT_TOKENS: number;
export const UPSTREAM_TIMEOUT_MS: number;
export const ACTIONS: string[];
export const CLARIFY_REASONS: string[];
export const CURRENCIES: string[];
export const CURRENCY_SYMBOLS: Record<string, string>;
export function interpretSystemPrompt(homeCurrency?: string): string;
export function explainSystemPrompt(currency?: string): string;
export const INTERPRET_SYSTEM_PROMPT: string;
export const EXPLAIN_SYSTEM_PROMPT: string;
export const INTERPRET_SCHEMA: Record<string, unknown>;
export const EXPLAIN_SCHEMA: Record<string, unknown>;
export interface InterpretInput {
  locale: string;
  transcript: string;
  allowedCategoryIds: string[];
  homeCurrency?: 'EUR' | 'USD' | 'GBP';
  userCategoryCorrections: { phraseNormalized: string; categoryId: string; updatedAtIso: string }[];
}
export function interpretUserMessage(input: InterpretInput): string;
export function buildInterpretRequest(input: InterpretInput): Record<string, any>;
export function buildExplainRequest(locale: string, facts: Record<string, unknown>): Record<string, any>;
export function extractOutputText(payload: unknown): string | null;
export function normalizeInterpretation(
  raw: unknown,
  transcript: string,
  allowedCategoryIds: string[],
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string };
export const PERSONALISE_MAX_OUTPUT_TOKENS: number;
export const PERSONALISE_ACTIONS: string[];
export const PERSONALISE_KEYS: string[];
export const PERSONALISE_MAX_SPAN_CHARS: number;
export const PERSONALISE_SYSTEM_PROMPT: string;
export const PERSONALISE_SCHEMA: Record<string, unknown>;
export function personaliseSystemPrompt(homeCurrency?: string): string;
export interface PersonaliseInput {
  locale: string;
  transcript: string;
  allowedCategoryIds: string[];
  homeCurrency?: 'EUR' | 'USD' | 'GBP';
}
export interface PersonaliseChange {
  action: 'SET_CATEGORY_LIMIT' | 'SET_GOAL_TARGET' | 'SET_GOAL_DATE' | 'ADD_GOAL' | 'PAUSE_GOAL' | 'SET_PAYDAY' | 'NONE';
  categoryId: string | null;
  goalSpan: string | null;
  amountCents: number | null;
  amountSpan: string | null;
  month: number | null;
  day: number | null;
  dateSpan: string | null;
}
export function personaliseUserMessage(input: PersonaliseInput): string;
export function buildPersonaliseRequest(input: PersonaliseInput): Record<string, any>;
export function normalizePersonalise(
  raw: unknown,
  transcript: string,
  allowedCategoryIds: string[],
): { ok: true; value: PersonaliseChange } | { ok: false; error: string };
