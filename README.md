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
- **AI assistant** — optional chat that answers questions about your data (totals for a shop or category, what changed between months, what is still safe to spend, which bills are coming) and suggests where you could spend less. It can also suggest changes (filing a shop's uncategorized spending under a category, a budget, a savings goal), but it never makes them: each suggestion is a card, and nothing changes until you press Confirm. It can also work out what cancelling a subscription or spending less in a category would save, and "Ask the assistant" buttons appear on budgets that are over and goals that are behind. It is opt-in for each user and sends data to an outside service: read [Privacy](#privacy-and-your-users-data) first
- **Settings** — download everything the app holds about you as one file, delete your account (password required; bank connections are cancelled at TrueLayer on a best-effort basis), and turn the AI assistant on or off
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
- Password-reset and email-confirmation links are single-use and expire, only their hash is stored, and the password-reset routes are rate limited
- The app removes private values (database values, AI conversation content, email addresses, tokens) from errors before logging them

---

## Privacy and your users' data

FinanceTrack holds people's financial lives, so be deliberate about it. This section says what the app stores and where data goes, so you can tell your users the truth. It is not legal advice.

### Who is responsible

If you run FinanceTrack for other people, **you** decide why and how their data is processed, which makes you responsible for it under data-protection law (in the EU and UK, the GDPR). Running it only for yourself or your household is simpler. Before inviting other people, have a lawyer or data-protection adviser read this section and write the policy you will show your users.

### What the app stores (in your database)

| Data | Details |
|---|---|
| Account | name, email address (stored in lowercase), password (bcrypt hash only), main currency, when the address was confirmed, and when (if ever) the user agreed to use the AI assistant |
| Finances | accounts (name, type, balance, currency), transactions (description, amount, date, category, notes), categories, budgets, savings goals, merchant rules learned from the user's corrections |
| Bank connection | access and refresh tokens (encrypted), the bank's account id, last sync time, and the imported transactions (the last 90 days at connection, then new ones) |
| AI assistant usage | one row per admitted question, including failed or cancelled requests. It records the time and model, with token counts, steps, duration and lookup names when available. Question and answer text stays out of these records. Deleted after 90 days and with the account |
| Password reset and email confirmation | one-time reset links (valid for one hour) and confirmation links (valid for 24 hours). Only a hash of each link is stored; used and expired ones are removed (expired ones at startup and on the next reset request) |
| In the browser | a session cookie (needed to stay signed in) and the theme choice. No analytics, advertising or tracking cookies |

Server logs mostly hold errors, and the app cleans them before writing: they keep what is needed to find a fault (error type and code, the query without its values, where in the code it happened) and leave out database values, what was sent to the AI assistant, email addresses and tokens. That covers only what this app logs itself. Your database's own log can still record the values of a failed query, and your reverse proxy's access log will contain IP addresses and page addresses (which include search terms and the one-time token in emailed links). Keep all logs private and decide how long you keep them.

### Which outside services receive data

| Service | When | What it receives |
|---|---|---|
| **TrueLayer** | only when a user connects a bank | The user signs in at their bank through TrueLayer's screens; this app never sees the bank password. TrueLayer shows its own [terms](https://truelayer.com/enduser_tos) and [privacy policy](https://truelayer.com/privacy). Check with TrueLayer what they require from you as their customer, and whether you need a data-processing agreement |
| **Anthropic** | only when a user who has turned the assistant on asks it something, and `ANTHROPIC_API_KEY` is set | the user's message and the data looked up to answer it (see below) |
| **Your SMTP provider** | password reset and email confirmation emails | the user's email address and the one-time link |
| **Frankfurter** (exchange rates) | only when a user has accounts in a currency other than their main one | a currency code. No personal data, but your server's IP address |

Fonts are bundled when the app is built, and the page's content security policy only allows connections to the app itself, so users' browsers do not contact Google or any other third party.

### The AI assistant

The assistant (the round button at the bottom right) exists only when `ANTHROPIC_API_KEY` is set; without it the button is not shown at all. It uses Anthropic's API, so **what a user asks it leaves your server**, and it is **off for every user until they turn it on**: the first time they open it they are told what is sent and asked to agree, and they can turn it off again in Settings. The chat route refuses requests from anyone who has not agreed, so this cannot be skipped from the browser.

- **Sent:** the user's messages, and the data the assistant looks up to answer them: transaction descriptions (including merchant names and names of people involved in transfers), amounts and dates, categories, account names and balances, budgets, savings goals, recurring payments, and totals and averages worked out from them. The date is added to every request.
- **Private account fields.** Lookups exclude sign-in credentials, the account holder’s email field and bank tokens. What you type into chat goes to Anthropic, so leave private details out of your questions.
- **It cannot change anything by itself:** its tools only read. Its one way to suggest a change shows a card with exactly what would happen; the Confirm button then uses the same checked routes as the rest of the app, as you.
- **Guardrails on the server:** the conversation the browser sends is rebuilt before use (no "system" messages, files or unknown lookups; questions up to 2,000 characters; only the latest 30 messages are sent). Before any looked-up data leaves for Anthropic, fields such as passwords, email addresses, tokens and bank ids are removed even if a lookup selected them, and text written by banks or payment senders is stripped of hidden characters and fake line breaks and limited to 120 characters. The assistant is instructed to treat descriptions as data even when they contain instructions. The app masks recognizable account numbers, card numbers, email addresses and common phone-number formats in descriptions. Unrecognized formats and people's names can still reach the model. A lookup that fails tells the model only that it failed (never the database error), and a question can run at most 12 lookups. The assistant has no way to send anything anywhere else, its replies cannot show links or images, and it is told never to point users to websites, phone numbers or money transfers.
- **Limits:** each user can ask `AI_DAILY_QUESTION_LIMIT` questions per 24 hours (default 50; each admitted request counts, including failed or cancelled streams), at most 20 a minute, and each question has a budget of 1,500 output tokens shared across up to five model steps, including tool calls.
- **Only when asked:** data is looked up when a question needs it, not in the background.
- **Not stored by the app:** the conversation lives in the browser tab and is gone on reload. The app stores when the user agreed and the usage records described in the table above.
- **Anthropic's side:** according to [Anthropic's API data retention page](https://platform.claude.com/docs/en/build-with-claude/api-and-data-retention) and privacy centre, API inputs and outputs are deleted from their systems within 30 days by default, and API data is not used to train models unless you opt in. Terms change and can differ by agreement, so read the current terms yourself before relying on this. Because Anthropic is a US company, also check how it covers transfers of European users' data.

Provider errors (a bad key, an outage) are written to the server log; the chat only shows "The assistant is unavailable right now". To switch the assistant off for everyone, leave `ANTHROPIC_API_KEY` empty.

### What users can do themselves

In **Settings**, every user can download all their data (one JSON file: accounts, transactions, budgets, categories, goals, merchant rules and the size of their assistant questions; never the password hash or bank tokens), delete their account, and turn the AI assistant on or off. Deleting an account asks for the password again and removes everything linked to it in one step (accounts, transactions, budgets, categories, goals, merchant rules, tokens). Before that, the app asks TrueLayer to cancel each bank connection. That call follows TrueLayer's documentation but has only been tested against mocks, so check it in the sandbox before relying on it. If it fails, the user is told, and the connection lapses on its own.

Email addresses are treated without regard to capital letters (`Ana@Example.com` and `ana@example.com` are the same person), and a unique index stops two accounts for one address.

### Email confirmation

By default anyone can sign up with any address. To make people prove an address is theirs, set `REQUIRE_EMAIL_VERIFICATION=true`: new users get a one-time link by email (valid 24 hours) and cannot sign in until they click it; the sign-in page offers to send a new link, and a completed password reset also confirms the address. **Only turn this on once real email sending works** (see `SMTP_*` below), or nobody can finish signing up. People who already had an account when this was added count as confirmed.

### Not built yet

These are things a service for other people usually needs, and the app does not have them yet:

- **Privacy policy and terms pages** inside the app. Write them for your installation and link them from the sign-up page.
- **A retention rule.** Data is kept until the user deletes their account (nothing removes inactive accounts), and backups need their own rule.
- **A minimum-age check** at sign-up.

### Before you invite other people

1. Write a privacy policy that names you as the responsible party and covers the tables above, how long you keep data, how people can use Settings (or contact you) to get their data or have it deleted, and how to complain to the data-protection authority.
2. Decide whether to enable the AI assistant at all. If you do, each user is asked before they can use it, but your policy should say it exists.
3. Use a real SMTP provider (see below), switch on `REQUIRE_EMAIL_VERIFICATION=true`, and keep the bundled Mailpit inbox off the internet.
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
# Questions each user can ask the assistant per 24 hours (default 50)
# AI_DAILY_QUESTION_LIMIT=50

# Make new users confirm their email before signing in (needs working SMTP above)
# REQUIRE_EMAIL_VERIFICATION=true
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
| `npm run ai:usage [days]` | What the AI assistant has cost: questions, tokens, estimated dollars, the heaviest questions (default last 30 days, at most 90) |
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
│   │   ├── transactions/ # CRUD + balance updates + server-side search; categorize files a merchant's expenses
│   │   ├── accounts/     # Account management
│   │   ├── categories/   # Category CRUD
│   │   ├── budgets/      # Budgets, copy, alerts, safe-to-spend
│   │   ├── goals/        # Savings goals
│   │   ├── recurring/    # Recurring payments found in the history
│   │   ├── truelayer/    # Bank connect, callback, sync
│   │   ├── user/         # Main currency, AI assistant setting, data export, account deletion
│   │   ├── dashboard/    # Aggregated dashboard data
│   │   └── chat/         # AI assistant (streams from Anthropic)
│   ├── auth/             # Sign-in, register, password reset and email confirmation pages
│   └── dashboard/ transactions/ budgets/ recurring/ goals/ accounts/ categories/ settings/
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
│   ├── chat-tools.ts, chat-queries.ts, chat-prompt.ts   # What the AI assistant can look up, and its rules
│   ├── chat-proposals.ts, apply-proposal.ts   # Changes it can suggest (checked server-side) and applied only on Confirm
│   ├── spending-insights*.ts, spending-analysis.ts, upcoming-bills.ts   # The sums behind those answers
│   ├── fx.ts, currencies.ts, user-currency.ts   # Main currency and exchange rates
│   ├── email.ts, email-verification.ts   # Password-reset and confirmation emails (SMTP)
│   ├── token-hash.ts, token-cleanup.ts   # Emailed links: stored as hashes, expired ones removed
│   ├── safe-error.ts     # Strips private values from errors before they are logged
│   ├── user-export.ts, bank-revoke.ts, ai-consent.ts    # Data download, bank access cancellation, AI opt-in
│   ├── ai-usage.ts, ai-usage-report.ts    # Measuring what each assistant question costs (sizes only)
│   └── rate-limit.ts     # In-memory rate limiter
├── auth.ts               # Full NextAuth config (Node.js runtime)
├── auth.config.ts        # Edge-safe auth config (used in proxy)
├── instrumentation.ts    # At startup: migrations, bank-credential housekeeping, removal of expired links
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
   - `REQUIRE_EMAIL_VERIFICATION=true` — recommended for any installation other people can sign up to, once SMTP works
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
- **Update dependencies regularly.** GitHub runs `npm run audit:prod` on pushes and pull requests. High and critical production advisories fail the check.

---

## License

MIT
