// Static pages a person lands on in an ordinary browser after ether.fi sign-in or Stripe (spec D2 last bullet, D3, D4).
// They are not API routes: no CORS headers, never cached, never framed, no script at all. Every page is built from
// fixed text; the only values that vary are the match code and two hidden form fields, and those are HTML-escaped.

const CSS = [
  ':root{color-scheme:light dark}',
  '*{box-sizing:border-box}',
  'body{margin:0;font:17px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#fff;color:#111}',
  'main{max-width:28rem;margin:0 auto;padding:2rem 1.25rem}',
  'h1{font-size:1.45rem;line-height:1.25;margin:0 0 1rem}',
  'p{margin:0 0 1rem}',
  '.code{font:700 2rem/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.2em;text-align:center;'
    + 'padding:1rem .5rem;border:2px solid currentColor;border-radius:.75rem}',
  'button{display:block;width:100%;min-height:3.5rem;margin:0 0 .75rem;padding:.75rem 1rem;font:inherit;font-weight:600;'
    + 'border:2px solid #111;border-radius:.75rem}',
  '.go{background:#111;color:#fff}',
  '.no{background:transparent;color:inherit}',
  '@media (prefers-color-scheme:dark){body{background:#111;color:#f2f2f2}button{border-color:#f2f2f2}.go{background:#f2f2f2;color:#111}}',
].join('');

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** HTML-escapes text for element content and double-quoted attribute values. */
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

let cspCache: Promise<string> | null = null;
/** No script, no network, no framing. The one inline style sheet is allowed by its hash, not by 'unsafe-inline'. */
function contentSecurityPolicy(): Promise<string> {
  cspCache ??= (async () => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(CSS)));
    let bin = '';
    for (const b of digest) bin += String.fromCharCode(b);
    return `default-src 'none'; style-src 'sha256-${btoa(bin)}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;
  })();
  return cspCache;
}

async function pageHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  return {
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex',
    'content-security-policy': await contentSecurityPolicy(),
    ...extra,
  };
}

const para = (text: string): string => `<p>${escapeHtml(text)}</p>`;

/**
 * `heading` and every entry of `paragraphs` are plain text (escaped here). `extraHtml` is markup assembled in this file
 * from fixed tags and escaped values only.
 */
async function page(
  status: number, heading: string, paragraphs: readonly string[], extraHtml = '', headers: Record<string, string> = {},
): Promise<Response> {
  const body = `<h1>${escapeHtml(heading)}</h1>${paragraphs.map(para).join('')}${extraHtml}`;
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<meta name="color-scheme" content="light dark"><meta name="robots" content="noindex">'
    + `<title>Two Cents</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, { status, headers: await pageHeaders({ 'content-type': 'text/html; charset=utf-8', ...headers }) });
}

/** 303 to another page on this Worker. `location` is always built here from fixed strings, never from input. */
export async function seeOther(location: string): Promise<Response> {
  return new Response(null, { status: 303, headers: await pageHeaders({ location }) });
}

const BACK = 'Go back to Two Cents in the Even app.';
const STILL_WAITING = 'If it still says waiting, close and reopen it.';

/** GET /etherfi/return with a live sign-in: the person confirms, after comparing the code with their Two Cents screen. */
export function confirmPage(matchCode: string, state: string, approveToken: string): Promise<Response> {
  const form = `<p class="code">${escapeHtml(matchCode)}</p>`
    + para('Continue only if this same code is on your Two Cents screen. If it is not, or you did not start this, choose Cancel.')
    + para('Two Cents can read your ether.fi balance and transactions. It cannot move money.')
    + '<form method="post" action="/etherfi/return/approve">'
    + `<input type="hidden" name="state" value="${escapeHtml(state)}">`
    + `<input type="hidden" name="approveToken" value="${escapeHtml(approveToken)}">`
    + '<button class="go" type="submit" name="action" value="connect">Connect</button>'
    + '<button class="no" type="submit" name="action" value="cancel">Cancel</button>'
    + '</form>';
  return page(200, 'Connect ether.fi to Two Cents?', [], form);
}

export const donePage = (): Promise<Response> => page(200, 'Done', [`${BACK} ${STILL_WAITING}`]);
export const cancelledPage = (): Promise<Response> => page(200, 'Cancelled', ['Nothing was connected.', BACK]);
export const signInCancelledPage = (): Promise<Response> =>
  page(200, 'Sign-in was cancelled', ['Nothing was connected.', `${BACK} You can start again there.`]);
export const expiredPage = (): Promise<Response> =>
  page(410, 'This link has expired', ['Nothing was connected.', `${BACK} Start the ether.fi sign-in again there.`]);
export const busyPage = (): Promise<Response> =>
  page(429, 'Too many tries', ['Wait a minute, then reload this page.']);
export const unavailablePage = (): Promise<Response> =>
  page(503, 'Something went wrong', ['Reload this page to try again.']);
export const methodPage = (allow: string): Promise<Response> =>
  page(405, 'This page cannot be used that way', [BACK], '', { allow });

/** GET /etherfi/done?r=ok|cancel (anything else reads as an expired link). */
export function etherfiDonePage(r: string | null): Promise<Response> {
  if (r === 'ok') return donePage();
  if (r === 'cancel') return cancelledPage();
  return expiredPage();
}

/** GET /billing/return?r=success|cancel|portal (anything else is just the way back). */
export function billingReturnPage(r: string | null): Promise<Response> {
  if (r === 'success') return page(200, 'Checkout complete', [`${BACK} ${STILL_WAITING}`]);
  if (r === 'cancel') return page(200, 'Checkout cancelled', ['Nothing was charged.', BACK]);
  if (r === 'portal') return page(200, 'Done', [BACK]);
  return page(200, 'Two Cents', [BACK]);
}
