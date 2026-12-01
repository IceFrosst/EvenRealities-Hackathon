# Read-only chat v1

Off by default. Only `CHAT_ENABLED=1` enables POST `/v1/chat` and adds `chat: true` to GET `/health`; otherwise route is 404 and capability absent. No deployment in this change.

Two ways to authenticate, both for **live connected data and sample data** (the sample profile is only a preview): the **Two Cents Plan** (the Worker's own key: `OPENROUTER_API_KEY` preferred -> `openai/gpt-6-luna` with reasoning off, fallback `OPENAI_API_KEY`) or **BYOK** (`x-user-ai-provider: openai|anthropic|openrouter` plus matching `x-user-ai-key`, or the legacy `x-user-openai-key` alias; never mixed). Malformed BYOK headers return `400 invalid_key` and never fall back to the Worker's key; `Authorization` headers are never treated as AI keys. Without BYOK headers: no Worker key configured -> `401 key_required`; otherwise the request must declare the Worker's provider in both `provider` and `consent.provider` and passes `RATE_LIMITER`, `PLAN_GATE` (`402 plan_required` when `PLAN_GATE=1` with billing configured and no trialing/active `x-two-cents-sub`) and the shared `DAILY_REQUEST_CAP` counter. BYOK bypasses `PLAN_GATE` and the server cap and uses `BYOK_RATE_LIMITER` (or `BYOK_DAILY_CAP`, default 20000). Keys only go to pinned provider authentication headers, never into the prompt. Plan-key upstream errors always map to a generic `502 upstream_error`. No payload/prompt/reply logging or storage. Resource rate/cap counters are the only state writes. Consent is per session and revocable on the phone; the Worker verifies the explicit per-request declaration, not that a human saw the screen.

## Exact JSON wire contract

All listed fields required, no additional keys at any depth. No identifiers, account/card/auth/token fields, opaque objects, history arrays, arbitrary roles, model names or raw provider payloads accepted. Types below describe JSON, not TypeScript wire syntax:

```ts
interface Request {
  version: 1;
  provider: 'openai' | 'anthropic' | 'openrouter'; // must match headers
  consent: {
    granted: true;
    version: 'chat-full-context-v1';
    provider: 'openai' | 'anthropic' | 'openrouter'; // must match headers
  };
  message: string; // nonblank, <=2000 UTF-16 units
  context: {
    homeCurrency: 'EUR' | 'USD' | 'GBP';
    asOf: string; // UTC YYYY-MM-DDTHH:mm:ss.sssZ
    coverage: {
      from: string; to: string; // calendar YYYY-MM-DD; from <= to
      source: 'live' | 'sample'; // do not silently mix sources
      missing: Array<'balances'|'cash'|'spending'|'goals'|'bills'|'payday'|'limits'|'note'>; // <=9
      truncated: boolean;
    };
    balances: { balanceMinor: number|null; cashMinor: number|null };
    spending: Array<{date: string; merchant: string; category: string; amountMinor: number}>; // <=100
    goals: Array<{name: string; targetMinor: number; allocatedMinor: number}>; // <=20
    bills: Array<{name: string; dueDate: string; amountMinor: number}>; // <=30
    payday: {date: string; amountMinor: number}|null;
    limits: Array<{category: string; amountMinor: number; period: 'week'|'month'}>; // <=30 hard limits
    note: string; // <=1000
  };
}
interface Response {
  version: 1;
  provider: 'openai'|'anthropic'|'openrouter';
  text: string; // nonempty, <=6000 UTF-16 units, UNTRUSTED plain text
  advisoryOnly: true;
}
```

All monetary numbers are safe integer home-currency minor units, absolute value <=1e12; never floating major units. All record dates use valid YYYY-MM-DD. Merchant/name <=120 UTF-16 units; category <=60. Empty arrays/null balances/payday represent unavailable data; explicitly enumerate missing sources. Common credential patterns (sk keys, bearer, JWT, credential assignments, card-number-shaped digit sequences, IBAN) and control characters rejected in user/merchant/category/name/note text. This is defense in depth, not proof arbitrary free text contains no personal data; phone must project carefully. JSON body <=32768 bytes including undeclared/chunked lengths. Upstream <=65536 bytes, timeout 10000 ms includes body read, output <=800 tokens. No tools or action response contract. The dedicated system+single-user conversation contains only message and validated context, not consent/auth headers. No history is relayed in v1.

Errors are generic `{error: string}`, no raw validation/provider data: 400 invalid_request, 413 body_too_large, 429 rate_limited/daily_cap_reached/key_quota, 503 unavailable, 401 key_rejected, 502 upstream_error, 504 upstream_timeout. Any origin may call it (`access-control-allow-origin: *`, never credentials; there is no origin gate). Responses use no-store. Existing interpret/explain/stt unchanged.

Phone owns informed provider/version-bound revocable opt-in UI, encrypted local history and clearing. Disclose Worker transit, categories above, selected provider retention, missing/truncated data and no retraction of prior egress. Revoke/switch must stop future requests and invalidate in-flight results. Render response as text only, never HTML/tools/actions. No mutations or deterministic affordability verdicts may be inferred from model output; only local deterministic engine supplies those. Backend verifies the explicit per-request declaration, not whether a human actually saw the UI.

Tests are mocked; no real provider calls or real-data release verified.
