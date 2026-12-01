# Connector proxy (`/v1/connect/{bitpanda|coinbase|bybit}/{verify|balances|transactions}`)

All routes: `POST`, JSON body, no secrets stored or logged. Counted once per request on the `c:connect` daily counter,
whose limit is `CONNECT_DAILY_CAP` (separate from OpenAI's `DAILY_REQUEST_CAP`; unset/invalid = 503, fail closed).

## Body

```
{ signedHeaders, verifyHeaders?, query?, region? }
```

* `signedHeaders`: headers for THE request `canonicalRequest(provider, op, {region, query})` (see shared helper).
* `verifyHeaders`: **required on `balances`/`transactions` for Coinbase and Bybit, forbidden otherwise.**
  Headers for `canonicalRequest(provider, 'verify', {region})` (the provider's permissions endpoint), signed by the
  same key. Fresh per call (same freshness limits as below).
* `query`: `{page, cursor, limit, from, to, accountId, type}` (`type` Bybit transactions only, one of
  `SIDE_QUERY_FINANCIAL_ALL` (default), `SIDE_QUERY_FINANCIAL_REFUND`, `SIDE_QUERY_AUTH_ALL`).
* `region`: Bybit only, `eu|global`.

## Read-only check before every data call (stateless)

| Provider | Check done by the Worker before `balances`/`transactions` |
|---|---|
| Bitpanda | Worker sees the key: `GET /v1/api-keys/current` with the same `x-api-key`; `status` must be `active` (else 401), scopes read-only (else 403). |
| Coinbase | `GET /api/v3/brokerage/key_permissions` with `verifyHeaders`; `can_view` and not `can_trade`/`can_transfer` (else 403). JWT `kid` of both header sets must be equal. |
| Bybit | `GET /v5/user/query-api` with `verifyHeaders`; `readOnly=1`, only `Wallet:[AccountTransfer]`/`BitCard:[BitCard]`, non-empty, and the response `apiKey` must equal the signing key (else 403). `x-bapi-api-key` of both header sets must be equal. |

Why: the Worker cannot see Coinbase/Bybit secrets (phone signs), so it cannot bind a check to a key it holds. Requiring a
second signed request for the permissions endpoint with the same key identity, on every call, closes the verify-then-swap
and in-place permission-escalation windows without storing anything.

## Header rules

* Coinbase `Authorization: Bearer <JWT>`: ES256, `nonce` (>=8 chars), `iss=cdp`, `kid===sub`,
  `uri === "<METHOD> <host><path>"` of the exact request (no query), integer `nbf`/`exp`, `exp-nbf<=120`,
  `nbf<=now+30`, `now<exp<=now+130`.
* Bybit: `x-bapi-recv-window` 1000..5000; `x-bapi-timestamp` in `[now-15s, now+5s]`; `x-bapi-sign` lowercase hex.
* Duplicate case-insensitive header names are rejected.
* Rejections are `400 invalid_request` before any upstream call and before the daily cap is consumed.

## Responses

`verify` -> `{provider, readOnly:true, scopes, expiresAt, fetchedAt}`.
`balances` -> `{provider, balances:[{currency, available, total, fetchedAt, accountId?}], nextCursor, fetchedAt}`
(`accountId` = Coinbase account UUID, for `coinbase/transactions` `query.accountId`; no other ids/names).
`transactions` -> `{provider, transactions:[...], nextCursor, nextPage, fetchedAt}`.
Errors: 400 `invalid_request`, 401 `token_rejected` (incl. revoked/expired key, Bybit 10002/10003/10004/10005/10010/33004),
403 `scope_not_allowed`, 413, 429, 502 `upstream_error`, 503, 504.

## Known limitations (not fixed)

* **Bybit geo-blocking (review warning 4):** Bybit answers HTTP 403 to US and Mainland-China egress IPs
  (https://bybit-exchange.github.io/docs/v5/guide). A Worker request served from such a PoP fails as `502 upstream_error`
  (a Bybit HTTP 403 is deliberately NOT mapped to `token_rejected`). Consider Smart Placement / a non-US/CN placement or
  tell users it can be region-dependent. Not mitigated in code.
* Coinbase `Receive` permission (creates deposit addresses) is not exposed by `key_permissions`; a View+Receive key passes.
* Callers are unauthenticated whatever their origin (the API answers every origin with `access-control-allow-origin: *`; there is no origin gate); the global `CONNECT_DAILY_CAP` and per-IP rate limiter are the only limits.
* Provider wire formats marked UNVERIFIED in `src/connect.ts` (Coinbase card types/signs, Bitpanda scope strings,
  Bybit `type` semantics and query-vs-body parameters) still need live confirmation.
