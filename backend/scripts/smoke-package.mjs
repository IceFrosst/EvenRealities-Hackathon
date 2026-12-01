// Live smoke test for what the packaged (Even Hub) app needs from a deployed Worker.
// Usage: node backend/scripts/smoke-package.mjs https://two-cents-backend.two-cents-backend.workers.dev
//
// It checks CORS for an opaque origin, then walks one ether.fi sign-in handoff with a made-up authorization code:
// start (a real client registration upstream), return page, approve, two claims at once, a later claim. The made-up
// code is refused by ether.fi, so a correct deployment answers the first claim with 400 token_rejected and every
// later claim with 410. Nothing is printed that could be reused: ids, secrets and tokens stay in memory.
import { createHash, randomBytes } from 'node:crypto';

const base = (process.argv[2] ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) {
  console.error('usage: node backend/scripts/smoke-package.mjs <worker origin>');
  process.exit(2);
}
const sha = (s) => createHash('sha256').update(s).digest('base64url');
const rnd = () => randomBytes(32).toString('base64url');
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
};
const post = async (path, body) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'null' }, body: JSON.stringify(body) });
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  return { status: res.status, json, acao: res.headers.get('access-control-allow-origin'), acac: res.headers.get('access-control-allow-credentials') };
};

// 1. CORS for an opaque origin.
const health = await fetch(`${base}/health`, { headers: { origin: 'null' } });
check('GET /health answers any origin', health.status === 200 && health.headers.get('access-control-allow-origin') === '*', `status ${health.status}`);
check('no allow-credentials', health.headers.get('access-control-allow-credentials') === null);
const pre = await fetch(`${base}/v1/afford`, { method: 'OPTIONS', headers: { origin: 'null', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type, x-two-cents-sub' } });
const allowed = (pre.headers.get('access-control-allow-headers') ?? '').toLowerCase();
check('preflight /v1/afford is 204 with *', pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*', `status ${pre.status}`);
check('preflight allows the plan header', allowed.includes('x-two-cents-sub') && allowed.includes('content-type'));
const bad = await post('/v1/afford', { nonsense: true });
check('an error response carries the header too', bad.status >= 400 && bad.acao === '*' && bad.acac === null, `status ${bad.status}`);
const unknown = await fetch(`${base}/v1/does-not-exist`, { headers: { origin: 'null' } });
check('an unknown /v1 route carries the header', unknown.headers.get('access-control-allow-origin') === '*', `status ${unknown.status}`);

// 2. Static pages are served by the Worker, not by the app's index.html fallback.
const billing = await fetch(`${base}/billing/return?r=success`);
const billingHtml = await billing.text();
check('/billing/return is the static page', billing.status === 200 && billingHtml.includes('Go back to Two Cents in the Even app.') && !/<script/i.test(billingHtml));
check('pages carry no CORS header and a CSP', billing.headers.get('access-control-allow-origin') === null && (billing.headers.get('content-security-policy') ?? '').includes("default-src 'none'"));

// 3. One sign-in handoff with a made-up code.
const verifier = rnd();
const claimSecret = rnd();
const started = await post('/v1/etherfi/handoff/start', { codeChallenge: sha(verifier), claimHash: sha(claimSecret) });
check('handoff start', started.status === 200 && started.acao === '*', `status ${started.status}${started.json?.error ? ` ${started.json.error}` : ''}`);
if (started.status === 200) {
  const { handoffId, authorizeUrl, matchCode } = started.json;
  const authorize = new URL(authorizeUrl);
  const state = authorize.searchParams.get('state');
  check('authorize URL is ether.fi with our return page', authorize.origin === 'https://mcp.ether.fi' && authorize.searchParams.get('redirect_uri') === `${base}/etherfi/return` && authorize.searchParams.get('code_challenge_method') === 'S256');
  const claim = () => post('/v1/etherfi/handoff/claim', { handoffId, claimSecret, codeVerifier: verifier });
  check('claim before the browser returns is pending', (await claim()).status === 202);
  const page = await fetch(`${base}/etherfi/return?code=${rnd()}&state=${state}`);
  const html = await page.text();
  check('return page shows the match code, no script', page.status === 200 && html.includes(matchCode) && !/<script/i.test(html), `status ${page.status}`);
  const approveToken = /name="approveToken" value="([^"]+)"/.exec(html)?.[1] ?? '';
  check('claim with a wrong secret is 403', (await post('/v1/etherfi/handoff/claim', { handoffId, claimSecret: rnd(), codeVerifier: verifier })).status === 403);
  check('claim before Connect is still pending', (await claim()).status === 202);
  const wrong = await fetch(`${base}/etherfi/return/approve`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ state, approveToken: rnd(), action: 'connect' }) });
  check('approve with a wrong token changes nothing', wrong.status === 303 && (wrong.headers.get('location') ?? '').includes('r=expired') && (await claim()).status === 202);
  const approve = await fetch(`${base}/etherfi/return/approve`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ state, approveToken, action: 'connect' }) });
  check('approve redirects to the done page', approve.status === 303 && (approve.headers.get('location') ?? '').includes('/etherfi/done?r=ok'), `status ${approve.status}`);
  const [a, b] = await Promise.all([claim(), claim()]);
  const statuses = [a.status, b.status].sort().join(',');
  check('two claims at once: one reaches ether.fi (made-up code refused), the other is gone', statuses === '400,410', statuses);
  check('a later claim is gone', (await claim()).status === 410);
}

console.log(failed === 0 ? '\nAll checks passed.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
