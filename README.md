# Kaam Card

- Live: https://kaam-card.rutvi-rupani-2024.workers.dev
- Health check: https://kaam-card.rutvi-rupani-2024.workers.dev/api/health

This is the starting point. The app itself is not built yet.

## How it is built

- **Cloudflare Workers** (free plan): static pages in `public/`, the API in `src/worker.js`. Plain HTML, CSS and JavaScript with no build step and no runtime dependencies.
- **Durable Objects** (SQLite-backed, free plan):
  - `Store` (`src/store.js`) keeps all app data in its built-in SQLite database. There is no outside database. Schema changes are numbered steps that run once, in order, and only ever add things.
  - `Limiter` (`src/limiter.js`) counts API requests per address and turns away more than 300 a minute from one address. IPv6 addresses are counted per /64.
- Only `/api/*` runs the Worker. Every other address is served straight from `public/`.
- Every change request needs the `x-kaam: 1` header and a same-origin check, so other sites cannot act for a signed-in person.
- No secrets in the code or the config. Anything secret the app needs, it makes and keeps itself.

## Run it yourself, free

You need a free Cloudflare account.

1. Run it on your computer: `npx wrangler@4.20.0 dev`
2. In `wrangler.jsonc`, set `APP_ORIGIN` to your Worker's address.
3. Deploy: `npx wrangler@4.20.0 deploy`
