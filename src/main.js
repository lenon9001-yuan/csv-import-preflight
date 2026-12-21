import './style.css';
import './home.css';
import { setupAnalytics } from './analytics.js';

document.querySelector('#year').textContent = new Date().getFullYear();
if (import.meta.env.VITE_CHECKOUT_MODE === 'test') {
  document.querySelector('#pricing-test-notice').hidden = false;
} else {
  setupAnalytics('/');
}
