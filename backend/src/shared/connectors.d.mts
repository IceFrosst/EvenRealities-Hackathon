export type ConnectProvider = 'bitpanda' | 'coinbase' | 'bybit';
export type ConnectOp = 'verify' | 'balances' | 'transactions';
export type ConnectRegion = 'eu' | 'global';
export interface ConnectQuery {
  page?: number; cursor?: string; limit?: number; from?: string; to?: string; accountId?: string;
}
export interface CanonicalRequest {
  method: 'GET' | 'POST';
  host: string;
  path: string;
  queryString: string;
  body: string | null;
  url: string;
}
export const PROVIDERS: ConnectProvider[];
export const OPS: ConnectOp[];
export const REGIONS: ConnectRegion[];
export const BYBIT_HOSTS: Record<ConnectRegion, string>;
export const HOSTS: { bitpanda: string; coinbase: string };
export const MAX_LIMIT: number;
export const MAX_PAGE: number;
export const HEADER_ALLOWLIST: Record<ConnectProvider, string[]>;
export class ConnectorError extends Error {}
export function validateQuery(raw: unknown): ConnectQuery;
export function canonicalRequest(
  provider: ConnectProvider, op: ConnectOp, opts?: { region?: ConnectRegion; query?: ConnectQuery },
): CanonicalRequest;
export function coinbaseJwtUri(req: CanonicalRequest): string;
export function bybitSignPayload(req: CanonicalRequest, timestamp: string, apiKey: string, recvWindow: string): string;
export function filterSignedHeaders(provider: ConnectProvider, raw: unknown): Record<string, string> | null;
