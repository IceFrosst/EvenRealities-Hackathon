import type { Env } from '../src/index.ts';

export const ORIGIN = 'https://app.example';
export const SECRET = 'sk-test-secret-123';

export const interpretBody = (over: Record<string, unknown> = {}) => ({
  locale: 'en',
  transcript: 'coffee 4 euros',
  allowedCategoryIds: ['dining', 'groceries'],
  userCategoryCorrections: [],
  ...over,
});

export const explainBody = (over: Record<string, unknown> = {}) => ({
  schemaVersion: '1',
  provider: 'openai',
  locale: 'en',
  facts: {
    verdict: 'NO', reasonCode: 'CATEGORY_CAP_EXCEEDED', amountCents: 1850, currency: 'EUR', categoryId: 'dining',
    safeBeforeCents: 1000, safeAfterCents: -850, preExistingShortfallCents: 0, projectedShortfallCents: 850,
    goalImpactCents: 0, dataMode: 'SYNTHETIC_SESSION',
  },
  ...over,
});

export function makeEnv(over: Partial<Env> & { capAllowed?: boolean; byokAllowed?: boolean } = {}): Env {
  const { capAllowed = true, byokAllowed = true, ...rest } = over;
  return {
    OPENAI_API_KEY: SECRET,
    ALLOWED_ORIGINS: ORIGIN,
    DAILY_REQUEST_CAP: '100',
    CONNECT_DAILY_CAP: '100',
    RATE_LIMITER: { limit: async () => ({ success: true }) },
    DAILY_CAP: {
      idFromName: () => ({}),
      get: () => ({
        fetch: async (_u: string, init?: RequestInit) =>
          Response.json({ allowed: JSON.parse(String(init?.body)).kind === 'byok' ? byokAllowed : capAllowed }),
      }),
    } as unknown as DurableObjectNamespace,
    ...rest,
  };
}

export const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://w.test${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

export const openaiOk = (obj: unknown) =>
  Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(obj) }] }] });

export const goodInterp = {
  action: 'RESOLVE', amountCents: 400, amountSpan: '4 euros', categoryId: 'dining', candidateCategoryIds: null,
  itemCategoryId: null, correctionConflict: false, clarifyReason: null,
};
