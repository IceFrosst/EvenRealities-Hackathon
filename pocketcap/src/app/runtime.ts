/**
 * The one place that knows where the Two Cents server is.
 *
 *  - Hosted build (`npm run build`): the page is served by the Worker itself, so `API_BASE` is empty and every request
 *    stays a same-origin relative URL (`/v1/...`, `/health`), exactly as before.
 *  - Package build (`npm run build:ehpk`): the page runs inside the Even app's WebView, where a relative URL reaches
 *    nothing, so `API_BASE` is the Worker's origin (the first entry of the network whitelist in app.json).
 *
 * Both values are fixed at build time by vite.config.ts (`define`); there is no `.env` file. Every request to `/v1/*`
 * and `/health` goes through `apiFetch` (or `apiUrl`). No other code builds an API URL, and `apiUrl` refuses anything
 * that is not one of those paths, so this module can never be used to reach another host or another route.
 */

/** Builds the URL maker for one server base (kept apart from the build constants so it can be tested without Vite). */
export function makeApiUrl(base: string): (path: string) => string {
  const origin = base.replace(/\/+$/, '');
  return (path) => {
    if (typeof path !== 'string' || !(path === '/health' || path.startsWith('/v1/'))) throw new Error('not a Two Cents API path');
    // No backslash, whitespace, control character or dot-segment: the path is sent exactly as written.
    if (/[\\\s\u0000-\u001f\u007f]/.test(path) || /(?:^|\/)\.\.?(?:\/|$|\?|#)/.test(path)) throw new Error('not a Two Cents API path');
    return origin + path;
  };
}

/** `fetch` for the API: the path is checked and prefixed, everything else (method, headers, body, credentials) is the caller's. */
export function makeApiFetch(
  base: string,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>,
): (input: string, init?: RequestInit) => Promise<Response> {
  const toUrl = makeApiUrl(base);
  return (input, init) => {
    let url: string;
    try {
      url = toUrl(input);
    } catch (e) {
      return Promise.reject(e);
    }
    return fetchImpl(url, init);
  };
}

/** True only in the Even Hub package build. */
export const PACKAGED: boolean = import.meta.env.VITE_PACKAGED === '1';
/** The server origin in the package build; empty (same origin) in the hosted build. */
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

/** `API_BASE + path` for `/v1/...` and `/health`; throws for any other path. */
export const apiUrl: (path: string) => string = makeApiUrl(API_BASE);

/** The app's only way to the server. The global `fetch` is looked up per call. */
export const apiFetch: (input: string, init?: RequestInit) => Promise<Response> = makeApiFetch(API_BASE, (url, init) => globalThis.fetch(url, init));

/** Where ether.fi sends the browser after a sign-in handoff, for one server base (kept apart so it can be tested without Vite). */
export function makeHandoffRedirectUri(base: string): string {
  return base.replace(/\/+$/, '') + '/etherfi/return';
}

/**
 * Package build: the redirect URI of an ether.fi sign-in handoff. It is a page of the Worker, not an API route, so it is
 * never fetched (and `apiUrl` refuses it). A connection made through the handoff remembers this string and refreshes with
 * it: POST /v1/etherfi/refresh accepts exactly this value. In the hosted build the base is empty and nothing uses it.
 */
export const ETHERFI_HANDOFF_REDIRECT_URI: string = makeHandoffRedirectUri(API_BASE);
