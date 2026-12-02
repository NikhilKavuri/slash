# Slash — product research before checkout

The active project is `Affiliate/slash` (the Git checkout). The sibling
`Affiliate/backend` and `Affiliate/frontend` directories are older copies;
do not start them when testing this version.

## Local setup

Backend (Python 3.12+):

```powershell
cd backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt
# Copy .env.example to .env only if .env does not already exist.
.venv/Scripts/python -m uvicorn main:app --host 127.0.0.1 --port 8012
```

Set `GEMINI_API_KEY` in `backend/.env`. Set `FRONTEND_URL` to the exact frontend
origin, e.g. `http://127.0.0.1:3013`. The model is configurable with `GEMINI_MODEL`.
The default is Gemini 3.1 Flash Lite (`gemini-3.1-flash-lite`). The chosen model needs Google
Search grounding and URL context access, plus available project quota/billing.
The app never falls back to an ungrounded model when research fails.

Frontend, in another terminal:

Use a current Node.js LTS release. The frontend is on Next.js 15.5.29 and React
19.3.1; Next's PostCSS dependency is overridden to the audited 8.5.34 patch.

```powershell
cd frontend
npm ci
$env:NEXT_PUBLIC_API_URL='http://127.0.0.1:8012/api/v1'
npm run dev -- --hostname 127.0.0.1 --port 3013
```

Open `http://127.0.0.1:3013`. The process environment above overrides an older
API URL in `.env.local`. For deployment, set the public backend URL at frontend
build time and set `FRONTEND_URL` to the deployed frontend origin.

Do not put API keys in example files, source, `NEXT_PUBLIC_*` variables, or chat.
Local environment files are Git-ignored and excluded from the Docker context.

## Research flow

1. Accept a public product URL (including opaque IDs), an ID with its app name,
   or a free-text product description. Input is bounded; the server does not
   fetch arbitrary user URLs on its own network.
2. Gemini uses Search and URL context to identify the product and research
   specifications, variants, reviews, limitations, policies and purchase listings.
   Retailers and categories are discovered by the model, without brand lists,
   ASIN lookups, retailer CSS selectors, or product-recognition regex.
3. A second AI pass structures only the claim-level grounded passages. Every
   displayed fact has evidence references. Missing/invalid references are rejected.
4. Exact-variant offers need a supported URL; numeric prices additionally need
   an exact amount excerpt and explicit currency evidence from a related source.
   Unsupported prices remain unknown. Amounts in different currencies are not
   ranked against each other. No coupons or delivery estimates are invented.
5. The UI shows details even when purchase offers are missing. Ambiguity leads
   to a clarification request. Original input remains editable after an error.

Sources and grounded research passages are inspectable. Passages are **AI-written
research with provider grounding**, not guaranteed verbatim extracts from retailer
pages. Structural validation cannot prove semantic correctness or product
authenticity. Search indexes may be stale and some app-only, login-protected,
regional or blocked listings cannot be read. This is not a guarantee that every
product or every detail can be found. Confirm price, stock and seller at checkout.

## Affiliate configuration

`AMAZON_AFFILIATE_TAG` must be your own approved Amazon India Associates tag.
Blank means no Amazon affiliate tagging. Tags apply only to amazon.in and its
subdomains, never similarly named domains.

Other partners use `AFFILIATE_LINKS`, a JSON object mapping an **exact merchant
hostname** to an approved deep-link template supplied by your enrolled network.
Each template must contain one `{url}` placeholder. The server percent-encodes
the product URL into that placeholder. Configure each hostname you actually use.
Do not guess a network's link format or assume every merchant is eligible.

Without configuration, the button opens the original store link and the UI says
affiliate tracking is not configured. Configured links are disclosed and marked
`rel="sponsored"`. A configured link is not proof that a commission will be paid:
approval, merchant eligibility, app attribution, qualifying purchases and the
network's rules still apply. Conversion reporting and payouts happen through
your partner account; this app does not claim to observe those purchases.

## API and operational limits

- `POST /api/v1/compare` accepts `{ "query_or_url": "..." }` and cancels provider
  work when the client disconnects.
- `GET /api/v1/compare/stream?q=...` runs the same pipeline and emits `status`,
  heartbeat comments, then `complete` or `research_error`. It cancels on disconnect.
- The new response contract is in `research_models.py` and `frontend/src/lib/research.ts`.
  It replaces the legacy price-comparison contract; deploy both sides together.
- `GET /api/v1/health` reports configuration presence, not provider availability.
- Requests have body/input caps, a total deadline, bounded concurrency, one
  transient provider retry and a short cache (300 seconds by default, max 64 entries).
- Rate limits and caching are process-local. Before a public multi-worker launch,
  enforce shared rate/budget limits at a gateway or shared store. A process-local
  limit is not an account-wide spend cap or complete abuse protection.

Fabricated trending offers, testimonials, MRP, coupons, authenticity scores and
price histories have been removed. Old catalog databases are left untouched but
are not read by this pipeline because their seed data lacks trustworthy provenance.
Historical-price tracking and catalog refresh are disabled pending a source-backed
observation store. The former cron is now a manual health check.

## Verification

```powershell
cd backend
python -m unittest test_pipeline -v
cd ../frontend
npm test
npm run build
```

The regression suite uses deterministic provider fixtures and makes no paid API
calls. Live calls require separate verification with available provider quota.

Latest local verification:
- 28 backend regression tests passed.
- 6 frontend API-contract tests passed.
- Next.js production build passed after the dependency upgrade.
- Production page and all seven referenced JS/CSS assets returned HTTP 200.
- Backend health, input rejection and configured-origin CORS checks passed.
- `npm audit --omit=dev` reported zero vulnerabilities.
- Visual browser testing was unavailable because the browser/native automation
  host could not be reached.
- Live research was attempted with the configured keys. Google returned HTTP
  429 quota-exceeded responses on the default, lighter and latest-alias models.
  No successful live research result or affiliate attribution has been verified.

The old seed script and old backend example contained a database credential.
They were removed from this working checkout. Rotate that credential and review
repository history; working-tree deletion does not revoke or erase it.

Provider references:
- [Google Search grounding](https://ai.google.dev/gemini-api/docs/google-search)
- [URL context](https://ai.google.dev/gemini-api/docs/url-context)
- [GenerateContent API](https://ai.google.dev/api/generate-content)
