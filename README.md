# FinanceTrack

A self-hosted personal finance tracker — built with Next.js, PostgreSQL, and Docker.

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-blue?logo=postgresql)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-v4-38bdf8?logo=tailwindcss)
![Docker](https://img.shields.io/badge/Docker-ready-2496ed?logo=docker)

---

## What it does

FinanceTrack helps people make a budget, understand where their money goes, and save more. The main data source is a bank connection; everything can also be typed in by hand.

- **Bank connection** — connect real accounts through TrueLayer (Open Banking). Balances and transactions are imported and kept fresh automatically while the app is open; imported transactions are categorised by remembered merchant rules, keyword rules and the bank's own classification
- **Dashboard** — "safe to spend" per day (what is left in your budgets after bills still to come), onboarding checklist, income vs. expenses chart, savings rate, spending by category with month-over-month change, recent transactions, account balances
- **Budgets** — monthly limits per category with projected month-end spending, warnings at 80% and 100% (toasts and a sidebar badge), edit limits, copy last month's budgets into the current month
- **Recurring** — rent, bills and subscriptions detected from your transaction history, with the next due date; bills still to come are set aside in "safe to spend"
- **Savings goals** — pick an account and a target (optionally a deadline); progress is how much the account has grown since the goal was created, with the monthly amount needed and whether you are on track
- **Transactions** — add, edit and delete; search, filters and date presets; inline category changes (which teach the merchant rules); CSV export; per-account currencies
- **Accounts** — manual or bank-connected; retire accounts without losing history; net worth; one **main currency** per user (chosen at sign-up) in which budgets are set, with spending in other currencies converted at today's rate
- **Categories** — income and expense categories with colours
- **AI assistant** — optional chat that answers questions about your data and suggests where you could spend less. It sends data to an outside service: read [Privacy](#privacy-and-your-users-data) first
- **Dark mode and mobile layout**

---

## Tech stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router) |
| Language | TypeScript |
| Database | PostgreSQL |
| ORM | Drizzle ORM |
| UI | Tailwind CSS v4 + shadcn/ui |
| Charts | Recharts |
| Auth | NextAuth v5 (credentials + JWT) |
| Validation | Zod |
| Open Banking | TrueLayer |
| AI assistant | Vercel AI SDK + Anthropic API (optional) |
| Toasts | Sonner |
| Theme | next-themes |
| Testing | Vitest + Testing Library |
| Deployment | Docker + Docker Compose |

---

## Security

- Password hashing with bcrypt (cost factor 12); minimum 12 characters, must include a letter and a number
- JWT session strategy — no session table required
- All API routes require authentication
- Every query is scoped to the authenticated user — no data leakage between accounts
- Ownership verification on all related resources (accounts, categories) during mutations
- Input validation with Zod on every endpoint
- Rate limiting on all API routes, keyed by `userId:IP` on mutation endpoints
- CSRF origin validation on all mutating requests (POST, PATCH, DELETE)
- CSP header: `unsafe-eval` is excluded in production (only present during development for Next.js HMR)
- HTTP security headers (X-Frame-Options, HSTS, Referrer-Policy, Permissions-Policy, etc.)
- PostgreSQL connection pool with SSL in production; SSL disabled automatically for internal Docker networking
- Bank tokens are encrypted at rest (AES-256-GCM, key in `BANK_TOKEN_KEY`, kept out of the database) and deleted after 30 days or 14 days without a successful sync, so a leaked database copy is worth little. Your users' bank passwords never reach this app: they are entered at the bank
- Money amounts are validated to at most two decimals, and a category must fit its transaction type

---

## Privacy and your users' data

FinanceTrack holds people's financial lives, so be deliberate about it. This section says what the app stores and where data goes, so you can tell your users the truth. It is not legal advice.

### Who is responsible

If you run FinanceTrack for other people, **you** decide why and how their data is processed, which makes you responsible for it under data-protection law (in the EU and UK, the GDPR). Running it only for yourself or your household is simpler. Before inviting other people, have a lawyer or data-protection adviser read this section and write the policy you will show your users.

### What the app stores (in your database)

| Data | Details |
|---|---|
| Account | name, email address, password (bcrypt hash only), main currency |
| Finances | accounts (name, type, balance, currency), transactions (description, amount, date, category, notes), categories, budgets, savings goals, merchant rules learned from the user's corrections |
| Bank connection | access and refresh tokens (encrypted), the bank's account id, last sync time, and the imported transactions (the last 90 days at connection, then new ones) |
| Password reset | one-time reset tokens, valid for one hour |
| In the browser | a session cookie (needed to stay signed in) and the theme choice. No analytics, advertising or tracking cookies |

Server logs mostly hold errors, but a failed database query can include the values it was run with, so treat the logs as sensitive and do not keep them forever. Your reverse proxy's access log will contain IP addresses; decide how long you keep it.

### Which outside services receive data

| Service | When | What it receives |
|---|---|---|
| **TrueLayer** | only when a user connects a bank | The user signs in at their bank through TrueLayer's screens; this app never sees the bank password. TrueLayer shows its own [terms](https://truelayer.com/enduser_tos) and [privacy policy](https://truelayer.com/privacy). Check with TrueLayer what they require from you as their customer, and whether you need a data-processing agreement |
| **Anthropic** | only when the user asks the AI assistant something and `ANTHROPIC_API_KEY` is set | the user's message and the data looked up to answer it (see below) |
| **Your SMTP provider** | password reset emails | the user's email address and the reset link |
| **Frankfurter** (exchange rates) | only when a user has accounts in a currency other than their main one | a currency code. No personal data, but your server's IP address |

Fonts are bundled when the app is built, and the page's content security policy only allows connections to the app itself, so users' browsers do not contact Google or any other third party.

### The AI assistant

The assistant (the round button at the bottom right) only works when `ANTHROPIC_API_KEY` is set. It uses Anthropic's API, so **what a user asks it leaves your server**:

- **Sent:** the user's messages, and the data the assistant looks up to answer them: transaction descriptions (merchant names), amounts and dates, categories, account names and balances, budgets, savings goals, recurring payments, and totals and averages worked out from them. The date is added to every request.
- **Never sent:** passwords, email addresses, bank tokens, or anything else stored on the account. The assistant's tools only return the fields above.
- **Only when asked:** data is looked up when a question needs it, not in the background. Without `ANTHROPIC_API_KEY`, nothing is sent.
- **Not stored by the app:** the conversation lives in the browser tab and is gone on reload.
- **Anthropic's side:** according to [Anthropic's API data retention page](https://platform.claude.com/docs/en/build-with-claude/api-and-data-retention) and privacy centre, API inputs and outputs are deleted from their systems within 30 days by default, and API data is not used to train models unless you opt in. Terms change and can differ by agreement, so read the current terms yourself before relying on this. Because Anthropic is a US company, also check how it covers transfers of European users' data.

Users see a short version of this under the chat box. Provider errors (a bad key, an outage) are written to the server log; the chat only shows "The assistant is unavailable right now". To switch the assistant off, leave `ANTHROPIC_API_KEY` empty.

### Not built yet

These are things a service for other people usually needs, and the app does not have them yet:

- **Deleting an account or downloading all data.** Users can export their transactions as CSV, but cannot delete their account or export everything (budgets, goals, accounts) themselves. Until that exists you have to handle such requests by hand. `DELETE FROM users WHERE email = '...'` removes the user and everything linked to them in one step (accounts, transactions, budgets, categories, goals, merchant rules, reset tokens). Also remove them from backups on your own schedule, and revoke their bank access at TrueLayer.
- **Per-user consent for the AI assistant.** When a key is set, it is available to every signed-in user.
- **Revoking bank access at TrueLayer when a user deletes a connected account.** The app deletes its own copy of the credentials; the consent at the bank lapses on its own (TrueLayer's documentation gives about 90 days).
- **Privacy policy and terms pages** inside the app. Write them for your installation and link them from the sign-up page.

### Before you invite other people

1. Write a privacy policy that names you as the responsible party and covers the tables above, how long you keep data, how people can ask for access or deletion, and how to complain to the data-protection authority.
2. Decide whether to enable the AI assistant at all, and tell users clearly if you do.
3. Use a real SMTP provider (see below) and keep the bundled Mailpit inbox off the internet.
4. Run over HTTPS, back up the database, and keep `BANK_TOKEN_KEY` somewhere separate from the backups.
5. Have a plan for a data breach: who you tell, and how fast (72 hours to the authority under the GDPR).

---

## Open Banking (TrueLayer)

FinanceTrack uses [TrueLayer](https://truelayer.com) to connect real bank accounts and keep balances and transactions up to date.

### Setup

1. Create an application at [console.truelayer.com](https://console.truelayer.com)
2. Add your redirect URI: `https://<your-domain>/api/truelayer/callback` (and `http://localhost:3000/api/truelayer/callback` for local dev)
3. Generate the key that encrypts stored bank tokens (**required**, or connecting a bank is refused): `openssl rand -base64 32`
4. Add the credentials to `.env.local` (or `.env.docker`):

```env
TRUELAYER_CLIENT_ID=your-client-id
TRUELAYER_CLIENT_SECRET=your-client-secret
TRUELAYER_SANDBOX=false   # anything other than "false" uses TrueLayer's sandbox with mock banks
BANK_TOKEN_KEY=<output of the openssl command>
```

Keep `BANK_TOKEN_KEY` safe and out of backups of the database. If it is lost, nothing is lost but the stored tokens: users reconnect their banks.

### How it works

- Users click **Connect Bank** on the Accounts page and are sent to TrueLayer's sign-in. The account comes back with its balance and the last 90 days of transactions
- While the app is open it syncs accounts not synced in the last 30 minutes, when the page loads and every 15 minutes. **Connected accounts only update while someone has the app open**; there is no background job
- Imported transactions are categorised automatically; correcting one teaches the app that merchant
- A bank connection is kept for at most 30 days, or 14 days without a successful sync; after that, or when the bank's consent ends, a "reconnect your bank" banner appears
- Sandbox mode (the default) shows mock banks, which is useful for development without real credentials

---

## Getting started

### Option A — Docker (recommended)

The fastest way to run FinanceTrack. No need to install Node.js or PostgreSQL separately.

**Prerequisites:** [Docker Desktop](https://www.docker.com/products/docker-desktop/)

```bash
git clone <your-repo-url>
cd nextjs-finance-app

# Copy the env template and fill in your values
cp .env.docker.example .env.docker
```

Edit `.env.docker`. At minimum set `POSTGRES_PASSWORD` and `AUTH_SECRET`, plus `BANK_TOKEN_KEY` if you will connect banks:

```bash
openssl rand -base64 24   # POSTGRES_PASSWORD
openssl rand -base64 32   # AUTH_SECRET and BANK_TOKEN_KEY (one each)
```

Then start everything:

```bash
docker compose --env-file .env.docker up -d
```

This builds the app, starts PostgreSQL, runs the database migrations and starts the server. Open [http://localhost:3000](http://localhost:3000).

Password-reset emails go to a bundled Mailpit inbox at [http://localhost:8025](http://localhost:8025), reachable **from this machine only**. That is fine for trying the app. For real users configure an SMTP provider (see [Deploying to production](#deploying-to-production)).

To stop:
```bash
docker compose --env-file .env.docker down
```

> Data is persisted in a Docker volume (`postgres_data`). Use `down -v` to wipe it completely.

---

### Option B — Local development

**Prerequisites:** Node.js 20.9 or newer (the Docker image uses 24), PostgreSQL 14+

#### 1. Clone and install

```bash
git clone <your-repo-url>
cd nextjs-finance-app
npm install
```

#### 2. Configure environment

Create `.env.local` in the project root:

```env
POSTGRES_URL=postgresql://<user>:<password>@localhost:5432/finance_tracker
AUTH_SECRET=<random-32-byte-base64-string>
AUTH_URL=http://localhost:3000

# Needed to connect a bank: encrypts the stored bank tokens
BANK_TOKEN_KEY=<random-32-byte-base64-string>

# TrueLayer Open Banking (optional)
TRUELAYER_CLIENT_ID=your-client-id
TRUELAYER_CLIENT_SECRET=your-client-secret
TRUELAYER_SANDBOX=true

# Password-reset email (optional locally). Defaults to localhost:1025, where
# nothing listens unless you run a local mail catcher such as Mailpit.
# SMTP_HOST=localhost
# SMTP_PORT=1025
# SMTP_USER=
# SMTP_PASS=
# SMTP_FROM="FinanceTrack <noreply@financetrack.local>"

# AI assistant (optional; see "Privacy and your users' data")
ANTHROPIC_API_KEY=your-anthropic-api-key
```

Generate each secret with:

```bash
openssl rand -base64 32
```

> If your database password contains special characters (`/`, `+`, `=`), percent-encode them in the URL (e.g. `/` → `%2F`).

#### 3. Create the database

```bash
psql -c "CREATE DATABASE finance_tracker;"
```

The tables are created by migrations that run automatically every time the app starts, so there is nothing else to set up. **Do not run `npm run db:push`:** it creates the tables without recording the migrations, and the app then refuses to start.

#### 4. Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). After the first start (which creates the tables) you can add a demo user with sample data:

```bash
npm run db:seed
```

Demo credentials after seeding:
- **Email:** `demo@example.com`
- **Password:** `demo1234`

> The demo account is created directly by the seed script and bypasses the registration password policy. Do not seed a database that real people use.

---

## Database commands

| Command | Description |
|---|---|
| `npm run db:generate` | After changing `src/lib/schema.ts`, generate the migration SQL file (commit it; it is applied on the next start) |
| `npm run db:seed` | Seed demo user, categories, transactions, and budgets |
| `npm run db:studio` | Open Drizzle Studio (visual DB browser) |

---

## Running tests

```bash
npm test             # unit and component tests (Vitest)
npx tsc --noEmit     # type check
npm run audit:prod   # known vulnerabilities in production dependencies
```

---

## Project structure

```
src/
├── app/
│   ├── api/              # REST API routes (every route checks the signed-in user)
│   │   ├── auth/         # NextAuth handler, forgot / reset password
│   │   ├── register/     # Sign-up (name, email, password, main currency)
│   │   ├── transactions/ # CRUD + balance updates + server-side search
│   │   ├── accounts/     # Account management
│   │   ├── categories/   # Category CRUD
│   │   ├── budgets/      # Budgets, copy, alerts, safe-to-spend
│   │   ├── goals/        # Savings goals
│   │   ├── recurring/    # Recurring payments found in the history
│   │   ├── truelayer/    # Bank connect, callback, sync
│   │   ├── user/         # Main currency
│   │   ├── dashboard/    # Aggregated dashboard data
│   │   └── chat/         # AI assistant (streams from Anthropic)
│   ├── auth/             # Sign-in, register, password reset pages
│   └── dashboard/ transactions/ budgets/ recurring/ goals/ accounts/ categories/
├── components/           # UI components (the page logic lives in *-content.tsx files)
├── lib/
│   ├── schema.ts         # Drizzle schema
│   ├── db.ts             # Database connection pool
│   ├── api.ts            # Auth, rate-limit and CSRF helpers
│   ├── validate.ts       # Zod validation schemas
│   ├── truelayer.ts      # TrueLayer API client
│   ├── bank-sync.ts, bank-import.ts, bank-policy.ts, secret-box.ts   # Bank sync, import, credential limits, token encryption
│   ├── categorize.ts     # Rules that categorise imported transactions
│   ├── budget-*.ts, safe-to-spend.ts, recurring*.ts, goals*.ts       # Budget maths and the features built on it
│   ├── spending-insights*.ts, chat-prompt.ts    # Figures and rules for the AI assistant
│   ├── fx.ts, currencies.ts, user-currency.ts   # Main currency and exchange rates
│   ├── email.ts          # Password-reset email (SMTP)
│   └── rate-limit.ts     # In-memory rate limiter
├── auth.ts               # Full NextAuth config (Node.js runtime)
├── auth.config.ts        # Edge-safe auth config (used in proxy)
├── instrumentation.ts    # Runs migrations and bank-credential housekeeping at startup
└── proxy.ts              # Route protection (Next.js 16 middleware)
drizzle/                  # Database migrations, applied automatically at startup
```

---

## Deploying to production

### With Docker (recommended)

1. Copy `.env.docker.example` to `.env.docker` and set production values:
   - `POSTGRES_PASSWORD` — strong random password
   - `AUTH_SECRET` — strong random secret (`openssl rand -base64 32`)
   - `AUTH_URL` — your public domain (e.g. `https://finance.yourdomain.com`); password-reset links are built from it
   - `BANK_TOKEN_KEY` — required to connect banks (`openssl rand -base64 32`)
   - `TRUELAYER_CLIENT_ID` / `TRUELAYER_CLIENT_SECRET` / `TRUELAYER_SANDBOX=false` — if using Open Banking
   - `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` — **a real SMTP provider.** Without it, reset emails go to the bundled Mailpit container and users never receive them. Use port 587 (STARTTLS)
   - `ANTHROPIC_API_KEY` — only if you want the AI assistant on (see [Privacy](#privacy-and-your-users-data)); leave empty to switch it off

2. Remove the `mailpit` service from `docker-compose.yml` once SMTP is configured. Its inbox shows every reset link in clear; the compose file only exposes it on this machine, but there is no reason to run it.

3. Run on your server:
   ```bash
   docker compose --env-file .env.docker up -d
   ```

4. Put a reverse proxy (nginx, Caddy, Traefik) in front of port 3000 to handle HTTPS. Do not expose the app over plain HTTP.

### Without Docker

1. Set `POSTGRES_URL` with SSL enabled
2. Set `AUTH_SECRET` and `AUTH_URL` (your public domain), and `BANK_TOKEN_KEY`
3. Set the TrueLayer, SMTP and (optionally) Anthropic variables as above
4. Build and start: `npm run build && npm start` (`npm start` listens on port 3002)

> Database migrations run automatically on startup via `src/instrumentation.ts`; never use `db:push`.

### Things to know

- **Run a single instance.** The rate limiter, the bank-sync lock and the sync back-off all live in memory, so a second instance would not share them. For several instances, move the rate limiter to something like [Upstash Redis](https://upstash.com) first.
- **Back up the database, but not `BANK_TOKEN_KEY` with it.** Anyone with both can read the stored bank tokens.
- **Update dependencies regularly** and run `npm run audit:prod`; this app handles financial data.

---

## License

MIT
