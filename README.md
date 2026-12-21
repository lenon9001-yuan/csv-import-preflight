# CSV Import Preflight landing page

Marketing site for a local-first CSV cleaner and CRM import preflight tool.

**Live site:** [www.csvpreflight.fyi](https://www.csvpreflight.fyi/)

**Cleaner app:** [www.csvpreflight.fyi/app/](https://www.csvpreflight.fyi/app/)

**Development SOP:** [docs/APP-DEVELOPMENT-SOP.zh-CN.md](docs/APP-DEVELOPMENT-SOP.zh-CN.md)

**Beta user guide:** [docs/USER-GUIDE.md](docs/USER-GUIDE.md)

## Local development

```bash
npm install
npm run dev
```

## Production build

```bash
npm run build
```

The generated `dist/` directory can be deployed to Vercel as a static Vite project.

## Stripe export checkout

Configure these variables on the Vercel deployment, then redeploy:

| Variable | Sandbox deployment |
| --- | --- |
| `VITE_CHECKOUT_MODE` | `test` |
| `CHECKOUT_ORIGIN` | Exact deployment origin, without a trailing slash. If unset in test mode, use the Vercel branch URL. |
| `CHECKOUT_ADDITIONAL_ORIGIN` | Optional second exact origin for live checkout during a domain move. |
| `STRIPE_SECRET_KEY` | Server-only key from the CSV Import Preflight sandbox |
| `STRIPE_SINGLE_PRICE_ID` | Optional Stripe catalog price. USD 6, one-time. |
| `STRIPE_ANNUAL_PRICE_ID` | Optional Stripe catalog price. USD 9, recurring every year. |

Up to 200 data rows download without a Stripe request. Larger files can be purchased for US$6 per file or covered by the US$9 annual subscription. Existing US$5 purchases still work for the original file in the same browser. Annual access checks the Stripe subscription, and a private recovery code can restore access in another browser. Enable Stripe's customer portal for the matching mode and configure cancellation at the end of the paid period. The Stripe key needs Checkout Sessions, Payment Intents, Charges and Refunds, Subscriptions, and Customer Portal permissions. Catalog prices also require Prices read access.

Test both purchases using Stripe sandbox mode and fictional CSVs, including 200- and 201-row files, then confirm annual access on a second CSV, recovery, and cancellation through the portal. Production uses `live`, the matching live key and an explicit `CHECKOUT_ORIGIN`. Files stay on the device. Download gating happens in the client interface because the CSV is processed locally.

## MVP features

- Browser-only CSV parsing; files are not uploaded to a server.
- Required-field, email, phone, and date validation.
- Exact-match deduplication by mapped email and phone columns.
- Local normalization with a per-row audit trail.
- Separate `clean.csv`, `rejected.csv`, `duplicates.csv`, and `full-report.csv` downloads.
