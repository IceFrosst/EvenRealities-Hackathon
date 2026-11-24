import type { ExplainRequest, ExplainResponse } from '../contracts/index.ts';

/**
 * M5 Thin Stateless BFF Client Boundary (Interface Only in M1).
 * M5 will implement POST /v1/explain routing for claude (default) | openai | openrouter
 * with server-side-only keys and zero silent provider switching.
 */
export const M5_BFF_STATUS = 'PENDING_M5' as const;

export interface ExplainClient {
  explain(request: ExplainRequest, signal?: AbortSignal): Promise<ExplainResponse>;
}
