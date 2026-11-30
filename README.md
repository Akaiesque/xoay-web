# XOAY 2027 — one pager on Cloudflare Workers

A static one-page site built on the XOAY 2027 brand kit, served by a Cloudflare Worker that also stores sign-ups.

## Structure

| Path | What it is |
| --- | --- |
| `public/index.html` | The page (styles + script inline; brand tokens at the top of `<style>`) |
| `public/404.html` | Branded not-found page |
| `public/_headers` | Security headers (CSP, HSTS, etc.) and 30-day caching for `/assets/*` |
| `public/assets/` | Transparent mark, social share image, logo, favicon, app icon, event photos (`history/`) |
| `public/assets/fonts/` | Young Typeface collection (© Lê Phước Sang, SIL OFL 1.1, see `OFL.txt`): PS Hội for headings/buttons, Young Regular for body and labels. No Google Fonts. |
| `src/worker.js` | Worker: the sign-up API (runs only for `/api/*`) |
| `wrangler.jsonc` | Worker config: static assets + KV binding |

## API

| Route | Description |
| --- | --- |
| `POST /api/subscribe` | `{ name, email, role }` → saves one record per email in KV. Validates input, rejects cross-site posts, has a hidden bot trap and a 5-per-10-min per-IP limit. Re-submitting updates the name/role. |
| `GET /api/signups` | All sign-ups as JSON. Requires `Authorization: Bearer <ADMIN_TOKEN>`. |
| `GET /api/signups.csv` | Same, as a CSV (opens correctly in Excel/Sheets with Vietnamese text). |
| `GET /api/health` | `{ "ok": true }` |

## Run locally

```sh
npm install
echo 'ADMIN_TOKEN="local-dev-token"' > .dev.vars
npm run dev            # http://localhost:8787
```

## Live

https://xoayvietnam.com (www.xoayvietnam.com redirects here; also https://xoay-2027.akaiesque.workers.dev)

## Deploy updates

```sh
npx wrangler login     # once
npm run deploy
```

## First-time setup (already done for this account)

```sh
npx wrangler login
npm run kv:create      # copy the printed id into wrangler.jsonc → kv_namespaces[0].id
npm run secret:admin   # choose a long random token for exporting sign-ups
npm run deploy         # → https://xoay-2027.<your-subdomain>.workers.dev
```

To use your own domain, add it under the Worker's **Settings → Domains & Routes** in the Cloudflare dashboard.

## Export sign-ups

```sh
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://<your-domain>/api/signups.csv -o signups.csv
```

## Before launch

Replace the quarter-level timeline and placeholder programme details with real dates and venues.
