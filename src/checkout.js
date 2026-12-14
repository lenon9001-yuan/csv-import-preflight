import { EXPORT_PRICE_CENTS } from './checkout-price.js';

export function setupCheckout(getFile) {
  const enabled = ['test', 'live'].includes(import.meta.env.VITE_CHECKOUT_MODE);
  const panel = document.querySelector('#checkout-panel');
  const button = document.querySelector('#buy-exports');
  const status = document.querySelector('#checkout-status');
  const downloads = [...document.querySelectorAll('[data-download]')];
  let unlockedFile = null;
  let referenceFile;
  let referencePromise;
  let busy = false;

  if (!enabled) return { refresh() {}, canDownload: () => true };
  panel.classList.remove('hidden');
  const price = `US$${(EXPORT_PRICE_CENTS / 100).toFixed(2)}`;
  button.textContent = `Unlock all four downloads — ${price}`;
  const pricingNotice = document.querySelector('#checkout-pricing');
  pricingNotice.textContent = `Preview for free. Export all four files for ${price} per CSV.`;
  pricingNotice.classList.remove('hidden');
  for (const download of downloads) download.disabled = true;

  const returnUrl = new URL(location.href);
  const outcome = returnUrl.searchParams.get('checkout');
  if (outcome) {
    returnUrl.searchParams.delete('checkout');
    history.replaceState(null, '', returnUrl);
    const notice = document.querySelector('#checkout-return');
    notice.textContent = outcome === 'complete'
      ? 'Return to your original tool tab to download. If you closed it, select the same CSV again in this browser.'
      : 'Checkout closed. You can continue reviewing your CSV in the original tab.';
    notice.classList.remove('hidden');
  }

  async function getReference(file) {
    if (referenceFile !== file) {
      referenceFile = file;
      referencePromise = (async () => {
        let salt = localStorage.getItem('csv-checkout-salt');
        if (!salt) {
          salt = crypto.randomUUID();
          localStorage.setItem('csv-checkout-salt', salt);
        }
        const bytes = await new Blob([salt, file]).arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      })();
    }
    return referencePromise;
  }

  async function request(body) {
    const response = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Checkout is unavailable right now.');
    return result;
  }

  async function update(purchase = false) {
    const file = getFile();
    for (const download of downloads) download.disabled = !file || unlockedFile !== file;
    button.hidden = Boolean(file && unlockedFile === file);
    button.disabled = busy || !file;
    if (!file || busy || unlockedFile === file) return;

    busy = true;
    button.disabled = true;
    const tab = purchase ? window.open('', '_blank') : null;
    if (tab) tab.opener = null;
    let navigated = false;
    try {
      status.textContent = purchase ? 'Opening Stripe Checkout…' : '';
      const fileId = await getReference(file);
      const storageKey = `csv-checkout:${fileId}`;
      let order = JSON.parse(localStorage.getItem(storageKey) || 'null');
      let checkout;
      if (order?.sessionId) {
        checkout = await request({ action: 'verify', fileId, sessionId: order.sessionId });
        if (getFile() !== file) return;
        if (checkout.paid) {
          unlockedFile = file;
          status.textContent = 'Payment confirmed. Your four downloads are ready.';
          return;
        }
        if (checkout.expired) {
          order = null;
          localStorage.removeItem(storageKey);
        } else if (!checkout.url) {
          status.textContent = 'Payment is not available for this order. Contact support for help.';
          return;
        } else if (!purchase) {
          status.textContent = 'A checkout is open for this file. Complete it or reopen it below.';
        }
      }
      if (!purchase || getFile() !== file) return;
      if (!checkout?.url) {
        order ??= { attempt: crypto.randomUUID() };
        localStorage.setItem(storageKey, JSON.stringify(order));
        checkout = await request({ action: 'create', fileId, attempt: order.attempt });
        order.sessionId = checkout.sessionId;
        localStorage.setItem(storageKey, JSON.stringify(order));
      }
      if (getFile() !== file) return;
      const stripeUrl = new URL(checkout.url);
      if (stripeUrl.origin !== 'https://checkout.stripe.com') throw new Error('Stripe did not return a checkout link.');
      if (tab && !tab.closed) {
        tab.location.href = stripeUrl.href;
        status.textContent = 'Finish payment in Stripe, then return to this tab.';
      } else {
        location.assign(stripeUrl.href);
      }
      navigated = true;
    } catch (error) {
      if (getFile() === file) status.textContent = error.message || 'Could not check payment. Please try again.';
    } finally {
      if (!navigated) tab?.close();
      busy = false;
      if (getFile() === file) {
        const unlocked = unlockedFile === file;
        for (const download of downloads) download.disabled = !unlocked;
        button.hidden = unlocked;
        button.disabled = false;
      } else {
        void update();
      }
    }
  }

  button.addEventListener('click', () => void update(true));
  window.addEventListener('focus', () => void update());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void update();
  });
  return { refresh: () => void update(), canDownload: () => Boolean(getFile() && getFile() === unlockedFile) };
}
