# Two Cents managed plan — USD $2/month or $20/year

Proposal, 2026-11-26. No merchant account setup, live link, product activation, checkout, or customer charges are part of this change.

## Smallest launch path

1. Decide the seller entity and markets, confirm tax treatment (including whether the advertised price includes tax), check name/merchant eligibility and publish cancellation, refund and privacy terms. Keep eligible **Sign in with ChatGPT** and keyless modes separate from the managed plan. Budget provider costs against net receipts; set a disclosed usage allowance or another cost control before offering it.
2. In approved Stripe test mode, create a `Two Cents managed plan` product with two USD recurring prices: `200` cents monthly and `2000` cents annually. The annual option saves USD $4 (16.7%) over twelve monthly payments. Use hosted Stripe Checkout. A [Stripe Payment Link](https://docs.stripe.com/payment-links/create) is the simplest way to test the purchase interaction without collecting card details ourselves. Use a [server-created Checkout Session](https://docs.stripe.com/payments/checkout/how-checkout-works) linked to an authenticated Two Cents account for automatic access; set the expected price server-side. Do not grant access by buyer email or a success URL alone.
3. Verify the [Stripe webhook signature and fulfill idempotently](https://docs.stripe.com/checkout/fulfillment). Confirm the expected live/test environment, product and recurring price; synchronize access with paid/active subscription state, recurring payment outcomes, cancellation and expiry. Never expose Stripe secrets in the app. Use Stripe's [Customer Portal](https://docs.stripe.com/customer-management) for invoices, payment updates and cancellation.
4. Test first purchase, repeat delivery, renewal, failed renewal, cancellation, expiry, and return from Checkout without a valid payment. Keep Checkout unavailable until the seller explicitly approves production setup and those checks pass.

## $2 economics

- [Stripe minimum charge](https://docs.stripe.com/currencies) is USD $0.50 (also €0.50 for EUR settlement, with currency rules as documented).
- [Stripe Lithuania](https://stripe.com/en-lt/pricing): standard EEA cards are 1.5% + €0.25 and Billing pay-as-you-go is 0.7%. At **€2** as an illustration, those fees total roughly €0.29 before tax and other fees; a USD $2 price can incur conversion or a different card rate. Do not use the illustration as an exact USD payout estimate.
- [Paddle](https://www.paddle.com/pricing) lists 5% + $0.50 (about $0.60 on $2) for standard pricing as a merchant of record. It may simplify indirect-tax administration but has materially higher fixed fees at this price. No merchant-of-record or business eligibility assumed.

No production entitlement, hosted account system, payment handling or plan enforcement exists yet. The onboarding preview tells users the plan is planned and unavailable.
