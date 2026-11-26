export const MODEL_INPUT: string;
export interface HoldoutRequest {
  id: string;
  transcript: string;
  body: Record<string, any>;
  allowed: string[];
}
export function loadRequests(path?: string): HoldoutRequest[];
export function toPrediction(
  id: string,
  normalized: { ok: true; value: Record<string, any> } | { ok: false; error: string },
): Record<string, unknown>;
