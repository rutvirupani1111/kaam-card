# Kaam Card

A free web app for daily-wage workers and the people who pay them. A worker keeps a record of work done and money paid. The person who paid confirms it with one tap from a link, with no account. The worker can show the record to the next employer as a link or a printed card with a QR code.

- Live: https://kaam-card.rutvi-rupani-2024.workers.dev
- Try it without signing up: https://kaam-card.rutvi-rupani-2024.workers.dev/app#/demo
- Code: https://github.com/rutvirupani1111/kaam-card

## Who it is for

- **Workers** paid by the day, hour, month or job: masons, helpers, painters, cooks, house help, drivers, farm and loading work. Most have a basic Android phone, a shared phone or no steady internet.
- **Households** that pay a cook, a maid or a driver each month.
- **Contractors** who run a crew and mark attendance every day.

## What it does

- **Workers**: add work (days, hours, a month with leave days, or a fixed job) and payments in a few taps, with no internet. Money due per payer, month totals, full change history with record codes.
- **Confirm links**: send a link on WhatsApp. The payer taps "Yes, this is right" or says what is wrong and gives the right days, rate or amount. Records changed after sending drop out of the link. Undo for 2 minutes. The payer keeps a copy.
- **Work card**: a read-only link and a printable page with a QR code. The worker picks what it shows. Phone numbers, notes and ids never leave.
- **Crew sheets** for contractors: attendance grid with overtime, day rates kept by the week they start, "Pay this week" for everyone at once, weekly sharing to workers who have the app, printable slips for those who do not, and hand-over codes.
- **Households**: their own home with their workers and the links waiting for an answer.
- **Identity without SMS**: a PIN on the phone, a 16-digit recovery code, more than one phone per record, several people on one shared phone.
- Hindi, Gujarati, Marathi and English. Works offline (service worker and IndexedDB), syncs when back online.

## How it is built

- **Cloudflare Workers** (free plan): static pages in `public/`, the API in `src/worker.js`. Plain HTML, CSS and JavaScript with no build step and no runtime dependencies.
- **Durable Objects** (SQLite-backed):
  - `Store` (`src/store.js`) keeps all data in its built-in SQLite database. Schema changes are numbered steps that only add things. They run on the first request after a deploy.
  - `Hasher` (`src/hasher.js`) hashes PINs with scrypt.
  - `Limiter` (`src/limiter.js`) is the flood guard.
- `public/js/core.js` holds the money, date, status and card rules. The phone and the server both use it.
- All visible words live in `public/js/strings/`. `node scripts/check-strings.mjs` checks every key has all 4 languages and that asset versions match and went up when files changed.
- No secrets in the code or the config. The app makes its own signing key and salt on first run.

## Run it on your computer

You need Node.js 18 or newer. No account is needed to run it locally.

1. Make a file called `.dev.vars` with one line: `APP_ORIGIN=http://127.0.0.1:8794`
2. Start it: `npx wrangler@4.20.0 dev --ip 127.0.0.1 --port 8794`
3. Open http://127.0.0.1:8794 and tap "See a sample", or sign up.

Local data lives in `.wrangler/`. Delete that folder to start fresh.

## Deploy it

You need a free Cloudflare account.

1. Sign in once: `npx wrangler@4.20.0 login`
2. In `wrangler.jsonc`, set `APP_ORIGIN` to your Worker's address.
3. Deploy: `npx wrangler@4.20.0 deploy`
4. Open the live address once so the database steps run.

When you change any file in `public/css`, `public/js` or `public/img`, raise the `?v=` number in every page in `public/` and in `public/sw.js`, so phones pick up the new files. `node scripts/check-strings.mjs` fails when a file changed since the last commit and the number did not go up, and then records the new files in `scripts/asset-versions.json`. Commit that file with the change. `wrangler deploy` runs the same check first and stops if it fails.
