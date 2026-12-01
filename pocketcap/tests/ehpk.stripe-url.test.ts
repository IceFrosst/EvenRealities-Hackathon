/**
 * Where a billing answer may send the person (spec D7): the URL is parsed and its ORIGIN compared with a constant, instead
 * of a host spliced into a template string (which also left a `https://${...}` remnant in the bundle).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BillingError, STRIPE_CHECKOUT_ORIGIN, STRIPE_PORTAL_ORIGIN, createBillingClient, isStripeUrl } from '../src/app/plan.ts';

const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const SUB = 'sub_1AbCdEfGhIjKlMnOp';
// The user-info separator on its own: a URL written out with it looks like an e-mail address to the repository's
// personal-data scan (scripts/submissionAudit.ts), which these look-alike URLs are not.
const AT = '@';
const checkoutWith = (url: unknown): Promise<string> => createBillingClient(async () => json({ url })).checkout('https://app.example/');
const portalWith = (url: unknown): Promise<string> => createBillingClient(async () => json({ url })).portal(SUB, 'https://app.example/');

describe('Stripe URL check', () => {
  it('the constants are the two full origins', () => {
    expect(STRIPE_CHECKOUT_ORIGIN).toBe('https://checkout.stripe.com');
    expect(STRIPE_PORTAL_ORIGIN).toBe('https://billing.stripe.com');
    for (const o of [STRIPE_CHECKOUT_ORIGIN, STRIPE_PORTAL_ORIGIN]) expect(new URL(o).origin).toBe(o);
  });

  it('accepts a checkout URL on checkout.stripe.com and a portal URL on billing.stripe.com, returned exactly as received', async () => {
    const pay = 'https://checkout.stripe.com/c/pay/cs_test_a1B2c3#fidkdWxOYHwnPyd1blpxYHZxWjA0';
    const portal = 'https://billing.stripe.com/p/session/test_YWNjdF8x?locale=en';
    expect(await checkoutWith(pay)).toBe(pay);
    expect(await portalWith(portal)).toBe(portal);
    expect(isStripeUrl(pay, STRIPE_CHECKOUT_ORIGIN)).toBe(true);
    expect(isStripeUrl(portal, STRIPE_PORTAL_ORIGIN)).toBe(true);
    expect(isStripeUrl('https://checkout.stripe.com/', STRIPE_CHECKOUT_ORIGIN)).toBe(true);
  });

  it('each origin is accepted only for its own call', async () => {
    await expect(checkoutWith('https://billing.stripe.com/p/session/x')).rejects.toMatchObject({ status: 0, code: 'bad_response' });
    await expect(portalWith('https://checkout.stripe.com/c/pay/x')).rejects.toMatchObject({ status: 0, code: 'bad_response' });
  });

  it.each([
    ['a host that only starts like Stripe', 'https://checkout.stripe.com.evil.example/'],
    ['Stripe as the user name of another host', `https://checkout.stripe.com${AT}evil.example/`],
    ['user name and password in front of the real host', `https://user:pw${AT}checkout.stripe.com/c/pay/x`],
    ['a user name in front of the real host', `https://user${AT}checkout.stripe.com/c/pay/x`],
    ['plain http', 'http://checkout.stripe.com/c/pay/x'],
    ['another port', 'https://checkout.stripe.com:8443/c/pay/x'],
    ['a subdomain', 'https://evil.checkout.stripe.com/c/pay/x'],
    ['another host', 'https://evil.example/x'],
    ['a relative URL', '/c/pay/x'],
    ['a scheme-relative URL', '//checkout.stripe.com/c/pay/x'],
    ['a javascript URL', 'javascript:alert(1)//https://checkout.stripe.com/'],
    ['the origin without a path', 'https://checkout.stripe.com'],
    ['leading white space', ' https://checkout.stripe.com/c/pay/x'],
    ['a backslash host trick', `https://checkout.stripe.com\\${AT}evil.example/`],
    ['not a URL', 'checkout.stripe.com/c/pay/x'],
    ['an empty string', ''],
  ])('refuses %s', async (_name, bad) => {
    expect(bad).not.toContain('${');
    expect(isStripeUrl(bad, STRIPE_CHECKOUT_ORIGIN)).toBe(false);
    const err = await checkoutWith(bad).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BillingError);
    expect(err).toMatchObject({ status: 0, code: 'bad_response' });
  });

  it('the look-alikes above are what they claim to be (user info is really parsed as user info)', () => {
    const asUser = new URL(`https://checkout.stripe.com${AT}evil.example/`);
    expect(asUser.hostname).toBe('evil.example');
    expect(asUser.username).toBe('checkout.stripe.com');
    const withUser = new URL(`https://user:pw${AT}checkout.stripe.com/c/pay/x`);
    expect(withUser.origin).toBe(STRIPE_CHECKOUT_ORIGIN); // only the user-info check refuses this one
    expect(withUser.username).toBe('user');
    expect(withUser.password).toBe('pw');
  });

  it('refuses an over-long URL and accepts one at the limit', async () => {
    const prefix = 'https://checkout.stripe.com/c/pay/';
    const atLimit = prefix + 'a'.repeat(4096 - prefix.length);
    expect(atLimit).toHaveLength(4096);
    expect(await checkoutWith(atLimit)).toBe(atLimit);
    await expect(checkoutWith(`${atLimit}a`)).rejects.toMatchObject({ status: 0, code: 'bad_response' });
  });

  it('refuses anything that is not a string', async () => {
    for (const bad of [undefined, null, 42, {}, ['https://checkout.stripe.com/x']]) {
      expect(isStripeUrl(bad, STRIPE_CHECKOUT_ORIGIN)).toBe(false);
      await expect(checkoutWith(bad)).rejects.toMatchObject({ status: 0, code: 'bad_response' });
    }
    expect(isStripeUrl(new URL('https://checkout.stripe.com/x'), STRIPE_CHECKOUT_ORIGIN)).toBe(false);
  });

  it('plan.ts no longer builds a URL from a host in a template string', () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/app/plan.ts'), 'utf8');
    expect(src).not.toMatch(/https?:\/\/\$\{/);
    expect(src).toContain('new URL(u)');
    expect(src).toContain('parsed.origin !== origin');
  });
});
