import { ANNUAL_PRICE_CENTS, EXPORT_PRICE_CENTS, FREE_ROW_LIMIT } from './checkout-price.js';

const annualStorageKey = 'csv-checkout-annual';
const returnStorageKey = 'csv-checkout-return';
const priceLabel = (cents) => `US$${cents / 100}`;
const readOrder = (key) => JSON.parse(localStorage.getItem(key) || 'null');
const saveOrder = (key, order) => localStorage.setItem(key, JSON.stringify(order));
const createProof = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  (byte) => byte.toString(16).padStart(2, '0')).join('');

async function request(body) {
  const response = await fetch('/api/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Checkout is unavailable right now.');
  return result;
}

export function setupCheckout(getFile, getRowCount) {
  const $ = (selector) => document.querySelector(selector);
  const singleButton = $('#buy-exports');
  const annualButton = $('#buy-annual');
  const annualAccessButton = $('#buy-annual-access');
  const status = $('#checkout-status');
  const accountStatus = $('#annual-status');
  const manage = $('#manage-annual');
  const recoveryCode = $('#annual-recovery-code');
  const recoverySection = $('#annual-recovery-section');
  const restore = $('#restore-annual');
  const downloads = [...document.querySelectorAll('[data-download]')];
  let fileReference;
  let fileReferencePromise;
  let paidFile;
  let annualResult;
  let pending;
  let busy = false;

  $('#checkout-panel').classList.remove('hidden');
  $('#checkout-pricing').classList.remove('hidden');
  $('#checkout-pricing').textContent = `Download up to ${FREE_ROW_LIMIT} data rows free. Preview larger files before paying.`;
  singleButton.textContent = `Export this CSV — ${priceLabel(EXPORT_PRICE_CENTS)}`;
  annualButton.textContent = `Annual Unlimited — ${priceLabel(ANNUAL_PRICE_CENTS)}/year`;
  annualAccessButton.textContent = annualButton.textContent;

  const returnUrl = new URL(location.href);
  const outcome = returnUrl.searchParams.get('checkout');
  if (outcome) {
    returnUrl.searchParams.delete('checkout');
    history.replaceState(null, '', returnUrl);
    const notice = $('#checkout-return');
    notice.textContent = outcome === 'complete'
      ? 'If your original tab is still open, return there for your results. For a single-file purchase, select the same CSV if you reopen the tool.'
      : 'Checkout closed. Your file remains in your original tool tab.';
    notice.classList.remove('hidden');
    if (outcome === 'complete') {
      try {
        localStorage.setItem(returnStorageKey, crypto.randomUUID());
      } catch {
        // Focus still rechecks Stripe if browser storage is unavailable.
      }
    }
  }

  function isFree() {
    const count = getRowCount();
    return Number.isInteger(count) && count <= FREE_ROW_LIMIT;
  }

  function canExport() {
    const file = getFile();
    return Boolean(file && (isFree() || paidFile === file || annualResult?.active));
  }

  function render() {
    const ready = canExport();
    for (const download of downloads) download.disabled = !ready;
    $('#checkout-offers').hidden = ready || !getFile();
    singleButton.disabled = busy;
    annualButton.disabled = busy;
    annualAccessButton.disabled = busy;
    annualButton.hidden = annualResult?.purchased && !annualResult.canRestart;
    annualAccessButton.hidden = annualButton.hidden;
    manage.disabled = busy;
    restore.disabled = busy;
    manage.hidden = !annualResult?.purchased;
    recoverySection.hidden = !annualResult?.purchased;
  }

  async function getReference(file) {
    if (fileReference !== file) {
      fileReference = file;
      fileReferencePromise = (async () => {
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
    return fileReferencePromise;
  }

  function annualRequest(action, order) {
    return request({ action, plan: 'annual', proof: order.proof, sessionId: order.sessionId, attempt: order.attempt });
  }

  function setAnnual(order, result) {
    annualResult = result;
    recoveryCode.value = result?.purchased ? `${order.sessionId}.${order.proof}` : '';
    accountStatus.textContent = result?.active ? 'Annual Unlimited is active.'
      : result?.purchased ? 'Annual access is inactive. Manage renewal or billing in Stripe.' : '';
  }

  function refresh() {
    render();
    if (pending) return pending;
    if (busy) return Promise.resolve();
    const file = getFile();
    const free = isFree();
    pending = (async () => {
      let order;
      try {
        order = readOrder(annualStorageKey);
        setAnnual(order, order?.sessionId ? await annualRequest('verify', order) : null);
      } catch (error) {
        setAnnual(null, null);
        accountStatus.textContent = error.message;
      }
      try {
        if (getFile() !== file) return;
        if (!file) {
          status.textContent = '';
        } else if (free) {
          status.textContent = `This file has ${getRowCount()} data rows. Your downloads are free.`;
        } else if (annualResult?.active) {
          status.textContent = 'Annual Unlimited is active. Your downloads are ready.';
        } else {
          status.textContent = `This file has ${getRowCount()} data rows. Free downloads cover up to ${FREE_ROW_LIMIT}.`;
          const fileId = await getReference(file);
          const order = readOrder(`csv-checkout:${fileId}`);
          if (!order?.sessionId) return;
          const result = await request({ action: 'verify', fileId, sessionId: order.sessionId });
          if (getFile() !== file) return;
          paidFile = result.paid ? file : null;
          if (result.paid) status.textContent = 'Payment confirmed. Your downloads are ready.';
          else if (result.url) status.textContent = 'A checkout is open for this file. Complete it or reopen it below.';
        }
      } catch (error) {
        if (getFile() === file) status.textContent = error.message;
      }
    })().finally(() => {
      pending = null;
      render();
      if (getFile() !== file) void refresh();
    });
    return pending;
  }

  async function purchase(plan) {
    const file = getFile();
    const annual = plan === 'annual';
    if (busy || (annual ? annualResult?.active : !file || canExport())) return;
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    let opened = false;
    busy = true;
    render();
    try {
      status.textContent = 'Opening Stripe Checkout…';
      const fileId = annual ? null : await getReference(file);
      const key = annual ? annualStorageKey : `csv-checkout:${fileId}`;
      const prepare = async () => {
        let order = readOrder(key);
        const createOrder = () => ({ attempt: crypto.randomUUID(), ...(annual ? { proof: createProof() } : {}) });
        const send = (action, order) => annual
          ? annualRequest(action, order)
          : request({ action, fileId, sessionId: order.sessionId, attempt: order.attempt });
        let result;
        if (order?.sessionId) {
          result = await send('verify', order);
          if (annual) setAnnual(order, result);
          if (result.active || result.paid) {
            if (result.paid) paidFile = file;
            status.textContent = 'Payment confirmed. Your downloads are ready.';
            return null;
          }
          if (result.purchased && !result.canRestart) {
            throw new Error('Manage your existing subscription in Stripe before starting another.');
          }
          if (!result.url && !result.expired && !result.purchased) {
            throw new Error('This payment is not ready. Try again shortly or contact support.');
          }
          if (result.url) return result.url;
          order = null;
        }
        order ??= createOrder();
        saveOrder(key, order);
        result = await send('create', order);
        saveOrder(key, { ...order, sessionId: result.sessionId });
        return result.url;
      };
      const url = await (navigator.locks ? navigator.locks.request(key, prepare) : prepare());
      if (!url || (!annual && getFile() !== file)) return;
      const destination = new URL(url);
      if (destination.origin !== 'https://checkout.stripe.com') throw new Error('Stripe did not return a checkout link.');
      if (tab && !tab.closed) tab.location.href = destination.href;
      else location.assign(destination.href);
      opened = true;
      status.textContent = 'Finish payment in Stripe, then return to this tab.';
      if (annual) accountStatus.textContent = status.textContent;
    } catch (error) {
      status.textContent = error.message;
      if (annual) accountStatus.textContent = error.message;
    } finally {
      if (!opened) tab?.close();
      busy = false;
      render();
      if (getFile() !== file) void refresh();
    }
  }

  singleButton.addEventListener('click', () => void purchase('single'));
  annualButton.addEventListener('click', () => void purchase('annual'));
  annualAccessButton.addEventListener('click', () => void purchase('annual'));
  manage.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    render();
    try {
      const order = readOrder(annualStorageKey);
      const result = await annualRequest('portal', order);
      const destination = new URL(result.url);
      if (destination.origin !== 'https://billing.stripe.com') throw new Error('Stripe did not return a billing portal link.');
      location.assign(destination.href);
    } catch (error) {
      accountStatus.textContent = error.message;
    } finally {
      busy = false;
      render();
    }
  });
  restore.addEventListener('click', async () => {
    if (busy) return;
    const code = $('#annual-restore-code');
    const match = /^(cs_(?:test|live)_[a-zA-Z0-9]{10,200})\.([a-f0-9]{64})$/.exec(code.value.trim());
    if (!match) {
      accountStatus.textContent = 'Enter the recovery code from your original browser.';
      return;
    }
    const order = { sessionId: match[1], proof: match[2] };
    busy = true;
    render();
    try {
      const result = await annualRequest('verify', order);
      if (!result.purchased) throw new Error('This code does not match a completed annual purchase.');
      saveOrder(annualStorageKey, order);
      setAnnual(order, result);
      code.value = '';
    } catch (error) {
      accountStatus.textContent = error.message;
    } finally {
      busy = false;
      render();
    }
  });
  window.addEventListener('focus', () => void refresh());
  window.addEventListener('storage', (event) => {
    if (event.key === annualStorageKey || event.key === returnStorageKey || event.key?.startsWith('csv-checkout:')) void refresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh();
  });
  void refresh();

  return {
    refresh: () => void refresh(),
    async canDownload() {
      if (isFree()) return true;
      await refresh();
      return canExport();
    },
  };
}
