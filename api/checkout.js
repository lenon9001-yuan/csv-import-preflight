import { createHash } from 'node:crypto';
import {
  ANNUAL_ORDER, ANNUAL_PRICE_CENTS, EXPORT_CURRENCY, EXPORT_ORDER, EXPORT_PRICE_CENTS, LEGACY_EXPORT_ORDER,
} from '../src/checkout-price.js';

const reply = (res, status, body) => res.status(status).json(body);
const isSessionId = (value) => typeof value === 'string' && /^cs_(test|live)_[a-zA-Z0-9]{10,200}$/.test(value);
const isReference = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isAttempt = (value) => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value);
const hashProof = (value) => createHash('sha256').update(value).digest('hex');

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return reply(res, 405, { error: 'Method not allowed.' });
  }

  const mode = process.env.VITE_CHECKOUT_MODE;
  const key = process.env.STRIPE_SECRET_KEY;
  const primaryOrigin = process.env.CHECKOUT_ORIGIN
    || (mode === 'test' && process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : null);
  if (!['test', 'live'].includes(mode) || !new RegExp(`^(sk|rk)_${mode}_`).test(key ?? '') || !primaryOrigin) {
    return reply(res, 503, { error: 'Checkout is unavailable right now.' });
  }
  const origin = req.headers.origin;
  const additionalOrigin = mode === 'live' ? process.env.CHECKOUT_ADDITIONAL_ORIGIN : null;
  if (!origin || (origin !== primaryOrigin && origin !== additionalOrigin)
    || !req.headers['content-type']?.startsWith('application/json')) {
    return reply(res, 403, { error: 'Checkout must be opened from the tool.' });
  }

  const { action, fileId, sessionId, attempt, proof, plan = 'single' } = req.body ?? {};
  if (!['single', 'annual'].includes(plan)) return reply(res, 400, { error: 'Invalid plan.' });
  const annual = plan === 'annual';
  if (!isReference(annual ? proof : fileId)) return reply(res, 400, { error: 'Invalid checkout reference.' });

  async function stripe(path, options = {}) {
    const result = await fetch(`https://api.stripe.com/v1${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': '2026-09-30.endive', ...options.headers },
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) throw new Error('Stripe request failed');
    return result.json();
  }

  try {
    if (annual && ['verify', 'portal'].includes(action) && isSessionId(sessionId)) {
      const session = await stripe(`/checkout/sessions/${sessionId}?expand[]=subscription`);
      if (session.metadata?.product !== ANNUAL_ORDER || session.metadata?.proof_hash !== hashProof(proof)
        || session.mode !== 'subscription' || session.livemode !== (mode === 'live')
        || session.currency !== EXPORT_CURRENCY || session.amount_total !== ANNUAL_PRICE_CENTS) {
        return reply(res, 403, { error: 'This subscription does not match the recovery code.' });
      }
      const subscription = session.subscription;
      const purchased = session.status === 'complete' && session.payment_status === 'paid'
        && typeof session.customer === 'string' && subscription?.customer === session.customer
        && subscription.metadata?.product === ANNUAL_ORDER;
      const items = subscription?.items?.data;
      const price = items?.[0]?.price;
      const active = Boolean(purchased && subscription.status === 'active' && !subscription.pause_collection
        && items?.length === 1 && items[0].quantity === 1 && price?.currency === EXPORT_CURRENCY
        && price.unit_amount === ANNUAL_PRICE_CENTS && price.recurring?.interval === 'year'
        && price.recurring.interval_count === 1);
      if (action === 'portal') {
        if (!purchased) return reply(res, 403, { error: 'Complete checkout before managing billing.' });
        const portal = await stripe('/billing_portal/sessions', {
          method: 'POST',
          body: new URLSearchParams({ customer: session.customer, return_url: `${origin}/app/` }),
        });
        return reply(res, 200, { url: portal.url });
      }
      return reply(res, 200, {
        active, purchased, canRestart: ['canceled', 'incomplete_expired'].includes(subscription?.status),
        expired: session.status === 'expired',
        url: session.status === 'open' ? session.url : null,
      });
    }

    if (action === 'verify' && isSessionId(sessionId)) {
      const session = await stripe(`/checkout/sessions/${sessionId}?expand[]=payment_intent.latest_charge`);
      const expected = { [LEGACY_EXPORT_ORDER]: 500, [EXPORT_ORDER]: EXPORT_PRICE_CENTS };
      const matches = Object.hasOwn(expected, session.metadata?.product)
        && session.metadata?.file_id === fileId
        && session.mode === 'payment'
        && session.livemode === (mode === 'live')
        && session.currency === EXPORT_CURRENCY
        && session.amount_total === expected[session.metadata.product];
      if (!matches) return reply(res, 403, { error: 'This checkout does not match this file.' });
      const charge = session.payment_intent?.latest_charge;
      const paid = session.status === 'complete' && session.payment_status === 'paid'
        && charge?.paid === true && charge.amount_refunded === 0 && !charge.disputed;
      return reply(res, 200, { paid, expired: session.status === 'expired', url: session.status === 'open' ? session.url : null });
    }

    if (action === 'create' && isAttempt(attempt)) {
      const product = annual ? ANNUAL_ORDER : EXPORT_ORDER;
      const configuredPrice = annual ? process.env.STRIPE_ANNUAL_PRICE_ID : process.env.STRIPE_SINGLE_PRICE_ID;
      const body = new URLSearchParams({
        mode: annual ? 'subscription' : 'payment',
        'allowed_payment_method_types[0]': 'card',
        'line_items[0][quantity]': '1',
        'metadata[product]': product,
        success_url: `${origin}/app/?checkout=complete`,
        cancel_url: `${origin}/app/?checkout=cancelled`,
      });
      if (/^price_[a-zA-Z0-9]+$/.test(configuredPrice ?? '')) {
        const price = await stripe(`/prices/${configuredPrice}`);
        if (!price.active || price.livemode !== (mode === 'live') || price.currency !== EXPORT_CURRENCY
          || price.unit_amount !== (annual ? ANNUAL_PRICE_CENTS : EXPORT_PRICE_CENTS)
          || (annual ? price.recurring?.interval !== 'year' || price.recurring.interval_count !== 1 : Boolean(price.recurring))) {
          return reply(res, 503, { error: 'Checkout price is unavailable right now.' });
        }
        body.set('line_items[0][price]', configuredPrice);
      } else {
        body.set('line_items[0][price_data][currency]', EXPORT_CURRENCY);
        body.set('line_items[0][price_data][unit_amount]', String(annual ? ANNUAL_PRICE_CENTS : EXPORT_PRICE_CENTS));
        body.set('line_items[0][price_data][product_data][name]', annual
          ? 'CSV Import Preflight — Annual Unlimited' : 'CSV Import Preflight — Export one file');
        if (annual) body.set('line_items[0][price_data][recurring][interval]', 'year');
      }
      const reference = annual ? hashProof(proof) : fileId;
      if (annual) {
        body.set('metadata[proof_hash]', reference);
        body.set('subscription_data[metadata][product]', ANNUAL_ORDER);
      } else {
        body.set('metadata[file_id]', reference);
      }
      const session = await stripe('/checkout/sessions', {
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': `${product}-endive-${reference}-${attempt}` },
      });
      return reply(res, 200, { sessionId: session.id, url: session.url });
    }

    return reply(res, 400, { error: 'Invalid checkout request.' });
  } catch {
    return reply(res, 502, { error: 'Could not reach Stripe. Please try again.' });
  }
}
