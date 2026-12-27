import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        merger: resolve(import.meta.dirname, 'merge-csv-files/index.html'),
        landing: resolve(import.meta.dirname, 'index.html'),
        app: resolve(import.meta.dirname, 'app/index.html'),
        about: resolve(import.meta.dirname, 'about/index.html'),
        terms: resolve(import.meta.dirname, 'terms/index.html'),
        privacy: resolve(import.meta.dirname, 'privacy-policy/index.html'),
        contact: resolve(import.meta.dirname, 'contact/index.html'),
        validateCsv: resolve(import.meta.dirname, 'guides/validate-csv/index.html'),
        removeDuplicates: resolve(import.meta.dirname, 'guides/remove-duplicates-from-csv/index.html'),
        crmImportChecklist: resolve(import.meta.dirname, 'guides/crm-import-checklist/index.html'),
        checkCsvErrors: resolve(import.meta.dirname, 'guides/check-csv-file-for-errors/index.html'),
        hubspotPhoneFormat: resolve(import.meta.dirname, 'guides/hubspot-phone-number-format/index.html'),
        tradeShowCsvHubSpot: resolve(import.meta.dirname, 'guides/clean-trade-show-csv-for-hubspot/index.html'),
      },
    },
  },
});
