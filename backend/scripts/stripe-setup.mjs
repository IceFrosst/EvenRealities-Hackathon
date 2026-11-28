#!/usr/bin/env node
// Idempotent Stripe setup for the Two Cents plan. Needs STRIPE_SECRET_KEY in the environment (never an argument).
//   STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-setup.mjs     -> prints ONLY the price id (price_...)
// Finds-or-creates the Price with lookup_key 'two-cents-monthly' (USD 200 cents, recurring monthly) on the Product
// 'Two Cents plan'. Re-running changes nothing and prints the same id. Test and live keys address separate Stripe data sets
// so run it once per mode and set the printed id as the STRIPE_PRICE_ID var. Docs: docs.stripe.com/api/prices,
// docs.stripe.com/api/products.
import { pathToFileURL } from 'node:url';
export const LOOKUP_KEY = 'two-cents-monthly';
export const PRODUCT_NAME = 'Two Cents plan';
const API = 'https://api.stripe.com';

async function call(key, method, path, form, fetchImpl) {
  const res = await fetchImpl(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Stripe ${method} ${path.split('?')[0]} failed with status ${res.status}`);
  return res.json();
}

/** Returns the price id. `fetchImpl` is injectable for tests. */
export async function setup(key, fetchImpl = fetch) {
  if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]{8,}$/.test(key ?? '')) throw new Error('STRIPE_SECRET_KEY is missing or malformed');
  const found = await call(key, 'GET', `/v1/prices?lookup_keys[]=${LOOKUP_KEY}&active=true&expand[]=data.product&limit=1`, undefined, fetchImpl);
  const existing = found.data?.[0];
  if (existing) {
    const ok = existing.unit_amount === 200 && existing.currency === 'usd' && existing.recurring?.interval === 'month'
      && existing.recurring?.interval_count === 1;
    if (!ok) throw new Error(`Price with lookup_key ${LOOKUP_KEY} exists but is not USD 200 cents per month; fix it in the dashboard`);
    return existing.id;
  }
  // No price yet: reuse the first active product of that name (limit=1), else create it.
  const q = encodeURIComponent(`name:'${PRODUCT_NAME}' AND active:'true'`);
  const prods = await call(key, 'GET', `/v1/products/search?query=${q}&limit=1`, undefined, fetchImpl);
  const productId = prods.data?.[0]?.id ?? (await call(key, 'POST', '/v1/products', { name: PRODUCT_NAME, 'metadata[app]': 'two-cents' }, fetchImpl)).id;
  const price = await call(key, 'POST', '/v1/prices', {
    product: productId, currency: 'usd', unit_amount: '200', 'recurring[interval]': 'month',
    lookup_key: LOOKUP_KEY, 'metadata[app]': 'two-cents',
  }, fetchImpl);
  return price.id;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  setup(process.env.STRIPE_SECRET_KEY).then(
    (id) => { console.log(id); },
    (e) => { console.error(e.message); process.exit(1); },
  );
}
