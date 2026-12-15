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

Leave `VITE_CHECKOUT_MODE` unset for free downloads. Paid mode charges US$5 per CSV through Stripe-hosted Checkout. The same browser can restore access by selecting the same file. To test, use Stripe's test card with a fictional CSV and confirm that all four downloads become available after payment. Production uses `live`, the matching live key, and an explicit `CHECKOUT_ORIGIN`. Client-side processing keeps CSV content off the server. The download restriction is enforced in the interface and can be bypassed by someone who modifies the client code.

## MVP features

- Browser-only CSV parsing; files are not uploaded to a server.
- Required-field, email, phone, and date validation.
- Exact-match deduplication by mapped email and phone columns.
- Local normalization with a per-row audit trail.
- Separate `clean.csv`, `rejected.csv`, `duplicates.csv`, and `full-report.csv` downloads.
