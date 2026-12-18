import './analytics.css';

const measurementId = 'G-MP81FDQ4YC';
const preferenceKey = 'csv-preflight-analytics';
const consentDefaults = {
  analytics_storage: 'denied',
  ad_storage: 'denied',
  ad_user_data: 'denied',
  ad_personalization: 'denied',
};
let enabled = false;

export function setupAnalytics(pagePath) {
  if (location.origin !== 'https://www.csvpreflight.fyi') return;

  let choice;
  try {
    choice = localStorage.getItem(preferenceKey);
  } catch {
    return;
  }

  const settings = document.createElement('details');
  settings.className = 'analytics-settings';
  settings.open = choice !== 'allow' && choice !== 'decline';
  settings.classList.toggle('analytics-pending', settings.open);
  settings.innerHTML = `
    <summary>Analytics preferences</summary>
    <p>Allow optional Google Analytics to help us understand which pages people visit and whether CSV previews work. Your file name and contents stay on your device. <a href="/privacy-policy/">Privacy policy</a></p>
    <div><button type="button" data-choice="allow">Allow analytics</button>
    <button type="button" data-choice="decline">Decline analytics</button></div>
    <p class="analytics-status" role="status"></p>
  `;
  document.querySelector('footer').after(settings);
  const status = settings.querySelector('.analytics-status');
  const pageLocation = new URL(pagePath, location.origin).href;
  const referrer = document.referrer ? new URL(document.referrer).origin : '';
  const disableKey = `ga-disable-${measurementId}`;
  let tagLoaded = false;
  let pageViewSent = false;

  function enableAnalytics() {
    if (enabled) return;
    window[disableKey] = false;
    window.dataLayer ??= [];
    window.gtag ??= function () { window.dataLayer.push(arguments); };
    if (!tagLoaded) {
      window.gtag('consent', 'default', consentDefaults);
      window.gtag('js', new Date());
      window.gtag('set', {
        page_location: pageLocation,
        page_referrer: referrer,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
      });
    }
    window.gtag('consent', 'update', { ...consentDefaults, analytics_storage: 'granted' });
    if (!tagLoaded) {
      window.gtag('config', measurementId, { send_page_view: false });
      const script = document.createElement('script');
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${measurementId}`;
      script.referrerPolicy = 'origin';
      document.head.append(script);
      tagLoaded = true;
    }
    enabled = true;
    if (!pageViewSent) {
      window.gtag('event', 'page_view', { page_location: pageLocation, page_referrer: referrer });
      pageViewSent = true;
    }
  }

  function disableAnalytics() {
    enabled = false;
    window[disableKey] = true;
    if (!tagLoaded) return;
    window.gtag('consent', 'update', consentDefaults);
    const propertyCookie = `_ga_${measurementId.slice(2)}`;
    for (const key of ['_ga', propertyCookie]) {
      document.cookie = `${key}=; Max-Age=0; Path=/`;
      const domain = location.hostname.replace(/^www\./, '');
      document.cookie = `${key}=; Max-Age=0; Path=/; Domain=${domain}`;
    }
  }

  function applyChoice(value) {
    settings.classList.remove('analytics-pending');
    if (value === 'allow') enableAnalytics();
    else disableAnalytics();
    status.textContent = value === 'allow' ? 'Analytics is allowed.' : 'Analytics is off.';
  }

  for (const button of settings.querySelectorAll('button')) {
    button.addEventListener('click', () => {
      const value = button.dataset.choice;
      try {
        localStorage.setItem(preferenceKey, value);
      } catch {
        // Keep the current page usable when storage has become unavailable.
      }
      applyChoice(value);
    });
  }

  if (choice === 'allow' || choice === 'decline') applyChoice(choice);
  window.addEventListener('storage', (event) => {
    if (event.key === preferenceKey && event.newValue === 'decline') applyChoice('decline');
  });
}

export function trackCsvPreviewSuccess() {
  if (enabled) window.gtag('event', 'csv_preview_success');
}
