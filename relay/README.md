# two-cents-relay

Tiny Vercel Node serverless relay (zero dependencies). ether.fi's Cloudflare firewall returns 403 to every
request from a Cloudflare Worker, so the Two Cents Worker sends its ether.fi calls (register, token, MCP)
here, and Vercel's egress forwards them. Prod URL: https://two-cents-relay.vercel.app/api/etherfi

## Contract
`POST /api/etherfi` with header `x-relay-secret`, body `{target: 'register'|'token'|'mcp', headers, body: string}`.
Targets are pinned to `https://mcp.ether.fi/oauth2/register`, `/oauth2/token` and `/mcp`. Only
`content-type`/`accept` (plus `authorization`, `mcp-session-id`, `mcp-protocol-version` for `mcp`) are forwarded.
Limits: 16 KB request, 256 KB upstream response, 4 s upstream timeout, no redirects. Returns
`{status, headers: {content-type, mcp-session-id}, body}`. Nothing is logged. No CORS.
Missing `RELAY_SECRET` fails closed with 503.

## Environment variables (values are never committed)
- Vercel: `RELAY_SECRET` (shared secret)
- Worker: `ETHERFI_RELAY_SECRET` (same value, a wrangler secret); `ETHERFI_RELAY_URL` is pinned in `backend/wrangler.toml`.

## Deploy
```
cd relay
vercel env add RELAY_SECRET production
vercel deploy --prod
cd ../backend
wrangler secret put ETHERFI_RELAY_SECRET
npm run deploy
```
`relay/.vercel` (CLI link) is gitignored.
