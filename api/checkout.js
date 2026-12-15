import { EXPORT_PRICE_CENTS, EXPORT_CURRENCY, EXPORT_ORDER } from '../src/checkout-price.js';

const reply = (res, status, body) => res.status(status).json(body);
const isSessionId = (value) => typeof value === 'string' && /^cs_(test|live)_[a-zA-Z0-9]{10,200}$/.test(value);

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

  const { action, fileId, sessionId, attempt } = req.body ?? {};
  if (typeof fileId !== 'string' || !/^[a-f0-9]{64}$/.test(fileId)) {
    return reply(res, 400, { error: 'Invalid file reference.' });
  }

  async function stripe(path, options = {}) {
    const result = await fetch(`https://api.stripe.com/v1/checkout/sessions${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': '2026-09-30.endive', ...options.headers },
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) throw new Error('Stripe request failed');
    return result.json();
  }

  try {
    if (action === 'verify' && isSessionId(sessionId)) {
      const session = await stripe(`/${sessionId}?expand[]=payment_intent.latest_charge`);
      const matches = session.metadata?.product === EXPORT_ORDER
        && session.metadata?.file_id === fileId
        && session.mode === 'payment'
        && session.livemode === (mode === 'live')
        && session.currency === EXPORT_CURRENCY
        && session.amount_total === EXPORT_PRICE_CENTS;
      if (!matches) return reply(res, 403, { error: 'This checkout does not match this file.' });
      const charge = session.payment_intent?.latest_charge;
      const paid = session.status === 'complete' && session.payment_status === 'paid'
        && charge?.paid === true && charge.amount_refunded === 0 && !charge.disputed;
      return reply(res, 200, { paid, expired: session.status === 'expired', url: session.status === 'open' ? session.url : null });
    }

    if (action === 'create' && typeof attempt === 'string' && /^[0-9a-f-]{36}$/.test(attempt)) {
      const body = new URLSearchParams({
        mode: 'payment',
        'allowed_payment_method_types[0]': 'card',
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': EXPORT_CURRENCY,
        'line_items[0][price_data][unit_amount]': String(EXPORT_PRICE_CENTS),
        'line_items[0][price_data][product_data][name]': 'CSV Import Preflight — Export one file',
        'metadata[product]': EXPORT_ORDER,
        'metadata[file_id]': fileId,
        success_url: `${origin}/app/?checkout=complete`,
        cancel_url: `${origin}/app/?checkout=cancelled`,
      });
      const session = await stripe('', {
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': `${EXPORT_ORDER}-endive-${fileId}-${attempt}` },
      });
      return reply(res, 200, { sessionId: session.id, url: session.url });
    }

    return reply(res, 400, { error: 'Invalid checkout request.' });
  } catch {
    return reply(res, 502, { error: 'Could not reach Stripe. Please try again.' });
  }
}
