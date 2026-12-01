// Server-only: the full upstream URL of a canonical connector request.
// This lives outside shared/connectors.mjs on purpose. That module is bundled into the phone app, which never calls
// the providers itself (it only signs method/host/path/queryString/body), so no provider URL is built in the phone bundle.
import type { CanonicalRequest } from './shared/connectors.mjs';

/** `https://<pinned host><pinned path>[?<canonical query>]`. Host and path come only from canonicalRequest(). */
export function connectUrl(req: CanonicalRequest): string {
  return `https://${req.host}${req.path}${req.queryString ? `?${req.queryString}` : ''}`;
}
