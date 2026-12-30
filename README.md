# Kaam Card

A free web app for daily-wage workers and the people who pay them. A worker keeps a record of work done and money paid. The person who paid confirms it with one tap from a link, with no account. The worker can show the record to the next employer as a link or a printed card with a QR code.

- Live: https://kaam-card.rutvi-rupani-2024.workers.dev
- Try it without signing up: https://kaam-card.rutvi-rupani-2024.workers.dev/app#/demo

## What it does

- **Workers**: add work (days, hours or a fixed job) and payments in a few taps, with no internet. Money due per payer, month totals, full change history with record codes.
- **Confirm links**: send a link on WhatsApp. The payer taps "Yes, this is right" or says what is wrong. Records changed after sending drop out of the link. Undo for 2 minutes. The payer keeps a copy.
- **Work card**: a read-only link and a printable page with a QR code. The worker picks what it shows. Phone numbers, notes and ids never leave.
- **Crew sheets** for contractors: attendance grid, day rates, payments, weekly sharing to workers who have the app, printable slips for those who do not, and hand-over codes.
- **Identity without SMS**: a PIN on the phone, a recovery code, more than one phone per record, several people on one shared phone.
- Hindi, Gujarati, Marathi and English. Works offline (service worker and IndexedDB), syncs when back online.

## How it is built

- **Cloudflare Workers** (free plan): static pages in `public/`, the API in `src/worker.js`. Plain HTML, CSS and JavaScript with no build step and no runtime dependencies.
- **Durable Objects** (SQLite-backed):
  - `Store` (`src/store.js`) keeps all data in its built-in SQLite database. Schema changes are numbered steps that only add things.
  - `Hasher` (`src/hasher.js`) hashes PINs with scrypt.
  - `Limiter` (`src/limiter.js`) is the flood guard.
- `public/js/core.js` holds the money, date, status and card rules. The phone and the server both use it.
- All visible words live in `public/js/strings/`. `node scripts/check-strings.mjs` checks every key has all 4 languages.
- No secrets in the code or the config. The app makes its own signing key and salt on first run.

## Run it yourself, free

You need a free Cloudflare account.

1. Run it on your computer: `npx wrangler@4.20.0 dev` (set `APP_ORIGIN` in `.dev.vars` to the local address).
2. In `wrangler.jsonc`, set `APP_ORIGIN` to your Worker's address.
3. Deploy: `npx wrangler@4.20.0 deploy`
