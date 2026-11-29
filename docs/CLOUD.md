# Taraash Cloud: accounts, credits and the AI gateway

Taraash Cloud lets people use the Director without an API key. They create an account in **Settings → Taraash AI**, get free credits, and pay only for the AI they use. The app treats Cloud as one more OpenAI-compatible provider. Cloud forwards each request to OpenRouter with **your** key and charges the account what that request really cost.

```
Taraash app ── Bearer crk_… ──▶ Taraash Cloud ── your OpenRouter key ──▶ OpenRouter ──▶ DeepSeek, Qwen, Gemini, Claude…
  (Settings → Taraash AI)        accounts, credit ledger,                 reports each request's cost
                                 model catalog, admin
```

Cloud is a separate server in `src/cloud/`. It runs on Node 22.5+ (built-in SQLite), with one database file and no other services. Everything else in Taraash stays local and free: editing, rendering, local transcription and voices.

## Run it

```bash
cp .env.cloud.example .env.cloud     # set OPENROUTER_API_KEY and ADMIN_TOKEN
npm run cloud                        # http://localhost:8787
```

The app uses Taraash's own Cloud, `https://cloud.cutroom.aashirnoman.dev`, by default (`DEFAULT_CLOUD_URL` in `src/server/config.ts`). To use your own, set it under **Settings → Taraash AI → Advanced** (clear the field to go back) or set `TARAASH_CLOUD_URL`. To work on Cloud locally, run `TARAASH_CLOUD_URL=http://localhost:8787 npm start`.

### Deploy

**Quick way:** on a fresh Ubuntu 24.04 server, run as root:

```bash
curl -fsSL https://raw.githubusercontent.com/Aashir01/YouTube-Video-Editor/main/scripts/setup-cloud-server.sh | bash
```

The script ([scripts/setup-cloud-server.sh](../scripts/setup-cloud-server.sh)) does everything in the steps below:

- installs Node 22, Caddy and SQLite;
- opens only SSH, HTTP and HTTPS;
- installs Cloud as a systemd service with a generated `ADMIN_TOKEN`;
- serves it over HTTPS, at `DOMAIN` or else at `<ip>.sslip.io`;
- backs up the database daily.

Then add `OPENROUTER_API_KEY` to `/home/cutroom/app/.env.cloud` and run `systemctl restart cutroom-cloud`. Run the script again to update.

**By hand:**

A small VPS is plenty to start with: Cloud only relays requests and writes small rows.

1. Install Node 22.5 or newer and copy the repository (or the Docker image, which includes `src/cloud`).
2. Put `.env.cloud` next to it with `CLOUD_DB=/var/lib/cutroom/cloud.db` and `TRUST_PROXY=1`.
3. Run `npm run cloud` under systemd (or `docker run … taraash npm run cloud`), behind Caddy or nginx for HTTPS:

   ```
   cloud.example.com {
     reverse_proxy 127.0.0.1:8787
   }
   ```

4. Back up the database. The setup scripts install a nightly backup (`/usr/local/sbin/cutroom-backup`, 7 days kept in `/var/backups/cutroom`), which is safe while Cloud is running. Also turn on your provider's server backups; see [WEB.md](WEB.md#backups).

## Plans and credits

**One credit = $0.001 of upstream cost** (`CREDIT_USD`). Each request is charged `ceil(cost × CLOUD_MARKUP / CREDIT_USD)`. The cost comes from OpenRouter's `usage.cost` for that request. If an upstream reports no cost, Cloud uses tokens × catalog price. The 1.15 markup covers OpenRouter's fee on credit purchases, payment fees and the free credits.

| | Price | Credits | Models |
|---|---|---|---|
| **Free** | $0 | 100 once the email is confirmed, plus 50 each month | standard |
| **Creator** | $3/month ($9 a quarter, $29 a year) | 2,000 each month, no rollover | standard + Pro |
| **Credit packs** | $5 / $10 / $20 | 4,000 / 8,500 / 18,000, never expire | unlock Pro |

**Spending order:**

1. this month's allowance;
2. gifts (signup, referrals);
3. bought credits.

**Free and Pro models:** free accounts use the standard models. Pro models (Claude, GPT-5, Gemini Pro) need Creator or a bought pack.

**Before a request:** Cloud checks that the account can afford the prompt plus a normal-length reply. It also allows at most 4 requests running at once per account.

**When credits run out:** the Director stops with "You're out of Taraash AI credits…", and the top-bar meter turns red. The message offers the free way to keep going: the person's own Gemini key (below).

All of these numbers are settings in `.env.cloud`.

### Keeping free AI affordable

Free accounts are paid for by you, so three things keep that cost small and bounded.

1. **A daily budget for the whole free plan** (`FREE_DAILY_BUDGET_USD`, default `1`). It is what free accounts may cost upstream in one UTC day, all of them together; `0` turns free AI off, `unlimited` removes the cap.
   - When it's used up, free accounts get "Today's free AI is used up…", with when it comes back and how to keep going for free. Their credits stay.
   - **Paying accounts never wait:** anyone on Creator, or with bought credits, isn't counted and isn't stopped.
   - So $1 a day is at most about $30 a month, however many people sign up. `GET /v1/admin/stats` shows today's spend (`freeToday`).
2. **Credits only for confirmed emails** (`VERIFY_EMAIL`, default `auto`: on as soon as email can be sent). A new account gets a 6-digit code by email, and the free credits arrive when it's entered, in the app (Settings → Taraash AI) or on the website, or with the link in the email. Each code allows 5 tries and lasts a day, and at most 5 codes are sent an hour. Accounts from before keep their credits.
3. **A smaller gift:** `SIGNUP_CREDITS` defaults to 100 (about $0.09 of AI).

**Free forever, at no cost to you: the person's own Gemini key.** Google gives anyone a free Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey). Settings → Taraash AI walks people through it in three steps (open AI Studio, create a key, paste it).
- **What happens:** the app checks the key with a real request, then runs the Director on the newest stable Gemini Flash and small jobs on Flash-Lite. None of it goes through Cloud, so it costs neither them nor you.
- **Switching back:** one click returns to Taraash AI credits.
- **Google's limits:** the free tier has limits per minute and per day, and Google may use free-tier requests to improve its products. The card says so.

### Invites and the badge (the growth loop)

- **Invites:** every account has an invite code, shown in Settings → Taraash AI with **Copy invite** and **WhatsApp** buttons.
  - **The friend** gets 100 extra credits for joining with it.
  - **The inviter** gets 300 credits once the friend has really used Taraash AI (100 credits of requests), so made-up accounts earn nothing. This reward is capped at 10 a month.
  - **On the friend's first purchase,** the inviter gets 1,000 more.
  - **Where it goes:** rewards land in the gift bucket. The amounts are set by the `REFERRAL_*` variables.
- **The badge:** renders made while signed in on the **Free** plan end with a small "Made with Taraash" badge for the last 3.5 seconds. YouTube uploads from the app add a line to the description: "Edited with Taraash" and a link.
  - **Creator** removes both; the Export dialog says so.
  - **Not signed in:** people using their own keys, or no AI at all, never get the badge.
  - **Link:** the address is `PRODUCT.site` in `src/shared/product.ts`.

### Will $3 cover a creator's month?

The target is about 10 videos, 10 Shorts and 3 long videos a month on Creator (2,000 credits).

**How Taraash Auto routes requests:**

- Text steps go to DeepSeek V3.2. It is $0.28 in / $0.42 out per million tokens, and repeated prompts hit its cache at about a tenth of that price.
- Only steps with frames go to Gemini 2.5 Flash.
- Small jobs (titles, translations, Find Shorts) use Taraash Fast (Gemini Flash-Lite).

**Estimates:**

| Job | Typical tokens | Credits |
|---|---|---|
| A 10-minute video, edited with the Director | ~400K in (mostly cached) / 15K out | ~60 |
| A Short (Find Shorts + touch-up) | ~150K in / 6K out | ~30 |
| A 40-minute podcast | ~900K in / 30K out | ~140 |

That comes to about 1,300 credits for the month, leaving room for retries and translations.

These are estimates. The ledger records tokens and upstream cost for every request, so check real usage with `GET /v1/admin/stats` after launch. Then tune `CREATOR_MONTHLY_CREDITS`, the markup or the catalog.

### Margins

| Product | Revenue after payment fees (~5% + $0.50) | Upstream cost if every credit is used | Margin |
|---|---|---|---|
| Creator, paid quarterly | ~$2.68 a month | 2,000 credits = $1.74 (+ OpenRouter fee) | ~$0.85 a month |
| $5 pack | $4.25 | 4,000 credits = $3.48 (+ fee) | ~$0.58 |

Monthly billing at $3 loses about $0.65 to the fixed fee, so offer quarterly or yearly first. Most accounts don't use every credit.

## Models

The catalog is in `src/cloud/catalog.ts`. To replace it without code, point `CLOUD_MODELS` at a JSON file with entries like this:

```json
[{ "id": "auto", "name": "Taraash Auto", "route": ["deepseek/deepseek-v3.2"], "visionRoute": ["google/gemini-2.5-flash"], "tier": "standard", "vision": true, "note": "…", "price": { "input": 0.3, "output": 2.5 } }]
```

**How the fields work:**

- **`id`:** what the app sends.
- **`route`:** the OpenRouter models to try, in order. OpenRouter falls back down the list.
- **`visionRoute`:** used instead of `route` when a request carries images.
- **`price`:** only for estimates, and for upstreams that report no cost.
- **`markup`:** optional, per model, on top of the global markup.

The app signs in with `auto` (Director) and `auto-fast` (small jobs). Changing those two entries moves every user to a new model at once.

Models get retired on OpenRouter (Kimi K2 was), and prices change. Run `node scripts/check-cloud-models.mjs` now and then, on the server or any computer with internet: it lists every catalog model as ok or MISSING with its current price, for free.

## Admin

Everything takes `Authorization: Bearer $ADMIN_TOKEN`:

```bash
C=https://cloud.example.com; A="Authorization: Bearer $ADMIN_TOKEN"; J="Content-Type: application/json"
# a manual payment (JazzCash, Easypaisa, bank transfer): ref makes it count once
curl -X POST $C/v1/admin/purchase -H "$A" -H "$J" -d '{"email":"user@example.com","product":"creator_quarter","ref":"jazzcash-123456"}'
# products: creator_month, creator_quarter, creator_year, pack_5, pack_10, pack_20
curl -X POST $C/v1/admin/grant -H "$A" -H "$J" -d '{"email":"user@example.com","credits":500,"note":"Sorry for the outage"}'
curl -X POST $C/v1/admin/plan  -H "$A" -H "$J" -d '{"email":"user@example.com","plan":"creator","months":1}'
curl "$C/v1/admin/users?q=example.com" -H "$A"
curl  $C/v1/admin/stats -H "$A"          # users, paid users, requests, credits spent, upstream cost (30 days)
```

## Payments

There is no registered business yet, so payments start manual:

1. Set `CONTACT_URL` (a WhatsApp link works well). Each plan in the app shows **Ask for this** and links there.
2. The person pays you through JazzCash, Easypaisa or a bank transfer.
3. You apply the payment with `/v1/admin/purchase`, using the transaction id as `ref`.

**Once the business is registered:**

- **Merchant of record:** use one that pays out to Pakistan. Paddle and Polar did when this was written; confirm before signing up. Stripe alone doesn't onboard Pakistani businesses.
- **Checkout links:** set one per product, `CHECKOUT_URL_<PRODUCT>`. The app adds the buyer's `?email=`.
- **Webhook:** add a webhook route that verifies the provider's signature and calls `ledger.purchase(userId, product, transactionId)`, which applies each transaction only once.
- **Regional prices** (for example $3 in South Asia, more elsewhere) are set in the payment provider.

## Email confirmation and password reset

"Forgot your password?" (on the website, and in the app's sign-in) emails a one-time link that works for an hour.

**How it behaves:**

- **Privacy:** the answer is the same whether or not the email has an account.
- **Limits:** at most 3 requests an hour per account, and 10 per network.
- **After a reset:** every device is signed out, and the person is signed in with the new password.

**Setting it up:**

1. Create a free account at [resend.com](https://resend.com) and add your domain (for example `aashirnoman.dev`). Resend shows a few DNS records; add them where your domain's DNS is managed, and wait for it to say *Verified*.
2. Create an API key in Resend.
3. In `.env.cloud`:

   ```
   PUBLIC_WEB_URL=https://cutroom.aashirnoman.dev
   RESEND_API_KEY=re_...
   MAIL_FROM=Taraash <no-reply@aashirnoman.dev>
   ```

4. Run `systemctl restart cutroom-cloud`.

The same email setup sends the 6-digit confirmation codes (see *Keeping free AI affordable*).

**Without a key:** confirmation codes and reset emails are printed to the Cloud's log (`journalctl -u cutroom-cloud`). You can still hand a link over by hand in an emergency.

## When OpenRouter refuses

Sometimes the problem is on Taraash's side: the OpenRouter account is out of credit (402), or the key is wrong (401). Then people get a plain message, "Taraash AI is temporarily unavailable… your credits are safe", never OpenRouter's own advice to top up *its* account. Nothing is charged.

The Cloud log gets an `ALERT` line. With `ALERT_EMAIL` set, and Resend set up, you also get an email, at most once an hour for each kind of problem.

Watch the OpenRouter balance, and turn on its low-balance email and auto top-up in OpenRouter's settings.

## Security

- **Passwords:** hashed with scrypt.
- **App tokens** (`crk_…`): only their SHA-256 hash is stored. The app keeps the token in its settings (file mode 600) and never sends it to the browser.
- **Limits:**
  - signups: `SIGNUPS_PER_IP_PER_DAY` per network;
  - sign-ins: 20 failed attempts per network per 15 minutes;
  - requests: 32 MB per request body and 4 AI requests at once per account.
- **Admin:** endpoints are disabled unless `ADMIN_TOKEN` is set, and the token is compared in constant time.
- **Before a public launch:**
  - add email verification or Google sign-in, so signup credits can't be farmed with throwaway emails;
  - add a captcha (for example Cloudflare Turnstile) on signup;
  - set a monthly spend limit on the OpenRouter key.

## API

| | |
|---|---|
| `GET /v1/health` | status |
| `GET /v1/models` | catalog (OpenAI list format plus `tier`, `vision`, `note`, `price`) |
| `GET /v1/plans` | plans, products, checkout links, contact |
| `POST /v1/account/signup` | `{ email, password, name?, device?, referral? }` → `{ token, account }` |
| `POST /v1/account/login` | `{ email, password, device? }` → `{ token, account }` |
| `POST /v1/account/logout` | revoke this token |
| `POST /v1/account/verify` | `{ email, code }` → account; confirms the email and gives the free credits |
| `POST /v1/account/verify/resend` | (token) email a new 6-digit code |
| `POST /v1/account/forgot`, `/reset` | password reset by email |
| `GET /v1/account` | plan, credits by bucket, next reset |
| `GET /v1/account/usage` | ledger rows (model, tokens, cost) and this period's totals |
| `POST /v1/chat/completions` | OpenAI-compatible, streaming or not, billed in credits. `402 out_of_credits` or `verify_email`, `403 pro_model`, `429 free_budget` |
