export type ConnectProvider = 'bitpanda' | 'coinbase' | 'bybit';
export type ConnectOp = 'verify' | 'balances' | 'transactions';
export type ConnectRegion = 'eu' | 'global';
export type BybitTxType = 'SIDE_QUERY_FINANCIAL_ALL' | 'SIDE_QUERY_FINANCIAL_REFUND' | 'SIDE_QUERY_AUTH_ALL';
export interface ConnectQuery {
  page?: number; cursor?: string; limit?: number; from?: string; to?: string; accountId?: string; type?: BybitTxType;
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
export const BYBIT_TX_TYPES: BybitTxType[];
export const BYBIT_RECV_WINDOW_MIN: number;
export const BYBIT_RECV_WINDOW_MAX: number;
export const BYBIT_TS_MAX_AGE_MS: number;
export const BYBIT_TS_MAX_FUTURE_MS: number;
export const CB_JWT_MAX_LIFETIME_S: number;
export const CB_JWT_MAX_FUTURE_S: number;
export function coinbaseJwtKeyId(authorization: string, req: CanonicalRequest, nowMs?: number): string | null;
export function bybitHeaderKeyId(headers: Record<string, string>, nowMs?: number): string | null;
export function checkSignedHeaders(
  provider: ConnectProvider, raw: unknown, req: CanonicalRequest, nowMs?: number,
): { headers: Record<string, string>; keyId: string | null } | null;
