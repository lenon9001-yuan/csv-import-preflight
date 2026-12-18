import './style.css';
import './home.css';
import { setupAnalytics } from './analytics.js';

document.querySelector('#year').textContent = new Date().getFullYear();
setupAnalytics('/');
