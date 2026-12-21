import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createHash } from 'node:crypto';
import checkout from '../api/checkout.js';
import { FREE_ROW_LIMIT } from '../src/checkout-price.js';
import { parseCsvText } from '../src/cleaner/parse.js';

const origin = 'https://example.test';
const fileId = 'a'.repeat(64);
const sessionId = 'cs_test_example0123456789';
const attempt = '00000000-0000-4000-8000-000000000001';

beforeEach(() => {
  vi.stubEnv('VITE_CHECKOUT_MODE', 'test');
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_mock');
  vi.stubEnv('CHECKOUT_ORIGIN', origin);
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function send(body, requestOrigin = origin) {
  const response = { setHeader: vi.fn(), status: vi.fn(), json: vi.fn() };
  response.status.mockReturnValue(response);
  await checkout({
    method: 'POST',
    headers: { origin: requestOrigin, 'content-type': 'application/json' },
    body,
  }, response);
  return { status: response.status.mock.calls[0][0], body: response.json.mock.calls[0][0] };
}

test('sets the one-time price on the server and uses a stable retry key', async () => {
  fetch.mockResolvedValue(Response.json({ id: sessionId, url: 'https://checkout.stripe.com/example' }));
  const body = { action: 'create', fileId, attempt, amount: 1 };
  expect((await send(body)).body.sessionId).toBe(sessionId);
  await send(body);
  const [url, options] = fetch.mock.calls[0];
  expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
  expect(options.body.get('line_items[0][price_data][unit_amount]')).toBe('600');
  expect(options.body.get('metadata[file_id]')).toBe(fileId);
  expect(options.headers['Idempotency-Key']).toBe(fetch.mock.calls[1][1].headers['Idempotency-Key']);
});

const proof = 'b'.repeat(64);
const proofHash = createHash('sha256').update(proof).digest('hex');
const annualRequest = { plan: 'annual', proof, sessionId };
const annualSession = (status = 'active') => ({
  status: 'complete', payment_status: 'paid', mode: 'subscription', livemode: false,
  currency: 'usd', amount_total: 900, customer: 'cus_example',
  metadata: { product: 'csv-annual-v1', proof_hash: proofHash },
  subscription: {
    status, customer: 'cus_example', metadata: { product: 'csv-annual-v1' },
    items: { data: [{ quantity: 1, price: { currency: 'usd', unit_amount: 900, recurring: { interval: 'year', interval_count: 1 } } }] },
  },
});

test.each([200, 201])('counts %i data rows without counting headers or blank lines', (rowCount) => {
  const csv = 'Name,Email\n\n' + Array.from({ length: rowCount }, () => 'Demo,demo@example.com\n').join('') + '\n';
  expect(parseCsvText(csv).rowCount).toBe(rowCount);
  expect(parseCsvText(csv).rowCount <= FREE_ROW_LIMIT).toBe(rowCount === 200);
});

test('configured Stripe annual prices must actually recur at US$9 yearly', async () => {
  vi.stubEnv('STRIPE_ANNUAL_PRICE_ID', 'price_testAnnual');
  const price = { active: true, livemode: false, currency: 'usd', unit_amount: 900, recurring: { interval_count: 1 } };
  fetch.mockResolvedValueOnce(Response.json({ ...price, recurring: { ...price.recurring, interval: 'month' } }));
  fetch.mockResolvedValueOnce(Response.json({ ...price, recurring: { ...price.recurring, interval: 'year' } }));
  fetch.mockResolvedValueOnce(Response.json({ id: sessionId, url: 'https://checkout.stripe.com/example' }));
  expect((await send({ ...annualRequest, action: 'create', attempt })).status).toBe(503);
  expect((await send({ ...annualRequest, action: 'create', attempt })).status).toBe(200);
  expect(fetch.mock.lastCall[1].body.get('line_items[0][price]')).toBe('price_testAnnual');
});

test('creates annual Checkout at US$9 a year without sending a CSV reference', async () => {
  fetch.mockResolvedValue(Response.json({ id: sessionId, url: 'https://checkout.stripe.com/example' }));
  expect((await send({ ...annualRequest, action: 'create', attempt, amount: 5 })).body.sessionId).toBe(sessionId);
  const [, options] = fetch.mock.calls[0];
  expect(options.body.get('mode')).toBe('subscription');
  expect(options.body.get('line_items[0][price_data][unit_amount]')).toBe('900');
  expect(options.body.get('line_items[0][price_data][recurring][interval]')).toBe('year');
  expect(options.body.get('metadata[proof_hash]')).toBe(proofHash);
  expect(options.body.get('metadata[file_id]')).toBeNull();
  expect(options.body.toString()).not.toContain(proof);
});

test.each([['active', true], ['past_due', false], ['unpaid', false], ['canceled', false]])(
  'annual verification handles a %s subscription',
  async (status, active) => {
    fetch.mockResolvedValue(Response.json(annualSession(status)));
    expect((await send({ ...annualRequest, action: 'verify' })).body.active).toBe(active);
  },
);

test('annual verification and billing reject the wrong recovery proof', async () => {
  for (const action of ['verify', 'portal']) {
    fetch.mockResolvedValueOnce(Response.json(annualSession()));
    expect((await send({ ...annualRequest, action, proof: 'c'.repeat(64) })).status).toBe(403);
  }
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('billing portal uses the verified Stripe customer', async () => {
  fetch.mockResolvedValueOnce(Response.json(annualSession()));
  fetch.mockResolvedValueOnce(Response.json({ url: 'https://billing.stripe.com/p/session/example' }));
  expect((await send({ ...annualRequest, action: 'portal', customer: 'cus_other' })).body.url).toContain('billing.stripe.com');
  const [url, options] = fetch.mock.lastCall;
  expect(url).toBe('https://api.stripe.com/v1/billing_portal/sessions');
  expect(options.body.get('customer')).toBe('cus_example');
});

test.each([
  ['paid', {}, true],
  ['unpaid', { payment_status: 'unpaid' }, false],
  ['refunded', { payment_intent: { latest_charge: { paid: true, amount_refunded: 500 } } }, false],
  ['disputed', { payment_intent: { latest_charge: { paid: true, amount_refunded: 0, disputed: true } } }, false],
])('handles a %s Checkout Session', async (_label, overrides, paid) => {
  fetch.mockResolvedValue(Response.json({
    status: 'complete', payment_status: 'paid', mode: 'payment',
    livemode: false, currency: 'usd', amount_total: 500,
    metadata: { product: 'csv-export-v1', file_id: fileId },
    payment_intent: { latest_charge: { paid: true, amount_refunded: 0, disputed: false } },
    ...overrides,
  }));
  expect(await send({ action: 'verify', fileId, sessionId })).toEqual({
    status: 200, body: { paid, expired: false, url: null },
  });
});

test('rejects a session for another CSV or Stripe mode', async () => {
  const session = {
    mode: 'payment', currency: 'usd', amount_total: 500,
    metadata: { product: 'csv-export-v1', file_id: 'b'.repeat(64) },
    livemode: false,
  };
  fetch.mockResolvedValueOnce(Response.json(session));
  expect((await send({ action: 'verify', fileId, sessionId })).status).toBe(403);
  fetch.mockResolvedValueOnce(Response.json({ ...session, livemode: true, metadata: { ...session.metadata, file_id: fileId } }));
  expect((await send({ action: 'verify', fileId, sessionId })).status).toBe(403);
});

test('blocks cross-origin checkout and a key in the wrong mode', async () => {
  expect((await send({ action: 'create', fileId, attempt }, 'https://elsewhere.test')).status).toBe(403);
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_live_mock');
  expect((await send({ action: 'create', fileId, attempt })).status).toBe(503);
  expect(fetch).not.toHaveBeenCalled();
});

test('returns live checkout to the originating site during a domain move', async () => {
  const newOrigin = 'https://www.csvpreflight.fyi';
  const body = { action: 'create', fileId, attempt };
  vi.stubEnv('CHECKOUT_ADDITIONAL_ORIGIN', newOrigin);
  expect((await send(body, newOrigin)).status).toBe(403);

  vi.stubEnv('VITE_CHECKOUT_MODE', 'live');
  vi.stubEnv('STRIPE_SECRET_KEY', 'rk_live_mock');
  fetch.mockImplementation(async () => Response.json({ id: 'cs_live_example0123456789' }));
  for (const allowedOrigin of [newOrigin, origin]) {
    expect((await send(body, allowedOrigin)).status).toBe(200);
    expect(fetch.mock.lastCall[1].body.get('success_url')).toBe(`${allowedOrigin}/app/?checkout=complete`);
    expect(fetch.mock.lastCall[1].body.get('cancel_url')).toBe(`${allowedOrigin}/app/?checkout=cancelled`);
  }
  expect((await send(body, 'https://unrelated.test')).status).toBe(403);
});
