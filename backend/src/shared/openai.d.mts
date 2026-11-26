export const OPENAI_URL: string;
export const MODEL: string;
export const INTERPRET_MAX_OUTPUT_TOKENS: number;
export const EXPLAIN_MAX_OUTPUT_TOKENS: number;
export const UPSTREAM_TIMEOUT_MS: number;
export const ACTIONS: string[];
export const CLARIFY_REASONS: string[];
export const INTERPRET_SYSTEM_PROMPT: string;
export const EXPLAIN_SYSTEM_PROMPT: string;
export const INTERPRET_SCHEMA: Record<string, unknown>;
export const EXPLAIN_SCHEMA: Record<string, unknown>;
export interface InterpretInput {
  locale: string;
  transcript: string;
  allowedCategoryIds: string[];
  userCategoryCorrections: { phraseNormalized: string; categoryId: string; updatedAtIso: string }[];
}
export function buildInterpretRequest(input: InterpretInput): Record<string, any>;
export function buildExplainRequest(locale: string, facts: Record<string, unknown>): Record<string, any>;
export function extractOutputText(payload: unknown): string | null;
export function normalizeInterpretation(
  raw: unknown,
  transcript: string,
  allowedCategoryIds: string[],
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string };
