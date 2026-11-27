export const MODEL_INPUT: string;
export const PROVIDERS: string[];
export const PROVIDER_SPECS: Record<string, any>;
export const PRICE_IN_PER_M: number;
export const PRICE_OUT_PER_M: number;
export const CONCURRENCY: number;
export interface HoldoutRequest {
  id: string;
  transcript: string;
  body: Record<string, any>;
  allowed: string[];
}
export function parseArgs(argv: string[]): Record<string, any>;
export function loadRequests(path?: string, provider?: string): HoldoutRequest[];
export const estimateInputTokens: (reqs: HoldoutRequest[]) => number;
export const costUsd: (inTok: number, outTok: number, provider?: string) => number;
export function toPrediction(
  id: string,
  normalized: { ok: true; value: Record<string, any> } | { ok: false; error: string },
): Record<string, unknown>;
export function runLive(args: {
  reqs: HoldoutRequest[];
  apiKey: string;
  maxSpend: number;
  provider?: string;
  fetchImpl?: (url: string, init: any) => Promise<Response>;
  concurrency?: number;
}): Promise<any>;
