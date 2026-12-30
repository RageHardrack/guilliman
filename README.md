# Guilliman (NestJS Backend API & Tique MCP Server)

<a href="https://github.com/Gentleman-Programming/gentle-ai">
  <img width="220" src="https://raw.githubusercontent.com/Gentleman-Programming/gentle-ai/main/docs/assets/brand/built-with-gentle-ai.png" alt="Built with Gentle-AI" />
</a>

**Guilliman** is the central backend API and **Model Context Protocol (MCP)** server of the Lascar ecosystem. It serves REST for content management (Notion), user authentication, personal finance (accounts, transactions, budgets, subscriptions, loans), SUNAT tax settlement, and the isolated **Leon** wargaming bounded context (users, army rosters, and the 11th edition catalog). It also serves AI agents over the Model Context Protocol — remotely via Streamable HTTP with revocable MCP tokens, locally via stdio — and publishes deployment and release notifications to Discord. Everything is structured under **Hexagonal (Ports & Adapters) architecture**.

---

## 🛠️ Tech Stack

- **Framework**: [NestJS 11](https://nestjs.com/)
- **HTTP Adapter**: [Fastify](https://www.fastify.io/) (high performance)
- **MCP Protocol**: [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) + [Zod](https://zod.dev/)
- **ORM / Database**: [Prisma 7](https://www.prisma.io/) + [PostgreSQL 17](https://www.postgresql.org/) (`@prisma/adapter-pg`)
- **Architecture**: Hexagonal / Clean (`domain`, `application`, `infrastructure`)
- **Package Manager**: [Bun](https://bun.sh/) 1.5.0
- **Type check / format / lint**: Bun 1.5 built-ins — `bun check` (TypeScript 7 semantics), `bun fmt` (reads `.prettierrc`) and `bun lint` (native linter)
- **Port Management**: [Portless](https://portless.org/) (`PORTLESS_PORT=1355 PORTLESS_HTTPS=0 portless run ...`)
- **Testing**: [Vitest](https://vitest.dev/)
- **API Documentation**: [OpenAPI / Swagger](https://swagger.io/) (`@nestjs/swagger` + `@fastify/swagger`)

---

## 🤖 Tique MCP Server

The Guilliman backend ships a native MCP server that exposes the Tique financial and tax tools to AI agents over two transports:

| Transport                    | How it is reached                                           | Tools                 | Acting user                                                         |
| ---------------------------- | ----------------------------------------------------------- | --------------------- | ------------------------------------------------------------------- |
| **Streamable HTTP** (remote) | `POST /api/v1/mcp` with `Authorization: Bearer <MCP token>` | The 11 read-only tools | The owner of the MCP token used in the request                      |
| **stdio** (local)            | `bun run mcp:start`                                         | All 13 tools          | `MCP_USER_ID`, else `MCP_USER_EMAIL`, else the first active `ADMIN` |

### Exposed Tools

1. `tique_get_fiscal_summary`: Consolidated settlement of 4th/5th category employment income, tax credit balance, and annual DJ filing.
2. `tique_get_monthly_tax_checklist`: Monthly checklist derived from real transactions (the month's RHE detected by the stored `taxDocumentType` = `RXH` on its 4th-category income, never by note, document number or amount; 8% advance on the PEN-converted monthly income, per-user tax credit balance, due date from the user's RUC last digit when available).
3. `tique_simulate_tax_scenario`: Simulated tax impact of changes in income and deductible expenses within the 3 UIT cap.
4. `tique_get_net_worth_and_liquidity`: Multi-currency consolidation (USD, PEN, VES) of assets, liabilities, and cards.
5. `tique_get_budget_audit`: 50/30/20 budget audit and detection of small recurring expenses.
6. `tique_list_transactions`: Transaction rows for the token owner with optional `period` (YYYY-MM), case-insensitive `search_text` on the note, `type` filter, and `limit` (default 50, max 200). Each row carries the account `currency` and `amountPEN` (the L3f conversion: PEN as-is, USD × stored rate, null otherwise).
7. `tique_get_cash_flow`: Monthly cash-flow report over an optional `from_month` / `to_month` window (YYYY-MM, default the last 6 months up to the current one). Per month it reports `income`, `expense`, `net`, `savingsRate` (`(income - expense) / income`, 4 decimals, `null` when the month has no income) and a `topCategories` expense breakdown (10 max), plus `fixedMonthlyCosts`: the active subscriptions normalized to a monthly amount (WEEKLY × 52/12, BIWEEKLY × 26/12, BIMONTHLY / 2, QUARTERLY / 3, SEMIANNUAL / 6, YEARLY / 12, CUSTOM by 30 / interval days). Money uses the same L5.2 rule as the budget audit: a USD row converts with its stored PEN rate, a VES row or a rate-less USD row stays raw.
8. `tique_get_recurring_payments`: No input. Lists the rows behind the fixed-cost forecast — every active `Subscription` and every `TransactionTemplate` — as `id`, `label`, `amount`, `currency`, `recurrence`, `nextExpectedDate` and `categoryId`, grouped as `subscriptions` and `templates`. A subscription maps `frequency` → `recurrence` (`CUSTOM` reports its interval, e.g. `CUSTOM_15D`) and `nextDueDate` → `nextExpectedDate`; a template has no recurrence in the schema, so it reports `null` and takes its `currency` from its account.
9. `tique_get_net_worth_history`: Month-end balance per account plus the consolidated net worth by currency over an optional `from_month` / `to_month` window (YYYY-MM, default the last 6 months, same rule as `tique_get_cash_flow`). Tique stores no opening balance and no snapshots, so each month end is **derived**: every account's current balance already contains all of its movements, and the tool walks backwards from it with the same balance semantics as the transaction repository (INCOME adds, EXPENSE subtracts, a TRANSFER subtracts its amount from the source and adds its `destinationAmount` to the destination). The response states `balance_basis: "derived_from_current_balance"`, so a derived figure is never mistaken for a stored snapshot. Two limits follow from the data: a reconciliation is visible because it records an INCOME/EXPENSE adjustment dated the day it was made, so it lands in that month, while an account's **initial balance** is not a transaction, so months before that account existed report its opening balance unchanged. Months are the user's own `timezone` keys, like the cash-flow window.
10. `tique_get_tax_calendar`: The fiscal year of `fiscal_year` (default 2026) as the user's RUC digit sees it. Per month it reports the SUNAT `dueDate` with its `dueDateSource` (`SUNAT_TABLE` for a published digit table, `GENERIC_DAY_20` otherwise), whether the date has passed, the PEN-converted 4th-category income, the 8% `advanceTax`, the `compensatedCredit` carried from previous months, the `cashPaymentDue` and the `remainingTaxCredit` after that month, plus a filing `status` (`DECLARED` / `NOT_REQUIRED` / `PENDING`) and its `statusBasis` (`RHE_RECORDED` / `INCOME_BELOW_THRESHOLD` / `null`). Tique stores no SUNAT declaration, so the status is derived in precedence order: `DECLARED` when the month's RHE is recorded, read from the stored `taxDocumentType` = `RXH` (`statusBasis: "RHE_RECORDED"`, and it wins even when the income is below the minimum); otherwise `NOT_REQUIRED` when the month's Lima period has already ended and its 4th-category income stays at or below SUNAT's monthly filing minimum for that year (`statusBasis: "INCOME_BELOW_THRESHOLD"`; the minimum is the year-keyed `FOURTH_CATEGORY_FILING_THRESHOLD_PEN_BY_YEAR` of `src/tax/domain/tax-rules.constant.ts`, S/ 4,010 for 2026 per Superintendencia Resolution 000390-2025/SUNAT, and a year without a published minimum reports no exemption at all); otherwise `PENDING` with `statusBasis: null`, which is the case of the current and future months. The whole year costs one transaction read plus the credit row.
11. `tique_get_monthly_plan`: Read-only monthly plan for the token owner. Inputs `period` (any `YYYY-MM`, optional, default the current month in the owner's zone) and `base_currency` (`USD`, `PEN` or `VES`, default `USD`, echoed in `currency`). The payload carries `summary` (`expectedIncome`, `actualIncome`, `fixedAndBudgeted`, `loanInstallments`, `plannedSavings`, `freeForUnforeseen`, `isDeficit`), the full `expected_income` lines (one per active recurring income with occurrences in the month: occurrences, planned, actual, deviation, `isEstimated`; inactive rows and rows outside the month are omitted) and totals-only `sections` (`category_commitments`, `loan_installments`, `card_payments` and `planned_savings`, the last with `totalActual` and `totalDeviation` `null`). Money is in `currency`; the calculation reuses the pure `src/monthly-plan/domain` port of Tique's Plan tab, so a rate-less USD row converts at the server rate table (D2) and differs from `tique_get_budget_audit` on those rows. The credit-card reminder is informational and is never subtracted from `freeForUnforeseen`.
12. `tique_create_transaction` (stdio only): Transaction entry with 3 UIT fiscal traceability. An `INCOME` on a USD account stores SUNAT's official buy (compra) rate of its date in `exchangeRate`, so `tique_list_transactions` reports its `amountPEN`.
13. `tique_record_debt_payment` (stdio only): Payment against loans or cards with transactional consistency.

Remote access is **read-only**: the two write tools never appear in `tools/list` over HTTP, and calling them through that route changes nothing.

### Timezones in the tools

Guilliman sets no server-wide `TZ`: both calendars come from `src/common/domain/zoned-calendar.ts`, which takes the zone as an argument and uses only `Intl`, so the process zone can never leak into a month.

| Surfaces | Calendar |
| -------- | -------- |
| **Finance**: `tique_get_cash_flow`, `tique_get_net_worth_history`, `tique_get_budget_audit`, `tique_list_transactions` (`period`), `tique_get_monthly_plan` | The acting user's IANA zone (`User.timezone`). The zone is read from PostgreSQL once per call and drives both the read range and the month buckets, so no row falls outside the range that selected it. A user whose `timezone` is still `null` keeps the previous **UTC** calendar exactly, so nothing changes until Tique stores a zone. The default window ends in the month the user is living in: at `2026-11-01T04:30Z` a Lima user's cash flow ends in October while a Caracas user's ends in November. |
| **SUNAT**: `tique_get_monthly_tax_checklist`, `tique_get_tax_calendar`, `tique_get_fiscal_summary`, `tique_simulate_tax_scenario` | The fixed **`America/Lima`** calendar, whoever declares: due dates are legal Peruvian dates, so a row at 21:00 in Lima on October 31st is October's income. `tique_get_tax_calendar` bounds `fiscal_year` to 2000-2100 inclusive (default 2026). |

### Tax Configuration Per User

The tax math no longer assumes global constants. Each user carries:

- **Initial tax credit** (`initial_tax_credits` table, unique per user and fiscal year): the carried-over balance a favor. Users without a row have no credit. The table is created on deploy. Applied with versioned Prisma migrations via `scripts/migrate-startup.ts`; `0_init` is auto-baselined on the first deploy of an existing database. Use `bun run prisma:migrate:dev` for new migrations and `bun run prisma:migrate:deploy` to apply them; migration commands prefer `MIGRATION_DATABASE_URL` over `DATABASE_URL`. Seed the owner's known values with `bun prisma/seed.ts [email] [fiscalYear] [amount]` (defaults: first active ADMIN, 2026, S/ 2,800).
- **RUC** (`User.taxRuc`): its last digit selects the SUNAT due-date row. The table lives in `src/tax/domain/sunat-due-dates.ts`, keyed by fiscal year and digit, and is digit-generic: only the verified 2026 digit-3 schedule is published today, and any other digit or year answers the generic day-20 fallback reported as `dueDateSource: "GENERIC_DAY_20"` instead of an invented SUNAT date. Adding a digit's published table is a data change only; both `tique_get_monthly_tax_checklist` and `tique_get_tax_calendar` read it from there.

### Security and Access Control

- Every MCP request is served by a fresh, stateless server bound to one user: on HTTP that user is the owner of the MCP token, never an environment variable.
- The token owner must be an **active `ADMIN`**. A revoked, unknown, or malformed token, or an owner that is no longer an active `ADMIN`, answers `401` and changes nothing.
- An MCP token is not a session JWT and a session JWT is not an MCP token: neither authenticates the other's routes.

### Managing MCP Tokens

The three routes below require the session JWT of an `ADMIN` (`Authorization: Bearer <ADMIN_JWT>`); tokens created this way always belong to the authenticated user. The plaintext token is returned **once**, at creation; the database stores only its SHA-256 hash. Tokens look like `gmcp_<43 random base64url characters>`.

| Method   | Route                    | Result                                                                                                                                                |
| -------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/mcp/tokens`     | Creates a token from the body `{"name": "<label>"}` (required, up to 60 characters) and returns `id`, `name`, `createdAt`, and the plaintext `token`. |
| `GET`    | `/api/v1/mcp/tokens`     | Lists your own tokens (`id`, `name`, `createdAt`, `lastUsedAt`, `revokedAt`) — never the value or the hash.                                           |
| `DELETE` | `/api/v1/mcp/tokens/:id` | Revokes one of your own tokens; a foreign or missing id answers `404` and changes nothing.                                                            |

```bash
# Create a token — copy the returned "token" now, it is shown only once
curl -X POST https://api.your-domain.pe/api/v1/mcp/tokens \
  -H "Authorization: Bearer <ADMIN_JWT>" \
  -H "Content-Type: application/json" \
  -d '{"name": "Hermes laptop"}'

# List your tokens
curl https://api.your-domain.pe/api/v1/mcp/tokens \
  -H "Authorization: Bearer <ADMIN_JWT>"

# Revoke one by its id
curl -X DELETE https://api.your-domain.pe/api/v1/mcp/tokens/<TOKEN_ID> \
  -H "Authorization: Bearer <ADMIN_JWT>"
```

The MCP route itself answers `405` (with `Allow: POST`) to `GET` and `DELETE`, because a stateless server has no session to open or close.

### Connecting Hermes Agent

Hermes connects over Streamable HTTP. Add the server to `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  guilliman:
    url: 'https://<API_DOMINIO>/api/v1/mcp'
    headers:
      Authorization: 'Bearer ${GUILLIMAN_MCP_TOKEN}'
```

and keep the token value in `~/.hermes/.env` so it never lands in the config file:

```env
GUILLIMAN_MCP_TOKEN=<the token returned once at creation>
```

Hermes has no hot reload: restart it after changing either file. Its tools then appear as `mcp_guilliman_<tool>`, for example `mcp_guilliman_tique_get_fiscal_summary`.

### Local stdio (unchanged)

`bun run mcp:start` serves all 12 tools, writes included, over stdio. The acting user resolves from `MCP_USER_ID`, then `MCP_USER_EMAIL`, then the first active `ADMIN`, and must be an active `ADMIN`. A local MCP client starts it directly:

```json
{
  "mcpServers": {
    "guilliman": {
      "command": "/Users/danielcolmenares/.bun/bin/bun",
      "args": ["run", "src/mcp-cli.ts"],
      "cwd": "/Users/danielcolmenares/Programming/personal/Lascar/guilliman",
      "env": {
        "NODE_ENV": "development",
        "DATABASE_URL": "postgresql://guilliman_user:guilliman_secret@localhost:5434/guilliman_db?schema=public",
        "MCP_USER_EMAIL": "daniel@lascar.pe"
      }
    }
  }
}
```

---

## 🔔 Discord Bot & GitHub Webhooks Integration

Guilliman includes a native Discord Bot module and a webhook receiver for real-time notifications about CI/CD pipeline state (GitHub Actions):

### Core Components

- **`DiscordClientService`**: Manages the `discord.js` client lifecycle, Gateway connection, reconnection, and graceful degradation when `DISCORD_BOT_TOKEN` is not configured.
- **`DiscordNotificationService`**: Sends messages and formatted embeds to specific Discord channels.
- **`WorkflowEmbedBuilder`**: Builds color-coded rich embeds (green = success, red = failure, blue = in progress, orange = timeout/alert) with links to the repository, branch, truncated commit, and duration.
- **`ReleaseEmbedBuilder`**: Builds rich embeds for release publications and changelog notes from `release` events.
- **`GithubSignatureGuard`**: Validates HMAC-SHA256 signatures (`X-Hub-Signature-256`) in constant time (`crypto.timingSafeEqual`) over the exact raw request bytes. Without `GITHUB_WEBHOOK_SECRET` it rejects every request with 401, unless `GITHUB_WEBHOOK_ALLOW_UNSIGNED=true` outside production.
- **`GithubWebhookController`**: `POST /api/v1/webhooks/github` endpoint that handles `workflow_run` and `release` events and delegates them to the corresponding Discord channels. Workflow notifications are posted only for completed runs on `main`; runs on `dev`, feature, hotfix and pull request branches are ignored (`reason: non_main_branch`). Workflow and check events triggered by Dependabot are skipped instead of posted (see [Dependabot webhook filter](#dependabot-webhook-filter)). Published releases are claimed once per `(repository, tag)`: an already-announced release answers `200` `{"status":"ignored","reason":"already_announced"}` without sending (see [Release changelog announcements](#release-changelog-announcements)).
- **`AnnounceReleaseUseCase` / `ReleaseStartupCheckService`**: Claim the `(repository, tag)` marker before sending a release embed, so the GitHub webhook and Guilliman's own startup check never announce the same release twice. The startup check re-announces a fresh own release missed because Watchtower restarted the container during the webhook (see [Release changelog announcements](#release-changelog-announcements)).
- **`WatchtowerTokenGuard`**: Requires the shared token in `X-Watchtower-Token` on `POST /api/v1/webhooks/watchtower`, compared with `crypto.timingSafeEqual` (length-safe) against `WATCHTOWER_WEBHOOK_SECRET`. When the variable is unset, empty or shorter than 32 characters the app still boots and logs one warning at boot naming the variable, but every request to the route answers 401 with a generic `Unauthorized` body. Watchtower sends the header through shoutrrr's generic `@X-Watchtower-Token=...` query parameter.

### Environment Variables

```env
DISCORD_BOT_TOKEN="tu_discord_bot_token"
DISCORD_NOTIFICATIONS_CHANNEL_ID="tu_canal_discord_id"
DISCORD_CHANGELOG_CHANNEL_ID="tu_canal_changelog_discord_id" # Optional: dedicated channel for releases; when unset, falls back to DISCORD_NOTIFICATIONS_CHANNEL_ID
RELEASE_NOTICE_STARTUP_CHECK="true" # Optional: exact "false" disables the startup check of Guilliman's own latest release
GITHUB_WEBHOOK_SECRET="tu_github_webhook_secret"
GITHUB_WEBHOOK_ALLOW_UNSIGNED="false" # Local development only: "true" accepts unsigned webhooks when the secret is unset; ignored in production
WATCHTOWER_WEBHOOK_SECRET="tu_watchtower_webhook_secret" # At least 32 characters; sent by Watchtower as X-Watchtower-Token. Generate with: openssl rand -hex 32
CORS_ORIGINS="http://tique.localhost:1355,http://leon.localhost:1355,http://blog.localhost:1355" # Exact browser origins allowed to call the API; local development example
```

### CORS (`CORS_ORIGINS`)

Browsers may only call the API from the origins listed in `CORS_ORIGINS`, a comma-separated list of exact origins (`scheme://host[:port]`, whitespace around entries tolerated). A missing or empty variable does not prevent boot: the app logs one warning naming the variable and no cross-origin origin is allowed. An invalid entry (`*`, a trailing slash, a path, a query, a fragment, userinfo, a non-http(s) scheme or anything that is not `scheme://host[:port]`) rejects the boot with a message naming the variable and the offending entry.

- An allowed origin gets its own value echoed back in `Access-Control-Allow-Origin` on simple and preflight requests. A disallowed browser origin gets no `Access-Control-Allow-Origin`.
- Requests without an `Origin` header keep working unchanged: server-to-server calls (Hermes MCP, webhooks, Blog/Overlay SSR, curl, health checks) are never touched by CORS.
- `Access-Control-Allow-Credentials` is not sent: Tique and Leon authenticate with Bearer tokens from storage and no client uses cookies.
- Local development behind Portless (plain HTTP on port 1355) uses one origin per app, for example `http://tique.localhost:1355`, `http://leon.localhost:1355` or `http://blog.localhost:1355`.
- In production Compose builds the value from the same domain variables nginx-proxy serves: `https://${FINANCIAPP_DOMINIO},https://${LEON_DOMINIO:-leon.dragon-azul.dev},https://${BLOG_DOMINIO}`.
- The overlay feed keeps its own stricter `STREAM_FEED_ALLOWED_ORIGINS` allowlist, which overrides the global CORS headers on that route.

### Watchtower Webhook Setup

`POST /api/v1/webhooks/watchtower` requires `X-Watchtower-Token: <WATCHTOWER_WEBHOOK_SECRET>`. With the `containrrr/watchtower` image, shoutrrr's generic service adds that header through its custom-header query syntax:

```text
WATCHTOWER_NOTIFICATION_URL=generic+http://guilliman:3000/api/v1/webhooks/watchtower?@X-Watchtower-Token=<WATCHTOWER_WEBHOOK_SECRET>
```

Generate the secret with `openssl rand -hex 32` (at least 32 characters, URL-safe so the query string needs no escaping) and set the same value in Guilliman and Watchtower.

### GitHub Webhooks Setup

1. In the GitHub repository, go to **Settings** -> **Webhooks** -> **Add webhook**.
2. **Payload URL**: `https://api.your-domain.com/api/v1/webhooks/github`
3. **Content type**: `application/json`
4. **Secret**: the same value configured in `GITHUB_WEBHOOK_SECRET`.
5. **Events**: choose _Let me select individual events_ and tick **Workflow runs** and **Releases**.

### Release changelog announcements

The release flow is **GitHub Release -> Guilliman -> Discord**. Merging a release PR publishes the
GHCR image and the GitHub Release; GitHub sends the `release`/`published` webhook, and Guilliman
posts the changelog embed to `DISCORD_CHANGELOG_CHANNEL_ID` (falling back to
`DISCORD_NOTIFICATIONS_CHANNEL_ID`). Watchtower can restart Guilliman in that same window, so the
announcement is idempotent and self-healing:

- **Claim marker.** Before sending, Guilliman claims `(repository, tag)` by inserting the unique row
  in `announced_releases` (additive migration `prisma/migrations/3_announced_releases`, applied by
  the startup `prisma migrate deploy`). If the marker already exists (Prisma unique violation), no
  embed is sent; the webhook answers `200` `{"status":"ignored","reason":"already_announced"}`.
- **Failed sends release the claim.** If the Discord send returns false or throws, the marker is
  deleted so the next webhook retry or startup pass can publish it.
- **Startup check.** After the HTTP server is listening, without blocking boot, Guilliman fetches
  `GET https://api.github.com/repos/RageHardrack/guilliman/releases/latest` without a token (public
  repository, 10 s timeout). When the release is not draft or prerelease, was published within the
  last 24 h and is not announced yet, it builds the same `ReleaseEmbedBuilder` embed as the webhook
  and sends it through the same claim. Network, HTTP (403/404), JSON, timeout and Discord errors are
  logged and never crash the app; with no changelog channel configured it does nothing and makes no
  fetch. Set `RELEASE_NOTICE_STARTUP_CHECK=false` to disable it (unit tests set it to `false`). No
  environment variable is required for this flow.

### Dependabot webhook filter

Dependabot opens CI PRs on its own, so its notifications are not posted to Discord: a `workflow_run`, `check_run` or `check_suite` event whose `sender`, `actor` or `triggering_actor` login is `dependabot[bot]` – including a `github-actions[bot]` run triggered by Dependabot when the payload exposes `triggering_actor` – is ignored. The endpoint logs the skip at debug level and answers `200` with `{"status":"ignored","reason":"dependabot_triggered"}` without sending an embed. Human workflow runs, published `release` events (even if the sender is Dependabot) and Watchtower deployment notifications are unaffected.

### Main-branch workflow filter

Workflow notifications are reserved for production (`main`). A completed `workflow_run` whose `workflow_run.head_branch` is not exactly `main` – including `dev`, feature, hotfix and pull request branches, and payloads with a missing or non-string `head_branch` – answers `200` with `{"status":"ignored","reason":"non_main_branch"}` and sends no embed. Published `release` events are unchanged.

---

## 🔴 Stream Hub (unreleased, `feat/stream-hub`)

Guilliman becomes the single owner of stream connectivity for the Overlay: it holds each platform's
credentials and transport, normalizes every chat message and alert into one shape, and republishes
them on one authenticated, resumable SSE feed. The overlay only displays what the feed gives it and
knows nothing about Twitch, YouTube or Kick. The driving spec is
[Guilliman Stream Hub — Spec v1](https://github.com/RageHardrack/lascar/blob/main/docs/specs/guilliman-stream-hub-spec-v1.md);
Phase 1 is Twitch, and YouTube and Kick are additive later phases behind the same ports.

| Route | Purpose | Auth |
| --- | --- | --- |
| `POST /streaming/providers`, `GET /streaming/providers`, `GET/PATCH/DELETE /streaming/providers/:platform` | Register a platform's client id, client secret and webhook secret; rotate, enable/disable, read the masked view, delete | JWT + `ADMIN` |
| `POST /streaming/providers/:platform/authorize` | Start the connect flow; answers the platform's authorize URL and a single-use `state` | JWT + `ADMIN` |
| `GET /streaming/oauth/callback/:platform` | The platform redirects the browser here; validates `state`, exchanges the code and stores the tokens encrypted | `state` |
| `GET /streaming/connections`, `DELETE /streaming/connections/:platform` | Connection state per platform (never a token) and revoke | JWT + `ADMIN` |
| `POST/GET /streaming/tokens`, `DELETE /streaming/tokens/:id` | Mint (plaintext shown once), list and revoke `ovft_` overlay feed tokens, hashed at rest | JWT + `ADMIN` |
| `GET /streaming/feed` | The SSE feed: `retry:`, `event: status|chat|alert|heartbeat`, `<epoch>-<seq>` ids, `Last-Event-ID` resume | overlay feed token |
| `GET /streaming/status` | Per-platform state, transport, last delivery, subscription counts, feed counters | JWT + `ADMIN` |
| `GET /streaming/probe` | Public, finite probe for `blackbox_exporter` and Uptime Kuma: platform state names only | public |
| `POST /webhooks/twitch` | Twitch EventSub deliveries: HMAC-SHA256 verified over the raw bytes, no unsigned mode | Twitch signature |

The feed drops the oldest **chat** when a client falls behind and never drops an **alert** (it closes
a slow consumer and the client resumes from the buffer); duplicate deliveries are resolved inside
Guilliman, so the overlay renders an act once.

### Environment (names only)

```env
STREAM_TOKEN_ENCRYPTION_KEY="<base64, exactly 32 bytes>" # the only stream secret in env
STREAM_TOKEN_ENCRYPTION_KEY_ID="v1"
STREAM_TOKEN_ENCRYPTION_PREVIOUS_KEYS="v0:<base64>"     # optional, for key rotation
STREAM_PUBLIC_BASE_URL="https://api.your-domain.com"    # derives the OAuth and webhook callbacks
STREAM_TWITCH_ENABLED=true                              # false = no outbound Twitch call at all
STREAM_WEBHOOK_MAX_SKEW_SECONDS=600
STREAM_SUBSCRIPTION_RECONCILE_SECONDS=600
STREAM_FEED_ALLOWED_ORIGINS="https://overlay.your-domain.com"
STREAM_FEED_HEARTBEAT_SECONDS=15
STREAM_FEED_MAX_CLIENTS=8
# optional tuning: STREAM_FEED_BUFFER_SIZE, STREAM_FEED_CLIENT_QUEUE, STREAM_FEED_RETRY_MS,
# STREAM_FEED_REPLAY_ON_RESYNC, STREAM_DEDUPE_TTL_SECONDS, STREAM_DEDUPE_MAX_ENTRIES,
# STREAM_ACT_HOLD_MS, STREAM_ACT_LEDGER_TTL_SECONDS
```

`STREAM_TWITCH_ENABLED` (default `true`, read lazily by `StreamPlatformSwitch`) switches a platform
off for a whole process: with `false` Guilliman mints no app access token, reconciles no Helix
subscription, validates and refreshes no credential, and `POST /streaming/providers/twitch/authorize`
(and the OAuth callback) answer `503 {status:'error',reason:'platform_disabled'}`. Nothing inbound
changes — signed webhooks are still verified with the stored secret and ingested, the feed keeps
publishing, and `probe`/`status` keep reporting the stored state. That is the local loop's switch
(`docs/guides/stream-hub-local-testing.md`): dummy seeded credentials never degrade the connection.
`STREAM_YOUTUBE_ENABLED` and `STREAM_KICK_ENABLED` are read by the same switch when those phases land.

Platform credentials never live in env: they are `stream_providers` rows written through the admin
API, which is what makes onboarding a platform a runtime step instead of a deploy. A missing or
malformed encryption key logs one warning at boot and the registry answers `503` instead of storing
a plaintext secret.

### Replaying a Twitch webhook locally

Recorded EventSub fixtures live next to the Twitch adapter
(`src/streaming/infrastructure/adapters/twitch/__fixtures__/webhook/`). The replay script signs one
exactly the way Twitch does — HMAC-SHA256 over `message-id + timestamp + raw body` — and posts the
recorded bytes, so the signature guard, the normalizer and the dedupe path run without a public
callback or a tunnel:

```bash
export STREAM_WEBHOOK_REPLAY_SECRET="<the webhookSecret you registered locally>"
bun run stream:webhook-replay --fixture chat-message \
  --url http://localhost:3000/api/v1/webhooks/twitch
```

`--fixture` accepts every name in `notifications.json` plus `verification` and `revocation`.
`--skew 900` posts a timestamp 15 minutes old and `--tamper` flips one body byte after signing: both
must answer `401` and publish nothing. Register the local provider first with `POST
/api/v1/streaming/providers` (Twitch, your client id/secret, and a webhook secret you choose), then
`POST /api/v1/streaming/providers/twitch/authorize` and finish the consent to connect the channel.

---

## 📖 Interactive Documentation (Swagger / OpenAPI)

Swagger is **opt-in**: it is served only when `SWAGGER_ENABLED=true`. Any other value, or an unset
variable, leaves both routes unregistered (they answer `404`).

| Environment                                                           | `SWAGGER_ENABLED`           | Docs   |
| --------------------------------------------------------------------- | --------------------------- | ------ |
| Local (`bun run start`, `start:dev`, `start:dev:http`, `start:debug`) | set to `true` by the script | Served |
| Production (Docker image, `start:prod`)                               | unset                       | Hidden |

When enabled, the documentation is available at:

- **Swagger UI**: `http://guilliman.localhost:1355/api/v1/docs` (or `http://localhost:3000/api/v1/docs`)
- **OpenAPI JSON**: `http://guilliman.localhost:1355/api/v1/docs-json`

At startup the `Swagger` logger prints the decision, so a value the flag does not accept (`TRUE`,
`1`, an empty interpolation) is visible in the container logs instead of failing silently:

- `Swagger enabled at /api/v1/docs`
- `Swagger disabled: set SWAGGER_ENABLED=true to serve /api/v1/docs`

To inspect a deployed instance temporarily, add `SWAGGER_ENABLED=true` to the `guilliman` service
environment and recreate the container; remove it afterwards.

---

## 🏗️ Modules and Hexagonal Architecture

```text
src/
├── auth/               # JWT authentication, guards and roles (ADMIN, USER)
├── users/              # User and profile management
├── admin/              # Admin-only user CRUD (/admin/users)
├── accounts/           # Bank accounts, wallets, and balances
├── categories/         # Income and expense category hierarchy
├── budgets/            # Monthly per-category limits and budgets (50/30/20)
├── goals/              # Savings goals with direct deposits/withdrawals
├── loans/              # Loans and debts with payments and banking impact
├── subscriptions/      # Subscriptions and recurring payments
├── recurring-incomes/  # Recurring income sources and receipts
├── transactions/       # Transaction entry and SUNAT metadata
├── transaction-templates/ # Expense/income/transfer templates for fast entry
├── exchange-rates/     # Official SUNAT (USD→PEN, buy rate by day) and BCV (USD→VES) rates
├── tax/                # SUNAT tax engine (4th/5th category, UIT 2026, 3 UIT)
├── mcp/                # MCP server: Streamable HTTP (read-only, MCP tokens) + stdio
├── leon/               # Isolated Leon bounded context (auth, admin, rosters, catalog)
├── notion/             # Notion integration (CMS) and Languages resolution (i18n)
├── discord/            # Discord bot (Gateway client, embed builders, dispatching)
├── releases/           # Idempotent release announcements (claim marker, GitHub startup check)
├── webhooks/           # External integration webhooks (GitHub CI/CD, Watchtower)
├── blog/               # Public blog endpoints with language filtering (?lang=es|en)
├── portfolio/          # Projects and skills with language filtering (?lang=es|en)
├── about/              # Public personal/professional profile endpoints
├── links/              # Links and social networks
├── health/             # Public health check for uptime monitors (/health)
└── infrastructure/     # Database adapters (PrismaService)
```

### Financial Data Ownership

The `accounts`, `transactions`, `categories`, `budgets`, `savings-goals`, `loans`, `tax`, `subscriptions`, `recurring-incomes`, and `transaction-templates` routes require `Authorization: Bearer <JWT>`. The user always comes from the token, never from the URL or the body.

| Case                                                                                     | Response                            |
| ---------------------------------------------------------------------------------------- | ----------------------------------- |
| No token, or an invalid or expired token (the JWT lasts 7 days)                          | 401                                 |
| Another user's resource, or a missing one                                                | 404, no changes                     |
| Reference to another user's account, destination account, or category                    | 400, before writing or moving funds |
| `:userId` in the path (`loans/user/:userId`, `tax/*/:userId`) different from the token's | 403, no changes                     |

A `userId` in the query or body is still accepted for compatibility, but it is ignored.

### Request validation (global `ValidationPipe`)

Every REST input bound to a DTO (`@Body()` or `@Query()`) passes through a global `ValidationPipe` registered in `src/main.ts` with `whitelist: true`, `forbidNonWhitelisted: true` and `transform: true`. `transformOptions.enableImplicitConversion` is deliberately `false`: JSON numbers stay numbers, ISO date strings stay strings for the services that build `Date` instances, and any future field that needs a conversion declares an explicit `@Type`/`@Transform` instead of coercing every decorated property silently.

- A rejected request answers `400` with the API's usual error envelope: `{"statusCode":400,"message":["..."],"error":"Bad Request"}`. An unknown field answers the same `400` (`property <name> should not exist`) and never reaches the controller.
- DTO decorators accept everything the current clients send, including ignored legacy `userId` fields, nullable optional fields (`null` clears or omits them) and ISO date strings. Fields that clients send today but the API already ignored stay accepted as optional and keep being discarded: account `creditLimit`/`statementClosingDay`/`monthlyInterestRate` and the update `currency`, loan `installmentsCount`/`installmentFrequency`/`interestRateMonthlyPercent`/`installments`, and roster `gameSystem` on update.
- Business rules keep their existing code and messages (the accounts `paymentDueDay` range, transaction SUNAT payment-pair checks, recurring-income tax category/profile checks, streaming provider checks, transaction-template domain rules, and the Spanish `PATCH /users/me` messages). Fields whose validation already lives in a service/domain with exact messages use `@Allow()` so the pipe whitelists them without replacing those messages.
- Exclusions (no DTO typing, so Nest's pipe leaves them untouched): `POST /webhooks/github`, `POST /webhooks/twitch`, `POST /webhooks/watchtower` (provider-shaped bodies, raw body for signatures, and Watchtower's string body), `POST /api/v1/mcp` (JSON-RPC body handed to the MCP SDK), `GET /streaming/feed` (SSE, no body), `POST /leon/catalog/import` (validated by `parseCatalogImport`), and `PATCH /users/me` (`UsersService` owns the strict single-field contract and Spanish messages). Routes with only scalar `@Query()`/`@Param()` values are untouched.

### Session tokens, revalidation and logout (`/api/v1/auth/*`)

Tique session tokens are HS256 JWTs signed with `JWT_SECRET` that carry `sub`, `email`, `role`, `app: 'TIQUE'` and `tv: <tokenVersion>`, and still expire after 7 days (S0a). Every authenticated request re-reads the user from PostgreSQL by `sub` and answers `401` when the user is missing, `isActive` is false, `app` is not `TIQUE`, or `tv` does not equal the stored `User.tokenVersion`; the role used by the guards always comes from the database row, never from the token. Tokens issued before this change (no `app` or `tv` claim) are rejected, so every user signs in once again. Leon keeps its own secret and `app: 'LEON'`; a Leon token is rejected on Tique routes, and MCP tokens (`gmcp_`), overlay feed tokens (`ovft_`) and the webhooks are unaffected.

| Route | Access | Result |
| --- | --- | --- |
| `POST /api/v1/auth/logout` | JWT | Increments the caller's `tokenVersion` and answers `204`. It ends **every session of that user on all devices**: the same token, and any other token issued before, answers `401` afterwards. |
| `POST /api/v1/auth/register` | JWT + `ADMIN` | Requires `RolesGuard` with `@Roles(Role.ADMIN)`, consistent with `/api/v1/admin/users`: a USER token answers `403`. |

An admin password reset, deactivating a user (`isActive` true→false), or changing a user's role also increments `User.tokenVersion`, invalidating that user's existing sessions.

### Login rate limits (`POST /api/v1/auth/login`, `POST /api/v1/leon/auth/login`)

Both login routes are limited per client IP and per normalized email (trimmed and lowercased) with progressive lockout:

| Control | Limit | Behaviour |
| --- | --- | --- |
| Per normalized email | 5 failed attempts per 15 minutes | The 6th attempt answers `429`; the lockout starts at 15 minutes and doubles on each repeated breach up to a 1-hour cap |
| Per client IP | 20 attempts per 15 minutes | The 21st attempt answers `429`, with the same progressive lockout |

A limited request answers `429` with a `Retry-After` header in seconds and the body `{"statusCode":429,"message":"Demasiados intentos de inicio de sesión. Inténtalo de nuevo en unos minutos.","error":"Too Many Requests"}`. It is rejected before the controller runs, so it performs no bcrypt comparison and no database read, and existing and unknown emails receive the same response. A successful login resets that email's failure counter.

The limiter state is **in memory**: it fits the single Guilliman container, and every counter and lockout resets on restart. The client IP is resolved by Fastify with `trustProxy` restricted to `['loopback', 'uniquelocal']` (`src/common/http/fastify-adapter.ts`), so `X-Forwarded-For` is honoured only from nginx-proxy or another private/Docker-network peer and an internet client cannot spoof its address.

### Authentication hardening: generic login failures and password policy

Login responses and password handling are shared across Tique and Leon (`src/common/password/`):

- **One generic 401 on login.** `POST /api/v1/auth/login` answers `401` with `{"statusCode":401,"message":"Credenciales inválidas.","error":"Unauthorized"}` for an unknown email, a wrong password and an inactive account alike; `POST /api/v1/leon/auth/login` answers the same body with `Invalid credentials`. The bcrypt comparison always runs: when the email does not exist it compares against a fixed dummy cost-12 hash built once per process, so timing does not reveal whether an account exists.
- **Register conflict.** `POST /api/v1/auth/register` (JWT + `ADMIN`) answers `409` with `{"statusCode":409,"message":"No se pudo completar el registro.","error":"Conflict"}` when the email is taken, without confirming which email is registered.
- **Password policy.** Every place that sets a password enforces a minimum of 12 characters and a maximum of 72 UTF-8 bytes (the bcrypt input limit): `POST /auth/register`, `POST /admin/users`, `PATCH /admin/users/:id/password`, `POST /leon/admin/users`, `PATCH /leon/admin/users/:id/password` and `scripts/create-user.ts`. Rejected input answers `400` with `{"statusCode":400,"message":"La contraseña debe tener al menos 12 caracteres."|"La contraseña no puede superar los 72 bytes UTF-8.","error":"Bad Request"}` on Tique-facing routes and `Password must be at least 12 characters long.` / `Password must not exceed 72 UTF-8 bytes.` on Leon routes, and changes nothing. The policy applies when a password is set, never on login: an existing user with a shorter password can still sign in.
- **bcrypt cost 12 and rehash on login.** Every new hash uses bcrypt cost 12. On a successful login, if the stored hash has a lower cost it is recomputed with cost 12 and saved without bumping `tokenVersion`; a failed save is logged and the login still succeeds.
- **Exchange-rate sync is ADMIN-only.** `POST /api/v1/exchange-rates/sync` requires `JwtAuthGuard` + `RolesGuard` with `@Roles(Role.ADMIN)`: a USER token answers `403`, no token `401`. The `GET` rate routes stay public.
- **Hard delete refuses users with financial rows.** `DELETE /api/v1/admin/users/:id` answers `409` with `{"statusCode":409,"message":"No se puede eliminar el usuario porque tiene datos financieros asociados. Desactívalo para retirar el acceso.","error":"Conflict"}` when the user owns accounts, transactions, budgets, loans, savings goals, subscriptions, recurring incomes, categories or transaction templates, and deletes nothing. Deactivation (`PATCH` with `{"isActive": false}`) remains the way to remove access; deleting a user with no financial rows still works.

### HTTP security headers and request body limits

`@fastify/helmet` is registered in `src/common/security/configure-security-headers.ts` and applies to every API response:

- **Headers.** Every response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
- **Swagger UI.** With `SWAGGER_ENABLED=true` the docs routes receive a docs-scoped CSP (`default-src 'self'; … script-src 'self' 'unsafe-inline'`) instead of the strict JSON policy, so Swagger UI renders; every other route keeps the strict API CSP.
- **HSTS.** Helmet's HSTS is disabled on purpose: nginx-proxy already sends `Strict-Transport-Security: max-age=31536000`, and the API must not emit a second, shorter value.
- **Body limit.** Fastify is configured with an explicit 1 MiB `bodyLimit` for every route (MCP included); a larger body answers `413` before the handler runs.
- **Malformed JSON.** A request with `Content-Type: application/json` and an invalid body answers `400` with `{"statusCode":400,"message":"Invalid JSON body","error":"Bad Request"}`. The GitHub, Twitch and Watchtower webhooks and the MCP route keep their raw or tolerant body handling and are exempt.
- **Streaming feed.** `GET /api/v1/streaming/feed` authenticates only with `Authorization: Bearer ovft_…`; a `?token=` query string is not a credential, and a request carrying only that query answers `401`.

### User timezone (`GET /api/v1/auth/me`, `PATCH /api/v1/users/me`)

Each user keeps their own IANA time zone in `User.timezone` (`America/Lima`, `America/Caracas`, …), so finance days and months can follow the user instead of the server. The column is nullable with no default: `null` means "not set yet" and keeps the previous UTC behavior. Applied with versioned Prisma migrations via `scripts/migrate-startup.ts`; `0_init` is auto-baselined on the first deploy of an existing database. Use `bun run prisma:migrate:dev` for new migrations and `bun run prisma:migrate:deploy` to apply them; migration commands prefer `MIGRATION_DATABASE_URL` over `DATABASE_URL`. The zone is read from PostgreSQL on every request, never from the JWT, so a 7-day token can never carry a stale zone.

`GET /api/v1/auth/me` returns `timezone` next to the existing profile fields (`null` when unset).

`PATCH /api/v1/users/me` changes it for the authenticated user only: the user always comes from the token, so there is no `:userId` in the route and any `userId` in the body is refused.

| Body                                                       | Result                                                                       |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `{"timezone": "America/Caracas"}`                          | `200`, the same profile body as `GET /auth/me` with the stored zone           |
| `{"timezone": null}`                                       | `200`, the zone is cleared and the user returns to the previous UTC behavior  |
| `{"timezone": "UTC+5"}`, `""`, an unknown id, or > 64 chars | `400`, the invalid zone message, and the stored zone is unchanged             |
| `{"timezone": "+05:00"}`, `"-04:00"`, `"+0500"`             | `400`: a raw offset is not an IANA id; the stored zone is unchanged           |
| `{}`, or any field other than `timezone` (`userId`, `email`, …) | `400`, nothing is written                                                |
| No token, or a token whose user no longer exists            | `401`                                                                        |

Accepted values are the ids `Intl.DateTimeFormat` accepts, minus a raw UTC offset: `+05:00`, `-04:00` and `+0500` are refused because S1 asks for an IANA id and a fixed offset loses the DST rules a real zone carries. A named id that only looks like an offset (`Etc/GMT+5`) is a real IANA id and is accepted, so every stored zone can be handed to the backend calendar helpers without a second check.

The stored zone drives every finance month boundary (see [Timezones in the tools](#timezones-in-the-tools)); the SUNAT surfaces ignore it on purpose and always read `America/Lima`.

### Finance and SUNAT calendars (`/api/v1/tax/*`)

No server-wide `TZ` is ever set; the calendars come from `src/common/domain/zoned-calendar.ts` (`Intl` only, the zone passed as an argument).

- **SUNAT**: every day, month and year boundary is the fixed `America/Lima` calendar, because a SUNAT due date is a legal Peruvian date whoever declares it. `getMonthlyTaxChecklist` (the declared period plus its January-to-previous-month prepayments), `getTaxCalendar` (the year read, the twelve month buckets and `dueDatePassed`), `getDeductibleItems` and `calculateProjection` build their ranges from that calendar and filter them half-open (`gte` the first Lima instant, `lt` the first instant of the next month), so a row at 21:00 in Lima on October 31st belongs to October. Nothing is migrated: only the grouping changes, and every response keeps its shape.
- **Default fiscal year**: `GET /api/v1/tax/projection/:userId`, `GET /api/v1/tax/deductibles/:userId` and `GET /api/v1/tax/history/:userId` default to the year Lima is living now, not the one the UTC server clock reports (the first five hours of January 1st are still December 31st in Peru).
- **SUNAT gating**: every S2–S6 behavior applies only when the user's SUNAT profile is active (`taxProfileEnabled === true` and `taxCountry === 'PE'`, one pure helper `src/tax/domain/sunat-profile.ts`). Without an active profile, a non-null feature input answers `400` with the exact message `An active SUNAT profile is required for this feature` and writes nothing, while pre-existing behavior stays unchanged (S7, D13).
- **Payment category profile**: `GET /api/v1/tax/profile/:userId` returns `taxProfileEnabled`, `taxCountry`, `taxRuc` and `taxPaymentCategoryId` (`null` by default). `PATCH /api/v1/tax/profile/:userId` accepts `taxPaymentCategoryId` (`null` unlinks, omitted leaves unchanged) and `taxProfileEnabled` is optional (omitted leaves it unchanged). A non-null `taxPaymentCategoryId` requires the profile to be active after the same patch is applied (enabled and `PE`), otherwise it answers `400` `An active SUNAT profile is required for this feature`; with an active profile it must be an `EXPENSE` category owned by the user: a missing/foreign id answers `400` `Referenced category does not belong to the user`, an owned non-`EXPENSE` category answers `400` `Referenced category must be an expense category`, both before any write. The category's whole subtree (itself plus every descendant through `Category.parentId`, cycle-guarded) identifies SUNAT payments; `ON DELETE SET NULL` unlinks the profile if the category is deleted (S5, D5).
- **Year-end forecast**: `GET /api/v1/tax/projection/:userId?year` keeps every existing field unchanged and adds `yearEndForecast`, non-null only for the current Lima fiscal year with an active SUNAT profile (`null` for past or future years and for an inactive profile): `asOf` (Lima day key), `fromDate` (next day), `toDate` (`YYYY-12-31`), `expectedFourthCategory`, `expectedFifthCategory`, `expectedFourthCategoryWithholdings` and a `projected` block computed with the same tax rules. Expected receipts expand active recurring incomes with 4ta/5ta regime from tomorrow (Lima) through December 31 (400-step cap per row), convert each occurrence to PEN with the stored rate table from `GetExchangeRatesUseCase`, and apply the D10 rule (`PEN-equivalent > S/ 1,500` → 8% rounded to 2 decimals) to 4ta occurrences; 5ta expected income adds gross but no assumed withholding (D4, D10, D11).
- **SUNAT history**: `GET /api/v1/tax/history/:userId?year` returns `fiscalYear`, `rucLastDigit`, `dueDateSource`, `paymentCategoryId`, `months` (exactly the 12 `YYYY-MM` months January–December), `annualPayments` and `upcomingDueDates`. Each month copies the existing calendar's `status`, `statusBasis`, `dueDate`, `dueDateSource`, `dueDatePassed`, `fourthCategoryIncome`, `advanceTax` and `cashPaymentDue` unchanged and adds `rheCount`, `withholdings`, `payments` and `paymentsTotal`. With an inactive SUNAT profile it still answers `200` with the 12 calendar months, but `paymentCategoryId` is `null`, every month has empty `payments` and `paymentsTotal: 0`, and `annualPayments`/`upcomingDueDates` are empty, matching the existing read-only tax endpoints that keep serving a disabled profile instead of returning `400`. With a payment category configured, the year's `EXPENSE` transactions in that category's subtree are assigned by stored `taxPaymentPeriod` (`YYYY-MM` → that month, `YYYY`/annual regularization → `annualPayments`) or, when unclassified, by the Lima month of their date (`assignedBy: "DATE"`); both are sorted by `date` ascending with `id` tiebreaker. `upcomingDueDates` always covers the 12 periods of the current Lima fiscal year whose due date is today or later, independent of the requested `year`. Payments are informational: they never change the projection or the obligation status. No separate REST calendar route is added and the MCP surface stays unchanged (D7–D9).

These routes take an optional `year`, bounded exactly like the MCP `fiscal_year` input:

| `year` | Result |
| ------ | ------ |
| omitted | The fiscal year the Lima calendar is living right now |
| `2000` … `2100` (both inclusive) | That fiscal year |
| `1999`, `2101`, `-5`, `abc`, `2026.5` | `400` `Año inválido "…": usa un número entero entre 2000 y 2100.`, and no read happens |

### Health Check (`/api/v1/health`)

Public endpoint for uptime monitors (Uptime Kuma on the monitoring VPS). It runs `SELECT 1` against PostgreSQL and counts a probe slower than 2 seconds as down, so a monitor never hangs.

| Database           | Streaming                      | Status | Body                                                                     |
| ------------------ | ------------------------------ | ------ | ------------------------------------------------------------------------ |
| Answers            | `up`, `degraded` or `disabled` | `200`  | `{"status":"ok","checks":{"database":"up","streaming":"disabled"}}`      |
| Fails or times out | any of the three               | `503`  | `{"status":"error","checks":{"database":"down","streaming":"disabled"}}` |

`checks.streaming` is the stream hub state: `up` when a platform's desired EventSub set is fully `enabled`, `degraded` while it is not there yet (or when the state could not be read), and `disabled` with no connected platform — the day-1 state, with `STREAM_TWITCH_ENABLED=false` and no provider row. It never changes `status` or the HTTP code: those mean database liveness only, so a stream outage does not trip the Uptime Kuma keyword monitor (`"status":"ok"`).

The response carries `Cache-Control: no-store` and never includes error details. Redis is not checked because the API does not use it.

### USD Income FX Metadata (`POST /api/v1/transactions`)

An `INCOME` created on an account whose currency is USD is stored with SUNAT's official **buy** (`compra`) rate of the transaction date, in PEN per USD, in `Transaction.exchangeRate` (`amountPEN` is derived from it at read time, never stored). This is the rate SUNAT uses for income in foreign currency, so the tax math and `tique_list_transactions` see the real PEN value instead of the raw dollar amount.

| Case                                                         | Result                                                                                                                                       |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `INCOME` on a USD account, no `exchangeRate` sent            | SUNAT compra of the transaction date is stored                                                                                               |
| `INCOME` on a USD account, `exchangeRate` sent               | The sent value wins: a manual override is never overwritten                                                                                  |
| Day SUNAT did not publish (weekend, holiday)                 | The previous published close, walking back at most 7 days                                                                                    |
| `INCOME` on a VES or PEN account, or an `EXPENSE`/`TRANSFER` | Exactly as before: only the value the caller sent                                                                                            |
| SUNAT unreachable                                            | The transaction is still created with no rate and a warning is logged; nothing is retried or backfilled, so set the rate on that row by hand |

Both ingest paths share the rule: REST `POST /transactions` (which is what Tique calls, so the frontend needs no change) and the stdio `tique_create_transaction`. The rate lives in memory only as a per-day cache; there is no rate-history table and no schema change. Updating a transaction never re-fetches the rate — change `exchangeRate` explicitly if the date or amount changes.

### Transaction SUNAT payment fields (`/api/v1/transactions`)

`POST /api/v1/transactions` and `PUT /api/v1/transactions/:id` accept optional `taxPaymentConcept` (`FOURTH_CATEGORY_ADVANCE`, `ANNUAL_REGULARIZATION`, `FINE`, `OTHER`) and `taxPaymentPeriod`; reads (`GET`, `POST`, `PUT`) return both (`null` when absent, rendered `Sin clasificar` in Tique). For an inactive SUNAT profile a non-null `taxPaymentConcept` or `taxPaymentPeriod` answers `400` `An active SUNAT profile is required for this feature` before any write or balance movement (on `PUT` before the balance revert/apply); absent fields or explicit `null` keep the pre-feature behavior. With an active profile, the effective pair is validated before any write or balance movement (on `PUT` it is the patch merged with the stored row):

| Case | Answer |
| ---- | ------ |
| Non-empty period with no concept | `400` `taxPaymentPeriod requires taxPaymentConcept` |
| `FOURTH_CATEGORY_ADVANCE` with a period not matching `YYYY-MM` | `400` `taxPaymentPeriod must use the format YYYY-MM for FOURTH_CATEGORY_ADVANCE` |
| `ANNUAL_REGULARIZATION` with a period not matching `YYYY` | `400` `taxPaymentPeriod must use the format YYYY for ANNUAL_REGULARIZATION` |
| `FINE`/`OTHER` with a non-null period matching neither `YYYY` nor `YYYY-MM` | `400` `taxPaymentPeriod must use the format YYYY or YYYY-MM` |
| Both fields absent/null | Accepted (`null`/`null`) |

The API validates types and formats only; it does not require the transaction's category to be the profile payment category (Tique applies that presentation rule) (D6).

### Recurring Incomes (`/api/v1/recurring-incomes`)

Recurring income is its own entity (D1), the income sibling of a subscription: same recurrence
rules, same `advanceDueDate` step, plus `isEstimated` to flag a manual estimate instead of a
fixed amount (D2). All routes require a JWT and the owner always comes from the token, never
from the body or the query.

| Method | Route            | Description                                                                                                                          |
| ------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/recurring-incomes`         | The user's rows, `nextDueDate` ascending (query `userId` accepted and ignored)                                            |
| POST   | `/recurring-incomes`         | Create (`accountId`, `name`, `amount`, `nextDueDate`, optional `categoryId`, `isEstimated`, `currency`, `frequency`, `customIntervalDays`, `taxCategory`); `201` with the created row |
| GET    | `/recurring-incomes/:id`     | Detail; a foreign or missing id answers `404` and changes nothing                                                         |
| PUT    | `/recurring-incomes/:id`     | Partial update; a foreign or missing id answers `404`                                                                    |
| POST   | `/recurring-incomes/:id/receive` | **Registrar cobro**: creates one `INCOME` transaction linked by `recurringIncomeId` (D5), copies the row's `taxCategory`, accepts optional 4ta `taxWithholdingAmount`/`taxDocumentNumber`, increments the account balance, advances `nextDueDate`, returns `{ transactionId, recurringIncome }` |
| POST   | `/recurring-incomes/:id/apply-tax-category` | Applies the stored `taxCategory` to the linked `INCOME` transactions dated in the current Lima fiscal year; returns `{ updated: n }` (idempotent, user-triggered) |
| DELETE | `/recurring-incomes/:id`     | Delete; the row goes away and its income transactions stay with `recurringIncomeId = null` (`ON DELETE SET NULL`, D5)    |

Rules:

- Defaults: `currency = "USD"`, `frequency = "MONTHLY"`, `isEstimated = false`, `isActive = true`, `taxCategory = "NONE"`.
- With an active SUNAT profile (`taxProfileEnabled === true` and `taxCountry === 'PE'`), `taxCategory` is restricted to `NONE`, `FOURTH_CATEGORY_INCOME` and `FIFTH_CATEGORY_INCOME`; any other value on `POST`/`PUT` answers `400` with `taxCategory must be one of NONE, FOURTH_CATEGORY_INCOME, FIFTH_CATEGORY_INCOME` and writes nothing. When omitted on `POST`, it is derived from the income category's `taxCategory` only when that value is 4ta or 5ta, else `NONE`; on `PUT` an omitted `taxCategory` leaves the stored value unchanged even when `categoryId` changes (D1).
- Without an active SUNAT profile, `POST` stores `taxCategory: NONE` when omitted (no category derivation) and `PUT` keeps the stored `taxCategory` unchanged when omitted (no derivation and no wipe of a stored 4ta/5ta regime); both accept an explicit `NONE`, and any other explicit `taxCategory` answers `400` `An active SUNAT profile is required for this feature` and writes nothing.
- `receive` rejects a negative withholding with `400` `taxWithholdingAmount must be greater than or equal to 0`, a positive withholding on a non-4ta income with `400` `taxWithholdingAmount is only allowed for fourth category income`, and a non-empty RHE number on a non-4ta income with `400` `taxDocumentNumber is only allowed for fourth category income`; all validations run before any write so the balance and `nextDueDate` stay untouched. On 4ta, a non-empty trimmed `taxDocumentNumber` stores `taxDocumentType = "RXH"` and the number; omitted/empty stores `NONE`/`null`; `taxWithholdingAmount` defaults to `0` and `0` is accepted on any regime (D2).
- Without an active SUNAT profile, `receive` keeps the pre-feature path: it creates a `NONE` `INCOME` transaction with `taxWithholdingAmount: 0` and no document, so non-null withholding/RHE is rejected by the existing 4ta-only messages before any write; `apply-tax-category` answers `400` `An active SUNAT profile is required for this feature` with no writes.
- `apply-tax-category` ignores its body, targets only `INCOME` transactions linked to the row inside the current Lima fiscal year, counts rows whose stored values actually changed, and returns `{ updated: 0 }` on a second identical call. When the stored regime is not 4ta it also sets `taxWithholdingAmount := 0` and, where `taxDocumentType = "RXH"`, changes the type to `"NONE"` and the number to `null`; other document types keep their type and number and 4ta apply touches no withholding/RHE field. Foreign or missing ids answer `404` `Recurring income not found` with no writes (D3).
- A foreign or missing id answers `404` for `GET`, `PUT`, `DELETE` and `receive`, with no row,
  balance or transaction change. A foreign `accountId` or `categoryId` answers `400` before any write.
- `categoryId` must belong to the user and be an `INCOME` category (D7); an `EXPENSE` category
  answers `400` with `Referenced category must be an income category`, on `POST` and `PUT`.
- `receive` accepts optional `receiptDate`, `receivedAmount`, `exchangeRate`, `accountId`
  (override) and `note` (default `Cobro recurrente: <name>`). When the income currency matches the
  receiving account's currency, `receivedAmount` defaults to the row `amount`; when they differ,
  `receivedAmount` (in the receiving account's currency) is required and its absence answers `400`
  with `receivedAmount is required when the account currency differs from the income currency`,
  writing nothing. The stored rate is resolved through `ResolveTransactionExchangeRateUseCase`
  using the receiving account's currency (`POST /transactions` parity): an income into a USD
  account stores the SUNAT PEN-per-USD buy rate, an income into a non-USD account stores no rate
  by default, and a caller-sent rate always wins. `isActive` is not checked, for parity with
  `POST /subscriptions/:id/pay`.
- Transaction JSON (`GET/POST/PUT /api/v1/transactions`) includes `recurringIncomeId` (`null`
  when unlinked), so a receipt can be grouped back to its recurring income row (D5).

### Accounts and the card due day (`/api/v1/accounts`)

`POST /api/v1/accounts` and `PUT /api/v1/accounts/:id` accept and return `paymentDueDay` (D11),
the day of the month (1-31) a credit card bill is due, or `null` when unset. An account created
without it returns `null`; an out-of-range value (`0`, `32`, a non-integer) answers `400` before
any write. Only `paymentDueDay` is persisted in v1; other card scheduling fields stay in Tique.

### Transaction Templates (`/api/v1/transaction-templates`)

Per-user ready-made movements (expense, income, or transfer) for Tique's fast entry. They are not schedulable: no frequencies and no reminders. All routes require a JWT and the `userId` always comes from the token; a missing or foreign template answers 404 and changes nothing.

| Method | Route                            | Description                                                                                                        |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| GET    | `/transaction-templates`         | The user's templates, ordered by recent use (`lastUsedAt` descending, never used last, then `name` ascending)      |
| POST   | `/transaction-templates`         | Create a template (`name`, `type`, `accountId`, `destinationAccountId?`, `categoryId?`, `defaultAmount?`, `note?`) |
| PUT    | `/transaction-templates/:id`     | Update a template (full body)                                                                                      |
| DELETE | `/transaction-templates/:id`     | Delete a template                                                                                                  |
| POST   | `/transaction-templates/:id/use` | Mark as used: sets `lastUsedAt` to the current time                                                                |

Rules validated in the domain (400 when broken): `type` is `EXPENSE`, `INCOME`, or `TRANSFER`; `TRANSFER` requires a `destinationAccountId` different from `accountId`; `EXPENSE`/`INCOME` carry no destination account; `defaultAmount` is optional and, when present, must be a number greater than 0; `accountId` and `categoryId` must belong to the user. Transactions are still created with `POST /transactions`.

### Leon (Warhammer 40,000) Bounded Context (`/api/v1/leon`)

Leon is a separate product with its own data inside Guilliman: its users, tokens, and routes never mix with the Lascar finance ones. All of it lives under the `/api/v1/leon` prefix and uses an isolated JWT signed with claim `app: 'LEON'`, validated by `LeonJwtAuthGuard` and `LeonRolesGuard`.

| Area        | Routes                                                                                              | Access     | Description                                                                    |
| ----------- | --------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------ |
| Auth        | `POST /leon/auth/login`                                                                             | Public     | Issues the isolated Leon token; Lascar credentials do not work here.           |
| Admin users | `GET/POST /leon/admin/users`, `PATCH /leon/admin/users/:id`, `PATCH …/:id/password`, `DELETE …/:id` | Leon ADMIN | CRUD for Leon users only.                                                      |
| Rosters     | `GET/POST /leon/rosters`, `GET/PATCH/DELETE /leon/rosters/:id`                                      | Leon JWT   | Per-user army rosters; the owner comes from the token, foreign ids answer 404. |
| Catalog     | `/leon/catalog` (see below)                                                                         | Leon JWT   | Faction packages synced from Leon's build pipeline.                            |

### Leon 11th edition catalog (`/api/v1/leon/catalog`)

Stores one catalog package per faction, produced by Leon's `build-catalog` pipeline. The API is a passthrough: it validates the package shape and keeps the whole package as JSON (`leon_catalog_factions`), while the game logic stays in Leon. Routes use the isolated Leon JWT (claim `app: 'LEON'`).

| Method | Route                        | Access     | Description                                                          |
| ------ | ---------------------------- | ---------- | -------------------------------------------------------------------- |
| GET    | `/leon/catalog`              | Leon JWT   | Index of stored factions with their metadata and `syncedAt`          |
| GET    | `/leon/catalog/factions/:id` | Leon JWT   | One faction package (`:id` is the Wahapedia faction code, e.g. `SM`) |
| POST   | `/leon/catalog/import`       | Leon ADMIN | Upsert faction packages; it never deletes factions that are missing  |

Leon's `scripts/publish-catalog.ts` uploads one faction per request and reads `LEON_API_BASE_URL`, `LEON_ADMIN_EMAIL` and `LEON_ADMIN_PASSWORD`. Create that admin with `bun run scripts/create-leon-admin.ts`.

---

## 🚀 Quick Start (Local Development)

### 1. Install dependencies

```bash
bun install
```

### 2. Start the local PostgreSQL 17 database

Inside this folder (`guilliman/`):

```bash
docker compose up -d
```

### 3. Configure Environment Variables and Apply Prisma Migrations

Create a `.env` file in `guilliman/`:

```env
DATABASE_URL="postgresql://guilliman_user:guilliman_secret@localhost:5434/guilliman_db?schema=public"
PORT=3000
JWT_SECRET="<Tique signing secret, 32+ characters; generate with: openssl rand -base64 48>"
LEON_JWT_SECRET="<Leon signing secret, 32+ characters and different from JWT_SECRET; generate with: openssl rand -base64 48>"
```

`JWT_SECRET` and `LEON_JWT_SECRET` are required and fail closed: Guilliman refuses to boot when either is missing, empty, shorter than 32 characters, or when both hold the same value. Tique and Leon each sign and verify HS256 tokens with their own secret, keeping the 7-day expiry.

Apply the Prisma migrations to PostgreSQL. Applied with versioned Prisma migrations via `scripts/migrate-startup.ts`; `0_init` is auto-baselined on the first deploy of an existing database. Use `bun run prisma:migrate:dev` for new migrations and `bun run prisma:migrate:deploy` to apply them; migration commands prefer `MIGRATION_DATABASE_URL` over `DATABASE_URL`.

```bash
bun run prisma:migrate:deploy
```

### 4. Create or Update Family Users / Administrators (CLI)

The password is **never an argument** (it would land in shell history, `ps` and CI logs). The script reads it from stdin: a hidden prompt when stdin is a terminal, or the first line of a pipe. An existing user is only updated with the explicit `--update` flag; running it again without `--update` exits non-zero and changes nothing. The same password policy (12 characters minimum, 72 UTF-8 bytes maximum) applies.

```bash
# Create a user from a hidden prompt (TTY):
bun run create:user daniel@lascar.pe --name "Daniel Colmenares" --role ADMIN

# Create or update from a pipe (`--update` required for an existing email):
printf '%s\n' "$CLAVE" | bun run create:user daniel@lascar.pe --name "Daniel Colmenares" --role ADMIN
printf '%s\n' "$CLAVE" | bun run create:user daniel@lascar.pe --update
```

Flags: `--name <nombre>` (default `Usuario` on create, kept on update), `--role ADMIN|USER` (default `USER` on create, kept on update) and `--update` (required to change the password of an existing user).

### 5. Historical Rate Migration for VES Transactions (CLI)

To assign reference exchange rates to bolívar transactions recorded earlier without one:

```bash
bun run migrate:rates
```

### 6. Run the API in Development with Portless

```bash
# Development with watch mode and portless (HTTP port 1355)
bun run start:dev
```

### 7. Run the MCP Server in Stdio Mode

```bash
bun run mcp:start
```

---

## 🧪 Tests, Quality and Build

```bash
# Run the unit test suite (Vitest)
bun run test src/mcp/
bun run test src/tax/

# Compile for production
bun run build
```

### Quality scripts (Bun 1.5 built-ins)

| Script | What it runs | Fixes files in place? |
| --- | --- | --- |
| `typecheck` | `bun check` over `tsconfig.json` (code, specs, `test/` and scripts) | No |
| `format` | `bun fmt` over `src/**/*.ts` and `test/**/*.ts` | Yes |
| `format:check` | `bun fmt --check` over the same scope | No |
| `lint` | `bun lint --no-script` over `{src,apps,libs,test}/**/*.ts` | Yes (`--fix`) |
| `lint:check` | `bun lint --no-script` over the same scope | No |

CI runs the type check (`bun run typecheck`), the format check (`bun run format:check`) and the lint check (`bun run lint:check`), so it fixes nothing in place: an unformatted file or a lint error fails the job.

Both `lint` scripts pass `--no-script` because Bun 1.5 makes `bun lint` delegate to the package's own `lint` script when one exists (which turned `lint:check` into a `--fix` run), and the flag runs the built-in linter directly. `eslint` and `typescript-eslint` stay installed because `eslint.config.mjs` loads them, and `prettier` with `@trivago/prettier-plugin-sort-imports` stays installed for the editor's Prettier extension.

---

## 🌿 Branching and Releases

Guilliman follows GitFlow with two long-lived branches: `main` (production, one tag and one GHCR image per release) and `dev` (integration).

| Work                                        | Branch from | Goes back to       | Pull request |
| ------------------------------------------- | ----------- | ------------------ | ------------ |
| Feature or ordinary fix (`feat/…`, `fix/…`) | `dev`       | `dev`              | Not required |
| Hotfix (`hotfix/…`)                         | `main`      | `main`, then `dev` | Required     |
| Release                                     | `dev`       | `main`             | Required     |

- Changes reach `main` **only** through a release PR opened from `dev`; `main` is never pushed to directly.
- The version number and the release notes come from the `[Unreleased]` section of [`CHANGELOG.md`](CHANGELOG.md): the release PR moves it under a new `## [X.Y.Z] - YYYY-MM-DD` heading.
- Merging that release PR is what publishes the GHCR image and posts the changelog to Discord.

---

## 🔐 CI/CD Supply Chain

Workflows live in [`.github/workflows/`](.github/workflows/): `ci.yml` (tests, migrations, secret scan), `release-check.yml` (release PR rules) and `release.yml` (image and GitHub Release on merge to `main`).

- **Pinned actions**: every `uses:` reference is pinned to a full commit SHA with the release tag as a trailing comment (`uses: actions/checkout@<40-hex> # v7.0.1`). Mutable major tags are never executed.
- **Least privilege**: every workflow starts from `permissions: contents: read`. Only the `release` job elevates its token (`contents: write`, `packages: write`, `pull-requests: read`, `id-token: write`), and `release-check` adds `pull-requests: read` at job level.
- **Dependabot**: [`.github/dependabot.yml`](.github/dependabot.yml) opens monthly PRs against `dev` for the `bun` ecosystem (running Bun ≥ 1.1.39 with `bun.lock`) and for `github-actions`, with `open-pull-requests-limit: 3`. Major updates (`version-update:semver-major`) are ignored for both ecosystems, so each cycle opens at most one grouped PR for `github-actions` and one grouped minor-and-patch PR for `bun`. Action bumps update the pinned SHA and its version comment together.
- **Secret scanning**: `ci.yml` runs the `gitleaks` CLI (v8.30.1, downloaded from the pinned GitHub release and verified against its SHA-256) over the PR range (`origin/<base>..HEAD`) or the pushed commit range, using [`.github/gitleaks.toml`](.github/gitleaks.toml), which allowlists `**/*.spec.ts`, `test/` fixtures and the throwaway PostgreSQL credentials of the CI service container. GitGuardian is configured with [`.gitguardian.yaml`](.gitguardian.yaml) and inline `# ggignore` markers in `ci.yml` for the same fixtures; no workflow is ignored as a whole.
- **Audit gate**: `ci.yml` runs `bun audit --audit-level=critical`, so any critical advisory fails the build while the accepted residual high/moderate advisories from upstream exact pins do not.
- **Schema drift check**: `ci.yml` replays the committed migrations into a dedicated `guilliman_shadow` database and runs `prisma migrate diff --from-migrations ./prisma/migrations --to-schema ./prisma/schema.prisma --exit-code`. The migration/migration engine database is `guilliman_ci` and the shadow database is created by a `createdb` step; Prisma rejects using the same database as both main and shadow (P3025), so the two URLs must point at distinct databases.
- **Provenance, SBOM and signature**: the release image is pushed with `provenance: mode=max` and `sbom: true`, which attaches SLSA provenance and an SBOM to the image index, and then signed keyless with `cosign` by digest (`cosign sign --yes <image>@sha256:<digest>`). Keyless signing uses the workflow OIDC identity, so no long-lived key is stored.

Verify a published image:

```bash
# Resolve the digest of a tag
DIGEST=$(docker buildx imagetools inspect ghcr.io/ragehardrack/guilliman:v0.17.0 \
  --format '{{json .Manifest.Digest}}' | tr -d '"')

# Verify the keyless signature against the release workflow identity
cosign verify \
  --certificate-identity 'https://github.com/ragehardrack/guilliman/.github/workflows/release.yml@refs/heads/main' \
  --certificate-oidc-issuer 'https://token.actions.githubusercontent.com' \
  "ghcr.io/ragehardrack/guilliman@${DIGEST}"

# Inspect the attached provenance and SBOM attestations
docker buildx imagetools inspect "ghcr.io/ragehardrack/guilliman@${DIGEST}"
```

### Container runtime

The runtime image runs as the non-root `app` user (uid/gid `10001`), never root, and listens on port `3000`. The process only reads `/app` (`dist`, `node_modules`, `prisma`, `scripts`); the writable paths are `HOME=/home/app` and `TMPDIR=/tmp`. The Lascar Compose needs no port change: the container port and internal service address stay `guilliman:3000`.

`.dockerignore` keeps `.env`, `.env.*` (except `!.env.example`), `*.pem` and `*.key` out of the build context.
