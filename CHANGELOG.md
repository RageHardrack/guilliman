# Changelog

All notable changes to this project are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **toolchain**: Bun 1.5.0 across CI, release and the container image (S1). `.github/workflows/ci.yml` and `.github/workflows/release.yml` pin `bun-version: 1.5.0` and their setup step is now named v1.5, and both `Dockerfile` stages (`builder` and `runner`) use `oven/bun:1.5-alpine`. `bun install --frozen-lockfile` keeps passing with the existing `bun.lock`.

## [0.20.0] - 2026-12-29

### Added

- **households**: Shared expenses ("Gastos compartidos") API for Tique. The new `households` module (`src/households/`, hexagonal domain/application/infrastructure) and additive migration `prisma/migrations/4_shared_expenses` add `Household`, `HouseholdMember` (unique `(householdId, userId)`, so a user may belong to several households), `HouseholdInvitation` (email normalized once, syntax-only `@IsEmail()` validation, identical `201 { id, status: 'PENDING' }` for registered and unregistered addresses with no user enumeration), `SharedBillTemplate` + `TemplateParticipant`, `SharedBill` + `SharedBillShare` and `Settlement`, the enums `HouseholdRole`, `MemberStatus`, `InvitationStatus`, `SplitMethod`, `SharedBillStatus`, `SettlementStatus` and `TransactionType.REIMBURSEMENT`, plus nullable `transactions.settlementId`. Every route is JWT-guarded and gated by the single `assertHouseholdAccess` policy (non-members get `404`, per-household scoping, members see only each other's name and email, payer-private `payerCategoryId`/`payerTransactionId` never serialized to others). Routes cover households (`GET/POST /households`, `GET/PATCH/DELETE /households/:id`, `POST/GET /households/:id/invitations`, `DELETE /households/:id/invitations/:invitationId`, `GET /households/:id/members`, `DELETE /households/:id/members/:userId`, `POST /households/:id/leave`), invitations (`GET /invitations/me`, `POST /invitations/:id/accept`, `POST /invitations/:id/decline`), templates (`GET/POST /households/:id/templates`, `PATCH/DELETE /households/:id/templates/:templateId`), bills and balances (`GET/POST /households/:id/bills` with `status`/`from`/`to` filters, `POST /households/:id/templates/:templateId/confirm-period`, `GET/PATCH /households/:id/bills/:billId`, `POST /households/:id/bills/:billId/void`, `POST/DELETE /households/:id/bills/:billId/link-payer-transaction`, `GET /households/:id/balances`) and settlements (`POST /households/:id/bills/:billId/shares/:shareId/settlements`, `POST /households/:id/bills/:billId/shares/:shareId/record-payment`, `POST /settlements/:settlementId/confirm`, `POST /settlements/:settlementId/reject`). Includes the authoritative pure `SplitCalculator` (`EQUAL`/`PERCENT`/`FIXED`/`SHARES`, half-up rounding, remainder to the payer or first participant by `userId`), the D9 amount-change and void guards, the D18 blocked household deletion (`409`), the D7 ledger (an optional confirm-time `REIMBURSEMENT` for the creditor that credits the account and nets the category, never income, and an `EXPENSE` for the debtor, both linked by `settlementId`), and D20 (`payerCategoryId` optional at creation, required only for a ledger reimbursement). Includes the L5 additions `GET /households/:id/invitations` (pending sent invitations) and a payer-only `payerCategoryId` on `PATCH /households/:id/bills/:billId`. **D19 clarification:** a cross-currency settlement with no caller-supplied `exchangeRate` always answers `400 Exchange rate could not be resolved for this settlement`, because the `ResolveTransactionExchangeRateUseCase` non-INCOME path yields no rate; callers must supply `exchangeRate` for cross-currency settlements.

### Changed

- **transactions**: `TransactionType` gains `REIMBURSEMENT` with the full consumer audit. The Prisma repository credits the account on create, reverts and re-applies on update and debits on delete; `account-balance-history` treats it as a credit; `usd-income-rate` and `ResolveTransactionExchangeRateUseCase` never apply the SUNAT buy-rate branch to it. `POST`/`PUT /transactions` and the MCP write schemas keep rejecting `REIMBURSEMENT` (`INCOME`/`EXPENSE`/`TRANSFER` only), `TransactionTemplate` excludes it, tax queries stay `INCOME`/`EXPENSE`-filtered (regression specs prove a stored row leaves the SUNAT projection and deductions unchanged), and MCP budget-audit and cash-flow totals net it from expenses, never from income. `Transaction` rows expose nullable `settlementId`.
- **monthly-plan / mcp**: `src/monthly-plan/domain/monthly-plan.ts` mirrors Tique's D13 shared-expense integration. `MonthlyPlanParams` accepts optional `sharedTemplates`, `sharedBills` and `userId`; the session user's own share is planned in their `TemplateParticipant.categoryId` and joins `planned = max(budget, subscriptions, shared share)`; a confirmed bill replaces the planned share once per period; category actual is `Σ EXPENSE − Σ REIMBURSEMENT`; and the new optional `SHARED_SHARES_EXCEED_BUDGET` warning fires only when subscriptions do not already exceed the budget. The read-only `tique_get_monthly_plan` tool now loads the token owner's active households' active shared templates and non-`VOID` shared bills and passes them as shared inputs, with transcribed parity fixtures pinning both sides (budget 800, subscriptions 700, shared share 900 → planned 900; 900 EQUAL/3 → 300).

## [0.19.0] - 2026-12-28

### Added

- **webhooks**: Idempotent Discord release announcements (self-release notice). A new additive migration `prisma/migrations/3_announced_releases` creates `announced_releases` (`id`, `repository` as `owner/repo`, `tag`, `announcedAt`, unique `(repository, tag)`), claimed through the `AnnouncedReleaseStore` port and its Prisma adapter before sending a release embed. `POST /api/v1/webhooks/github` keeps its `release`/`published` behavior for any repository, claims `payload.repository.full_name` + `release.tag_name` first, answers `200` `{"status":"ignored","reason":"already_announced"}` with no send for an already-announced release, and deletes the marker when the Discord send fails so a later delivery can publish. At startup, without delaying it, a non-blocking check fetches `GET https://api.github.com/repos/RageHardrack/guilliman/releases/latest` without a token (10 s timeout) and, when the release is not draft or prerelease, was published within the last 24 h and is not announced, sends the same `ReleaseEmbedBuilder` embed to the changelog channel through the same claim; network, HTTP, JSON and Discord errors are logged and never crash the app, and no channel means no fetch. `RELEASE_NOTICE_STARTUP_CHECK=false` disables the check (optional; enabled by default and disabled in tests); no environment variable is newly required.

## [0.18.0] - 2026-12-28

### Added

- **accounts**: Custom account order persisted in `Account.sortOrder` (`Int`, default `0`), added by the additive Prisma migration `prisma/migrations/2_account_sort_order` (existing accounts keep `0` and no row is rewritten). Every `Account` response carries `sortOrder`. `GET /accounts` orders by `sortOrder` asc, then `createdAt` desc, so existing accounts keep their current order until the first reorder. New accounts are appended with `sortOrder` = the user's highest `sortOrder` + 1, or `0` when the user has no accounts. `PUT /api/v1/accounts/order` takes `{"accountIds": string[]}`: the owner comes from the JWT, never from the body, and `accountIds` must be exactly the user's complete account set once (duplicates, missing, foreign or unknown ids answer `400` without changing any `sortOrder`). A valid request assigns `sortOrder` = index (`0..n-1`) in one transaction and answers `200` with the `Account[]` in the new order. The MCP tools that read accounts (`tique_get_net_worth_and_liquidity`, `tique_get_net_worth_history`, `tique_get_monthly_plan`) do not follow `sortOrder`; `tique_get_net_worth_history` still sorts by `name asc`.

## [0.17.0] - 2026-12-23

### Security

- **http**: `@fastify/helmet` security headers (AUTH-10, Phase 3 item T16b). Registered in `src/common/security/configure-security-headers.ts`, every API response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY` and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`. Helmet's HSTS is disabled because nginx-proxy already sends `Strict-Transport-Security: max-age=31536000`; with `SWAGGER_ENABLED=true` the docs routes receive a docs-scoped CSP so Swagger UI still renders.
- **http**: Malformed JSON answers `400` and oversized bodies answer `413` (AUTH-12, Phase 3 item T16b). A request with `Content-Type: application/json` and an invalid body answers `400` with `{"statusCode":400,"message":"Invalid JSON body","error":"Bad Request"}`; the GitHub, Twitch and Watchtower webhooks and the MCP route keep their raw or tolerant body handling. Fastify's explicit `bodyLimit` is 1 MiB for every route (MCP included), and a larger body answers `413` before the handler runs.
- **streaming**: `GET /api/v1/streaming/feed` authenticates only with `Authorization: Bearer ovft_…` (AUTH-14, Phase 3 item T16b). A `?token=` query parameter is no longer a credential: it is stripped and a request carrying only it answers `401`. The overlay proxy sends the Bearer header server-side.
- **auth**: Generic login failures and no email enumeration (AUTH-6, Phase 3 item T16a). `POST /api/v1/auth/login` answers the same `401` body (`{"statusCode":401,"message":"Credenciales inválidas.","error":"Unauthorized"}`) for an unknown email, a wrong password and an inactive account; `POST /api/v1/leon/auth/login` answers the same `401` with `Invalid credentials`. Both routes always run a bcrypt comparison, using a fixed dummy cost-12 hash when the email is unknown, so response timing does not reveal whether an account exists. `POST /api/v1/auth/register` (ADMIN-only) answers `409` with the generic `No se pudo completar el registro.` on a conflict instead of confirming the email is registered.
- **auth**: Password policy, bcrypt cost 12 and rehash on login (AUTH-7, Phase 3 item T16a). One shared policy (`src/common/password/`) enforces a minimum of 12 characters and a maximum of 72 UTF-8 bytes (the bcrypt input limit) on register, admin create user, admin reset password, Leon admin create/reset and `scripts/create-user.ts`. Rejections answer `400` with `La contraseña debe tener al menos 12 caracteres.` / `La contraseña no puede superar los 72 bytes UTF-8.` on Tique-facing routes and `Password must be at least 12 characters long.` / `Password must not exceed 72 UTF-8 bytes.` on Leon routes, and change nothing. Existing users with shorter passwords can still log in (the policy applies on set, not on login). Every new hash uses bcrypt cost 12, and a successful login rehashes a lower-cost stored hash and saves it without bumping `tokenVersion`; a failed save is logged and does not block the login.
- **exchange-rates**: `POST /api/v1/exchange-rates/sync` now requires `ADMIN` through `RolesGuard` and `@Roles(Role.ADMIN)` (AUTH-13, Phase 3 item T16a): a USER token answers `403` and no token `401`. The `GET /exchange-rates` routes are unchanged.
- **scripts**: `scripts/create-user.ts` reads the password from stdin — hidden prompt on a terminal, first line when piped — and no longer accepts it as a positional argument (AUTH-15, Phase 3 item T16a); a password passed on argv is rejected non-zero before any database connection. Updating an existing user's password requires the explicit `--update` flag, otherwise the script exits non-zero with no changes; `--name` and `--role ADMIN|USER` replace the old positional arguments, and the password policy applies.
- **admin**: Hard user delete is refused with `409` and `No se puede eliminar el usuario porque tiene datos financieros asociados. Desactívalo para retirar el acceso.` when the user owns any accounts, transactions, budgets, loans, savings goals, subscriptions, recurring incomes, categories or transaction templates (DB-9, Phase 3 item T16a); nothing is deleted and deactivation remains the way to remove access. Deleting a user with no financial rows still works.
- **webhooks**: `POST /api/v1/webhooks/github` no longer posts a Discord CI embed for workflow/check notifications triggered by Dependabot (T15). A `workflow_run`, `check_run` or `check_suite` event whose `sender`, `actor` or `triggering_actor` login is `dependabot[bot]` — including a `github-actions[bot]` run triggered by Dependabot when the payload exposes `triggering_actor` — answers `200` with `{"status":"ignored","reason":"dependabot_triggered"}`, logs the skip at debug level and sends no embed. Human workflow runs, published releases (even with a Dependabot sender) and Watchtower deployment notifications keep their previous behavior.

### Changed

- **webhooks**: Discord workflow notifications are sent only for runs on `main`; runs on `dev`, feature, hotfix and pull request branches are ignored. Release changelog embeds are unchanged.
- **ci**: Dependabot now opens at most 3 PRs per ecosystem against `dev`, on a monthly schedule, ignoring semver-major updates, with a single grouped PR for `github-actions` and a single grouped minor-and-patch PR for `bun` (T13).

### Fixed

- **ci**: The "Check schema matches migrations" job no longer fails with Prisma P3025 after the Prisma 7.10.1 bump (T14). The CI postgres service exposed a single database (`guilliman_shadow`) and both `MIGRATION_DATABASE_URL` and `SHADOW_DATABASE_URL` pointed at it; Prisma 7.10.1's schema engine rejects using the same database as the main and shadow databases. The service now creates `guilliman_ci` as the migration database, a `createdb` step creates a distinct `guilliman_shadow` database, and each URL points at its own database.

## [0.16.1] - 2026-12-23

### Security

- **ci**: CI/CD supply-chain hardening (INFRA-7, S13, Phase 2 item T8). Every third-party action in `ci.yml`, `release.yml` and `release-check.yml` is pinned to a full commit SHA with its version as a trailing comment, and every workflow starts from top-level `permissions: contents: read`; only the `release` job elevates (`contents: write`, `packages: write`, `pull-requests: read`, `id-token: write`) and `release-check` adds `pull-requests: read` at job level. New `.github/dependabot.yml` opens weekly grouped minor/patch PRs against `dev` for the `bun` ecosystem (`bun.lock`) and for `github-actions`. `ci.yml` gains a `secret-scan` job that downloads the pinned gitleaks v8.30.1 CLI release, verifies its SHA-256 and scans the PR or push commit range with `.github/gitleaks.toml` (allowlisting `**/*.spec.ts`, `test/` fixtures and the CI throwaway PostgreSQL credentials), plus a `bun audit --audit-level=critical` gate in the test job so accepted residual high/moderate advisories do not fail CI but any critical advisory does. `.gitguardian.yaml` (v2) ignores test fixtures and the CI throwaway database credentials through `ignored_paths`/`ignored_matches`, backed by inline `# ggignore` markers in `ci.yml` instead of ignoring the whole workflow. The release image is built with `provenance: mode=max` and `sbom: true` and signed keyless with cosign by digest (`cosign sign --yes <image>@<digest>`); tags, image names and the GitHub Release/Discord flow are unchanged, and the README documents how to verify the signature and attestations.
- **docker**: The runtime image now runs as the non-root `app` user (uid/gid 10001) instead of root (INFRA-5, S14, Phase 2 item T10). It listens on port `3000` and only reads `/app` (`dist`, `node_modules`, `prisma`, `scripts`), with `HOME=/home/app` and `TMPDIR=/tmp` as the writable paths, so the Lascar Compose needs no port or volume change. `.dockerignore` now excludes `.env`, `.env.*` (keeping `!.env.example`), `*.pem` and `*.key` so no local credential or key enters the build context (INFRA-4, S18). The README documents the container runtime.

## [0.16.0] - 2026-12-23

### Security

- **validation**: Guilliman now registers a global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`, with `enableImplicitConversion` off) and decorates every REST body/query DTO with `class-validator` constraints (AUTH-11, S6, Phase 1 item T4). Unknown fields and wrong field types answer `400` with the usual error envelope (`{ statusCode: 400, message: [...], error: 'Bad Request' }`) before the controller runs, while every payload Tique, Leon and the blog send today keeps working, including ignored legacy fields (account `creditLimit`/`statementClosingDay`/`monthlyInterestRate` and update `currency`, loan installment-plan fields, roster `gameSystem` on update) and nullable fields. Existing manual business validations and their Spanish/English messages stay in place. Webhooks (GitHub raw body, Twitch, Watchtower object/string bodies), the MCP HTTP JSON-RPC route, the streaming feed, the Leon catalog import and `PATCH /users/me` (no DTO typing) are untouched by the pipe and covered by HTTP tests.
- **cors**: Guilliman replaces the permissive CORS policy that echoed any origin with credentials for an allowlist read from the new `CORS_ORIGINS` environment variable (comma-separated exact origins). Allowed browser origins are echoed in `Access-Control-Allow-Origin`, other origins get none, and requests without an `Origin` header (MCP, webhooks, SSR, health) are unchanged. `Access-Control-Allow-Credentials` is no longer sent because no client uses cookies. A missing or empty variable boots with one warning and allows no cross-origin origin; an invalid entry rejects the boot.
- **auth**: Session hardening for Tique (AUTH-2, AUTH-3, AUTH-4, S8-S10, Phase 1 item T3). Tique JWTs now carry `app: 'TIQUE'` and `tv: <tokenVersion>`, and `JwtStrategy.validate()` reloads the user from PostgreSQL by `sub` on every request, answering `401` when the user is missing, inactive, the `app` claim is not `TIQUE`, or `tv` differs from `User.tokenVersion`; the request role comes from the database instead of the token. Tokens issued before this change (no `app`/`tv`) are rejected, so every user signs in once again. The 7-day expiry stays (S0a). New `POST /api/v1/auth/logout` (JWT-guarded) increments the caller's `tokenVersion` and answers `204`, ending every session of that user across all devices; the same token then answers `401`. An admin password reset, deactivation (`isActive` true→false) or role change also increments `tokenVersion`. `POST /api/v1/auth/register` now requires `ADMIN` through `RolesGuard` and `@Roles(Role.ADMIN)`, matching `/api/v1/admin/users`. Leon tokens and strategy, MCP tokens, overlay feed tokens and the webhooks are unchanged.
- **database**: Added `User.tokenVersion` (`token_version INTEGER NOT NULL DEFAULT 0`) with the hand-written additive migration `prisma/migrations/1_user_token_version/migration.sql`.
- **database**: Versioned Prisma migrations replace the startup `prisma db push` (DB-1, S12, Phase 1 item T1). `prisma/migrations/0_init/migration.sql` captures the current schema and `start:prod` now runs `scripts/migrate-startup.ts` before the application: when the database already has the application tables but no `_prisma_migrations` history (production today), the first deploy automatically marks `0_init` as applied before `prisma migrate deploy`; an empty database only runs `migrate deploy`. Any bootstrap or migration failure exits non-zero so the container does not start, and `db push` is never run. Migration commands prefer `MIGRATION_DATABASE_URL` over `DATABASE_URL`, and `prisma.config.ts` no longer carries the hard-coded fallback credentials URL: a missing URL fails with a message naming both variables, while `prisma generate`/`validate` still work without a URL. CI now fails when `schema.prisma` differs from what the migrations produce (using a `postgres:17-alpine` shadow database) or when a migration contains destructive SQL (`DROP TABLE`, `DROP COLUMN`, `ALTER COLUMN ... TYPE`, `TRUNCATE`, `DELETE FROM`) unless that migration directory has an `ALLOW_DATA_LOSS` marker. `prisma:push` is removed in favor of `prisma:migrate:dev` and `prisma:migrate:deploy`.

### Changed

- **database**: Guilliman now runs with split least-privilege PostgreSQL roles (DB-3, S11, Phase 1 item T7). `MIGRATION_DATABASE_URL` (`guilliman_migrator`, DDL owner) is required for the startup migrations and `DATABASE_URL` must carry the DML-only `guilliman_app` role; the roles are created on the host with `scripts/db/split-roles.sql` before the new image starts, and the Compose file passes both URLs and fails fast when either password is missing.

## [0.15.0] - 2026-12-23

### Security

- **webhooks**: `POST /api/v1/webhooks/watchtower` now requires the shared token sent in the `X-Watchtower-Token` header, compared with `crypto.timingSafeEqual` (length-safe) against `WATCHTOWER_WEBHOOK_SECRET` (AUTH-8, Phase 0 item 5). The route fails closed: when the variable is unset, empty or shorter than 32 characters the app still boots and logs a single warning naming the variable (never its value), while every request answers `401` with the generic body `{ statusCode: 401, message: "Unauthorized", error: "Unauthorized" }` and no Discord message is sent. An authorized request keeps the previous behavior unchanged. The error branch no longer returns `error.message` to the caller: the detail is logged server-side and the response carries the generic `dispatch_failed` message. Watchtower sends the token through shoutrrr's generic custom-header query parameter (`@X-Watchtower-Token=${WATCHTOWER_WEBHOOK_SECRET}`), and Compose passes `${WATCHTOWER_WEBHOOK_SECRET:?WATCHTOWER_WEBHOOK_SECRET is required}` to Guilliman.
- **auth**: Login rate limiting with progressive backoff on `POST /api/v1/auth/login` and `POST /api/v1/leon/auth/login` (AUTH-5, Phase 0 item 4). Each normalized email (trimmed, lowercased) allows 5 failed attempts per 15 minutes and each client IP allows 20 attempts per 15 minutes; over the limit the API answers `429` with a `Retry-After` header in seconds and the exact message `Demasiados intentos de inicio de sesión. Inténtalo de nuevo en unos minutos.` in the usual error body. The lockout grows on repeated breaches from 15 minutes to 30 minutes to a 1-hour cap, a successful login resets the email's failure counter, existing and unknown emails receive the identical `429`, and the rejected request stops before bcrypt or the database. Fastify now trusts `X-Forwarded-For` only from loopback and private/Docker-network peers (`trustProxy: ['loopback', 'uniquelocal']`), so requests behind nginx-proxy carry the real client IP while a spoofed header from a public peer is ignored. The limiter state is in memory and resets on restart, acceptable for the single container. No other route changes behavior.
- **dependencies**: Upgraded the runtime-reachable vulnerable dependencies reported by `bun audit` (DEP-1, Phase 0 item 2). `@nestjs/platform-fastify` `11.2.3` → `11.2.15`, which pulls `fastify` `5.11.3` → `5.12.10` (path-scoped middleware bypass via absolute-form request targets; authentication bypass via malformed URLs reaching encapsulated not-found handlers, request body replacement via async validation collision, request/header validation bypass); `@modelcontextprotocol/sdk` `1.30.0` → `1.32.3` (HTTP transports did not limit body size or JSON-RPC batch length on the internet-facing `POST /api/v1/mcp`); `zod` `4.5.4` → `4.6.7` (memory exhaustion on oversized constrained collections); `discord.js` `14.27.0` → `14.29.0`, which resolves `undici` `6.28.1` → `6.29.2` and `ws` `8.21.3` → `8.23.4` (EventSource and content-encodings DoS, TLS certificate validation bypass, TLS 1.2 renegotiation DoS, WebSocket pong memory exhaustion). `bun audit fix` within declared ranges then cleared the transitive advisories it could reach, plus a within-range `vitest`/`@vitest/coverage-v8` bump to `4.1.12` (dev-only `@vitest/mocker` advisories). No major version was crossed and no `overrides` were needed. `bun audit` goes from 89 advisories (3 critical, 33 high, 46 moderate, 7 low) to 10 (4 high, 6 moderate) and now exits 1 only on items blocked by exact pins inside upstream packages, all requiring a major bump of the dependent: `deepmerge-ts` and `effect` (through `prisma > @prisma/config`), `mysql2` (through `prisma`), `js-yaml` (through `@nestjs/swagger`), and `glob`/`minimatch` (through `@fastify/static`, `@nestjs/cli`, eslint, typescript-eslint and the Prettier import-sort plugin). No source change was required: `nest build` succeeds, `tsc --noEmit` output is identical to the pre-upgrade baseline, and the full suite (175 files, 1833 tests, 14 MCP files / 184 tests among them) still passes.

## [0.14.1] - 2026-12-23

### Security

- **auth**: JWT secrets now fail closed and are read through `ConfigService` instead of `process.env` at import time. `JWT_SECRET` and a distinct `LEON_JWT_SECRET` are both required, at least 32 characters long; boot throws an error naming the offending variable (never its value) when either is missing, empty, shorter than 32 characters, or equal to the other. The hard-coded development fallback literals and Leon's fallback to `JWT_SECRET` are removed. Both JWT strategies pin `algorithms: ['HS256']` for verification and both modules sign explicitly with HS256, keeping the 7-day expiry, token payload shape and Leon's `app: 'LEON'` check unchanged.

## [0.14.0] - 2026-12-22

### Added

- **recurring-incomes**: SUNAT regime on recurring income (S2, D1–D3). `RecurringIncome.taxCategory` (`NONE | FOURTH_CATEGORY_INCOME | FIFTH_CATEGORY_INCOME`, default `NONE`) is returned by `GET /recurring-incomes` and `GET /recurring-incomes/:id`. `POST /recurring-incomes` accepts optional `taxCategory`; when omitted it derives from the income category's `taxCategory` only when that value is 4ta or 5ta, else `NONE`. `PUT /recurring-incomes/:id` accepts optional `taxCategory` and leaves the stored value unchanged when omitted, even if `categoryId` changes. Any other value on `POST`/`PUT` answers `400` with `taxCategory must be one of NONE, FOURTH_CATEGORY_INCOME, FIFTH_CATEGORY_INCOME` and writes nothing. `POST /recurring-incomes/:id/receive` copies the income's `taxCategory` into the created `INCOME` transaction and accepts optional `taxWithholdingAmount` (>= 0, only for 4ta) and `taxDocumentNumber` (only for 4ta; non-empty stores `taxDocumentType = 'RXH'` and the trimmed number, omitted/empty stores `NONE`/`null`). Rejections use the exact messages `taxWithholdingAmount must be greater than or equal to 0`, `taxWithholdingAmount is only allowed for fourth category income` and `taxDocumentNumber is only allowed for fourth category income`, validate before any write, and leave the account balance and `nextDueDate` untouched. New `POST /recurring-incomes/:id/apply-tax-category` sets the stored regime on the income's linked `INCOME` transactions dated in the current Lima fiscal year, returns `{ updated: n }`, is idempotent, and when the regime is not 4ta clears `taxWithholdingAmount := 0` and converts `RXH` documents to `NONE` with `taxDocumentNumber := null` while leaving other document types untouched (S4, D3).
- **tax**: payment category, year-end forecast and SUNAT history (S3, S5, S6, D4–D11). `User.taxPaymentCategoryId` is a nullable `Category` FK with `ON DELETE SET NULL`; `GET /tax/profile/:userId` returns it as `taxPaymentCategoryId` (`null` by default), and `PATCH /tax/profile/:userId` accepts optional `taxPaymentCategoryId` (`null` unlinks, omitted leaves unchanged; a foreign or missing id answers `400` `Referenced category does not belong to the user`, a non-`EXPENSE` owned category answers `400` `Referenced category must be an expense category`). `taxProfileEnabled` is now optional on `PATCH` and stays unchanged when omitted. `GET /tax/projection/:userId` adds an additive `yearEndForecast` (`null` outside the current Lima fiscal year) with `asOf`/`fromDate`/`toDate`, expected 4ta/5ta recurring receipts converted to PEN with the stored exchange-rate table, the D10 strict `> S/ 1,500` 8% withholding suggestion, and a `projected` block computed with the same tax rules; every pre-existing projection field and the MCP fiscal tool outputs are unchanged. New `GET /tax/history/:userId?year` returns the 12 Lima months with the unchanged calendar's `status`, `statusBasis`, `dueDate`, `dueDateSource`, `dueDatePassed`, `fourthCategoryIncome`, `advanceTax` and `cashPaymentDue` plus `rheCount`, `withholdings`, the payment category subtree's `EXPENSE` payments assigned by stored period or Lima date, annual-concept payments in `annualPayments`, and `upcomingDueDates` for the current Lima year. Payments never alter the projection balance or the obligation status, no separate REST calendar route is added, and the MCP tool surface stays unchanged (D8, D9).
- **transactions**: optional `taxPaymentConcept` (`FOURTH_CATEGORY_ADVANCE | ANNUAL_REGULARIZATION | FINE | OTHER`) and `taxPaymentPeriod` on `POST`/`PUT /api/v1/transactions`, persisted and returned on reads (`null` when absent). The effective `(concept, period)` pair — merged with the stored row on `PUT` — is validated before any balance movement with the exact D6 messages: `taxPaymentPeriod requires taxPaymentConcept`, `taxPaymentPeriod must use the format YYYY-MM for FOURTH_CATEGORY_ADVANCE`, `taxPaymentPeriod must use the format YYYY for ANNUAL_REGULARIZATION` and `taxPaymentPeriod must use the format YYYY or YYYY-MM`.

### Changed

- **tax**: per-user SUNAT gating (S7, D13). Every S2–S6 behavior now applies only when the user's SUNAT profile is active (`taxProfileEnabled === true` and `taxCountry === 'PE'`, checked through the single pure helper `isSunatProfileActive` in `src/tax/domain/sunat-profile.ts`). Users without an active profile keep the pre-feature behavior: `POST /recurring-incomes` stores `taxCategory: NONE` when omitted (no category derivation), `PUT /recurring-incomes/:id` keeps the stored `taxCategory` unchanged when omitted (no derivation, stored 4ta/5ta never wiped), both accept explicit `NONE`, and any other explicit value answers `400` with `An active SUNAT profile is required for this feature` and writes nothing; `POST /recurring-incomes/:id/receive` creates a `NONE` transaction with `taxWithholdingAmount: 0` and no document (the existing 4ta-only rejection messages still reject non-null withholding/RHE before any write); `POST /recurring-incomes/:id/apply-tax-category`, `PATCH /tax/profile/:userId` with a non-null `taxPaymentCategoryId` that does not leave the profile active, and `POST`/`PUT /transactions` with a non-null `taxPaymentConcept` or `taxPaymentPeriod` answer `400` with that same message and write nothing (`null` profile category is always accepted; `PUT /transactions` rejects before any balance change). `GET /tax/projection/:userId` returns `yearEndForecast: null` with every pre-existing field unchanged, and `GET /tax/history/:userId` keeps the 12 calendar months but returns `paymentCategoryId: null`, empty `payments`/`annualPayments` and `upcomingDueDates: []` (consistent with the existing read-only tax endpoints, which still answer 200 for a disabled profile). Disabling a profile keeps every stored row unchanged (`taxPaymentCategoryId`, recurring regimes, transaction classification and receipts are never deleted), and the inactive rules govern subsequent requests. Active profiles keep all S2–S6 behavior unchanged, and a differential check against `f687e2f` confirmed every pre-existing endpoint response for an inactive user is identical except the additive fields.
- **schema**: additive Prisma schema change applied by startup `prisma db push`: `TaxPaymentConcept` enum, nullable `users.tax_payment_category_id` (`ON DELETE SET NULL`) with the existing `User`–`Category` relation named `"UserCategories"`, `recurring_incomes.tax_category` defaulted to `NONE`, and nullable `transactions.tax_payment_concept`/`transactions.tax_payment_period`. Every existing row stays valid; the only rewrite of existing rows is the user-triggered `apply-tax-category` action (D12).
- **tax**: `TaxModule` imports `ExchangeRatesModule` so the year-end forecast reads the stored rate table through `GetExchangeRatesUseCase`.

## [0.13.0] - 2026-12-16

The stream hub entries below were already in the 0.12.0 image but are recorded here because the 0.12.0 changelog missed them.

### Added

- **mcp**: the read-only tool `tique_get_monthly_plan` joins `MCP_READ_ONLY_TOOL_NAMES`, so HTTP `tools/list` now shows 11 tools and stdio serves all 13. It reads the token owner's rows for one month (`period`, any valid `YYYY-MM`, default the current month in the owner's zone; `base_currency` `USD`/`PEN`/`VES`, default `USD`, echoed as `currency`) and returns `summary` (`expectedIncome`, `actualIncome`, `fixedAndBudgeted`, `loanInstallments`, `plannedSavings`, `freeForUnforeseen`, `isDeficit`), the full `expected_income` lines (one per active recurring income with occurrences in the month; inactive rows and rows outside it produce no line) and totals-only `sections` for `category_commitments`, `loan_installments`, `card_payments` and `planned_savings`. The calculation is the pure domain port of Tique's Plan tab (`src/monthly-plan/domain`), pinned by transcribed parity fixtures: the credit-card reminder is informational and never subtracted, and a rate-less USD row converts at the server rate table (D2), unlike the raw rule of `tique_get_budget_audit`. `McpModule` imports `ExchangeRatesModule` for the rate table. No write path, REST route or schema change; the existing finance tools stay unchanged.
- **streaming**: the stream hub, Guilliman as the single owner of stream connectivity for the overlay. A provider registry stores each platform's client id, client secret and webhook secret AES-256-GCM encrypted under a versioned key id with `<platform>:<purpose>` AAD, written only through an `ADMIN` API that always answers masked and only ever shows a generated webhook secret once. The Twitch Authorization Code connect flow starts from `POST /streaming/providers/:platform/authorize` with a server-side, single-use, 10-minute `state` bound to the provider row; the callback exchanges the code, reads the user with `/validate` and stores both tokens encrypted. `POST /webhooks/twitch` verifies the EventSub HMAC-SHA256 signature over `message-id + timestamp + raw body` against the provider row's secret (constant-time, ±600 s skew, no unsigned mode), echoes a verification challenge verbatim as `text/plain`, marks a revocation `REVOKED` and reconciles once. A normalizer maps `channel.chat.message`, `channel.chat.notification` (sub, resub, gifts, raid), `channel.follow` v2, `channel.subscribe`, `channel.subscription.gift`, `channel.subscription.message`, `channel.cheer` and `channel.raid` into `ChatMessage`/`StreamAlert` with half-open emote offsets, badges, replies and bits as counts. `GET /streaming/feed` is an authenticated SSE stream (`retry:`, `event: status|chat|alert|heartbeat`, `<epoch>-<seq>` ids, `Last-Event-ID` resume from a bounded ring buffer with resync on a foreign epoch, heartbeat on feed silence, chat drop-oldest, alerts never dropped, `429` past the client cap) protected by revocable `ovft_` overlay tokens hashed at rest. `GET /streaming/status` reports per-platform state and feed counters; `GET /streaming/probe` is the public finite answer the blackbox and Uptime Kuma can measure. The Twitch subscription manager reconciles the eight EventSub types against Helix with an app access token at boot and on a schedule, and single-flight refresh rotates tokens atomically (`updateMany` on the previous ciphertext) with degraded states surfaced as `event: status` frames. Recorded EventSub fixtures and `bun run stream:webhook-replay` exercise the webhook path locally without a tunnel.
- **streaming**: a scheduled reconcile now follows a successful connect and a rotated credential, so the subscription set is recreated without waiting for the next pass.
- **streaming**: `STREAM_TWITCH_ENABLED` is wired, and the same reader already answers `STREAM_YOUTUBE_ENABLED` and `STREAM_KICK_ENABLED`. `StreamPlatformSwitch` reads `STREAM_<PLATFORM>_ENABLED` lazily through `ConfigService` and defaults to enabled, so the flag only ever switches a platform off: with `STREAM_TWITCH_ENABLED=false` Guilliman mints no app access token, runs no Helix reconcile, validates and refreshes no credential, and `POST /streaming/providers/twitch/authorize` (and the OAuth callback) answer `503 {status:'error',reason:'platform_disabled'}`. The inbound path is unchanged — a signed webhook still verifies against the stored secret and ingests, the feed keeps publishing, and `probe`/`status` keep reporting the stored state — so a local run with dummy seeded credentials no longer degrades its connection on a boot or hourly `invalid_grant`. `bun run stream:local-seed` prints the flag, `docs/guides/stream-hub-local-testing.md` documents it, and the root Compose file passes it through (default `true`).

### Changed

- **scheduling**: the single `ScheduleModule.forRoot()` host moved from `ExchangeRatesModule` to `src/app.module.ts`, and the exchange-rates module no longer imports it. Two hosts in one graph make `@nestjs/core` explore and run every `@Cron` once per host, so the app now has one registration point for the exchange-rates daily sync, the streaming credential validation and every future job; `ExchangeRatesModule` and `StreamingModule` only declare their handlers.
- **health**: `GET /api/v1/health` gains one key inside `checks`: `"streaming": "up" | "degraded" | "disabled"`, read through the hub's own probe behind a `StreamingProbe` port so the health module keeps its layering. The top-level `status` and the HTTP code still mean database liveness only, so a stream outage never flips the Uptime Kuma keyword monitor (`"status":"ok"`) or the `503` contract; `disabled` is the day-1 state (no provider, nothing connected) and an unreadable streaming state reports `degraded` instead of claiming there is no platform. `Cache-Control: no-store` is unchanged.

### Fixed

- **streaming**: the feed's first heartbeat fired after ~2× the interval when the opening status frame was slow. The silence timer is armed after the opening frames are written and tolerates 100 ms of early jitter.
- **streaming**: the feed's drain loop ignored `raw.write()`'s backpressure, so a stalled socket buffered without bound and the per-client queue never applied. The drain now waits for `drain`, which is what makes chat drop-oldest and the slow-consumer close real.
- **streaming**: two distinct identical Twitch acts (same viewer, same bits, same message, two deliveries) collapsed into one frame because the event id was a payload hash. Identity is now the delivery envelope id for payloads that carry none, and the act ledger pairs carriers with alerts one to one.
- **streaming**: `ScheduleModule.forRoot()` was imported twice (exchange rates and streaming), so every `@Cron` was explored twice; the streaming module no longer imports it.
- **streaming**: feed refusals inherited the global CORS echo. The feed's allow-list now applies to `401`/`429` as well, so a disallowed origin gets no `access-control-allow-origin`.
- **streaming**: the feed's `?token=` carrier is stripped from the request URL before the handler or any error path runs.
- **streaming**: a Helix failure during a revocation-triggered reconcile threw out of the webhook handler; it now degrades the connection, emits one `event: status` frame and answers `200 {status:'revoked'}`.
- **streaming**: `POST /streaming/providers/:platform/authorize` answers `200`, the status code the spec's registry table states, instead of the POST default.

## [0.12.0] - 2026-12-15

### Added

- **recurring-incomes**: a new hexagonal module mirroring `subscriptions` with `GET/POST /api/v1/recurring-incomes`, `GET/PUT/DELETE /api/v1/recurring-incomes/:id` and `POST /api/v1/recurring-incomes/:id/receive`. Rows carry `name`, `amount`, `isEstimated` (fixed vs manual estimate), `currency`, `frequency` (same `RecurrenceFrequency`), `customIntervalDays`, `nextDueDate`, `accountId`, optional `categoryId`, `isActive`; the owner always comes from the JWT, a `userId` in the body or query is ignored, a foreign or missing id answers `404` with no mutation, and a foreign account or category answers `400` before any write. A `categoryId` must belong to the user and be an `INCOME` category: an `EXPENSE` category answers `400` with `Referenced category must be an income category`, enforced on `POST` and `PUT`. `receive` runs in one `$transaction`: creates exactly one `INCOME` transaction linked by `Transaction.recurringIncomeId` (D5), increments the account balance, advances `nextDueDate` and returns `{ transactionId, recurringIncome }`. The transaction amount is in the receiving account's currency: `receivedAmount` defaults to the row `amount` when the income and account currencies match, and when they differ `receivedAmount` is required (absent it answers `400` with `receivedAmount is required when the account currency differs from the income currency` and writes nothing). The stored `exchangeRate` is resolved through `ResolveTransactionExchangeRateUseCase` from the receiving account's currency, with `POST /transactions` parity: a USD account income stores the SUNAT PEN-per-USD buy rate, a non-USD account stores no rate by default, and a caller-supplied rate always wins. `isActive` is not checked by `receive`, for parity with `POST /subscriptions/:id/pay`. Additive schema: the new `recurring_incomes` table plus nullable `transactions.recurring_income_id` (`ON DELETE SET NULL`, so deleting a recurring income keeps its income transactions) and nullable `accounts.payment_due_day` (D11), applied by the existing `prisma db push` at startup. The transaction JSON (`GET/POST/PUT /api/v1/transactions`) now carries `recurringIncomeId` (`null` when unlinked) so the Plan can group real income per recurring row (D5).
- **accounts**: `POST /api/v1/accounts` and `PUT /api/v1/accounts/:id` accept and return `paymentDueDay` (integer 1-31 or `null`), the credit-card due day Tique already collected but Guilliman used to drop. Out-of-range values (`0`, `32`, non-integers) answer `400` before any write, and an account created without it returns `null` (D11).
- **common**: one pure `advanceDueDate(frequency, customIntervalDays, from)` rule in `src/common/domain/recurrence.ts`, consumed by both `Subscription.calculateNextDueDate` and `RecurringIncome.calculateNextDueDate`, so the two recurring rows step identically (including `CUSTOM` falling back to 30 days); `Subscription` behavior is unchanged.

## [0.11.0] - 2026-12-07

### Added

- **tax**: `tique_get_tax_calendar` reports `NOT_REQUIRED` for a month that already ended with no filing obligation, instead of `PENDING`. The monthly `status` union becomes `'DECLARED' | 'NOT_REQUIRED' | 'PENDING'` with `statusBasis: 'RHE_RECORDED' | 'INCOME_BELOW_THRESHOLD' | null`, derived in precedence order: a recorded RHE keeps the month `DECLARED` / `RHE_RECORDED` even below the minimum (a filed month is never reported as exempt); otherwise a month whose Lima `range.endExclusive` is at or before now and whose PEN-converted 4th-category income stays at or below SUNAT's monthly filing minimum is `NOT_REQUIRED` / `INCOME_BELOW_THRESHOLD`; every other month stays `PENDING` / `null`, which is what the current and future months report. The minimum is a new year-keyed constant, `FOURTH_CATEGORY_FILING_THRESHOLD_PEN_BY_YEAR` + `fourthCategoryFilingThreshold` (`src/tax/domain/tax-rules.constant.ts`): S/ 4,010 for 2026 per Superintendencia Resolution 000390-2025/SUNAT, deliberately not derived from the UIT because 0.75 UIT would be 4,012.50, and absent for a year SUNAT published none, so no exemption is invented there. `datincorpExpectedGross` stays as it is — the PEN sum of the period's `RXH` rows, which is the expected RHE amount, not the month's total income — because the Hermes Phase F crons consume it.

### Fixed

- **tax**: RHE issuance detection reads the stored `taxDocumentType` instead of the note. `getMonthlyTaxChecklist().datincorpRheIssued`, the `RHE_ISSUANCE` checklist task and `getTaxCalendar().months[].rheRecorded` now come from one pure helper, `isRheIssued` / `isRheRow` (`src/tax/domain/rhe-issuance.ts`, Prisma-free like its sibling `ruc-digit.ts`): a period has an RHE when it holds a 4th-category income row whose `taxDocumentType` is `RXH`. Rows stored with empty notes used to report `false` although the RHEs existed; no regex, note text, document number or client name takes part, and the field names stay as they are because the MCP clients consume them. The calendar's year read now selects `taxDocumentType` and no longer selects `note`, so both surfaces answer from the same rule. `datincorpExpectedGross` is the PEN sum of the same `RXH` rows, and the RHE checklist task and the `tique_get_monthly_tax_checklist` tool description describe the RHE instead of one client.

## [0.10.0] - 2026-12-05

### Added

- **users**: per-user IANA time zone, the value the finance surfaces will bucket days and months with. `User.timezone` is a nullable `String?` with no default, added by the `prisma db push` the container already runs at startup (the repo keeps no migrations); every existing row stays `null`, which keeps today's UTC behavior until the user sets one. The pure validator `isIanaTimezone` (`src/users/domain/iana-timezone.ts`) accepts the ids `Intl.DateTimeFormat(undefined, { timeZone })` accepts and refuses an empty value, `UTC+5`-style offsets Intl rejects, a raw offset Intl would format with (`+05:00`, `-04:00`, `+0500`) because a fixed offset loses the DST rules a real zone carries, and anything longer than 64 characters. A named id that only looks like an offset (`Etc/GMT+5`) is a real IANA id and stays accepted, so every stored zone is one the calendar helpers can format with.
- **users**: self-service `PATCH /api/v1/users/me`, body `{"timezone": "<IANA id>" | null}`. The owner always comes from the JWT: there is no `:userId` in the route and any other field in the body (a `userId`, for instance) is refused instead of ignored. `null` clears the zone, an invalid zone answers `400` before anything is read or written, and success returns the same profile body as `GET /auth/me`.
- **auth**: `GET /api/v1/auth/me` returns `timezone` (`null` when unset) next to the existing profile fields. Register, login and `auth/me` now build their user payload through the single `toUserProfile` mapper, so the three routes cannot disagree about the shape.
- **common**: pure timezone-explicit calendar rules in `src/common/domain/zoned-calendar.ts`, so a finance month follows the reader's IANA zone while the SUNAT calendar stays fixed: `zonedDateKey` / `zonedMonthKey` read an instant in a given zone, `zonedMonthRange` returns that month's two local midnights as UTC instants (exact across a DST change), `zonedMonthWindow` applies `resolveMonthWindow`'s contract, six-month default and error messages in that zone, and `resolveUserTimeZone` keeps `UTC` for a user with no stored zone. `LIMA_TIME_ZONE` pins the Peruvian calendar. Every helper takes the zone as an argument and uses only `Intl`, so the process `TZ` never leaks into a finance month.

### Changed

- **tax**: every SUNAT day, month and year boundary is the fixed `America/Lima` calendar instead of the server-local one. `getMonthlyTaxChecklist` (the declared period plus its January-to-previous-month prepayments), `getTaxCalendar` (the year read, the twelve month buckets and `dueDatePassed`), `getDeductibleItems` and `calculateProjection` build their ranges with `zonedMonthRange`/`zonedDateKey` and filter them half-open (`gte`/`lt`), and `GET /tax/projection` and `GET /tax/deductibles` default to the fiscal year Lima is living. SUNAT due dates are legal Peruvian dates whoever declares them, so a row at 21:00 in Lima on October 31st is October's income and the server needs no `TZ`; nothing is migrated, only grouped differently, and every response keeps its shape.
- **mcp**: the finance month boundaries follow the acting user's IANA zone (`User.timezone`) instead of the UTC/server calendar. `tique_get_cash_flow`, `tique_get_net_worth_history`, `tique_get_budget_audit` and `tique_list_transactions` (`period`) read the token owner's zone once per call, build the read range and key the month buckets with that same zone, so no row falls outside the range that selected it; a user whose `timezone` is still `null` keeps today's UTC calendar exactly. The default window now ends in the month the user is living in: at `2026-11-01T04:30Z` a Lima user's cash flow ends in October while a Caracas user's ends in November.
- **common**: `deriveMonthEndNetWorth` takes the IANA zone its `YYYY-MM` keys are read in, so the month-end replay buckets with the same calendar its caller's window was built in; `src/common/domain/account-balance-history.ts` stays pure and `Intl`-only.

### Fixed

- **mcp**: `tique_get_budget_audit` and `tique_list_transactions` month filters are semi-open (`>=` first instant, `<` first instant of the next month) instead of `<= 23:59:59` server-local, so a row in the last fraction of a second of a month is no longer dropped, and a malformed `period` is refused with the existing `Periodo inválido "…": usa el formato YYYY-MM.` message instead of rolling over to another month (`2026-13` used to read as February 2027).
- **tax**: `GET /api/v1/tax/projection/:userId` and `GET /api/v1/tax/deductibles/:userId` bound `?year` to 2000-2100 inclusive, the same range the MCP `fiscal_year` input already enforced. A negative or absurd year used to reach the Lima range builder and answer 500; a non-integer or out-of-range value now answers 400 with a Spanish message before any read, and an omitted `year` keeps the Lima current fiscal year.

## [0.9.0] - 2026-12-04

### Added

- **mcp**: four read-only Phase D tools, all in `MCP_READ_ONLY_TOOL_NAMES`, so `tools/list` over HTTP now shows 10 tools (stdio serves all 12). Nothing is written and every read is scoped to the acting user.
  - `tique_get_cash_flow`: inputs `from_month` and `to_month` (`YYYY-MM`, both optional; the window defaults to the last 6 months ending with the current one, and a malformed or inverted window is refused before any read). Per month it reports `income`, `expense`, `net`, `savingsRate` and `topCategories` (the 10 largest expense categories, uncategorized spending grouped under `category: null`), plus a window-level `fixedMonthlyCosts`. `savingsRate` is `(income - expense) / income` rounded to 4 decimals, and `null` in a month with no income rather than a fake 0. The whole report costs 2 queries: one windowed transaction read (no per-transaction N+1) and one active-subscription read. Income and expense money uses the existing L5.2 rule, so a USD row converts with its stored PEN rate while a VES row or a rate-less USD row keeps its raw amount — the same basis `tique_get_budget_audit` reports.
  - `tique_get_recurring_payments`: no input. Returns every active `Subscription` and every `TransactionTemplate` of the token owner as `id`, `label`, `amount`, `currency`, `recurrence`, `nextExpectedDate` and `categoryId`, split into `subscriptions` and `templates` so a consumer still knows what each row is. `Subscription.frequency` maps to `recurrence` (a `CUSTOM` recurrence reads `CUSTOM_<days>D`) and `nextDueDate` to `nextExpectedDate`. `TransactionTemplate` has no recurrence and no due date in the schema, so those are `null` rather than an invented MONTHLY, and its `currency` comes from its account (L3c).
- **mcp**: `tique_get_net_worth_history` and `tique_get_tax_calendar` close Phase D.
  - `tique_get_net_worth_history`: inputs `from_month` and `to_month` (`YYYY-MM`, both optional, same window rule and defaults as `tique_get_cash_flow`). Per month it reports the end-of-month balance of every account plus `net_worth_by_currency`, consolidated with the existing net-worth rule (a credit card's positive balance is available limit, not an asset; its negative balance is debt), and the whole report costs one account read and one movement read. Tique stores no opening balance and no snapshots, so the history is derived by walking backwards from each account's current balance with the transaction repository's exact balance semantics (INCOME adds, EXPENSE subtracts, a TRANSFER subtracts its amount from the source and adds its `destinationAmount` to the destination). The response says `balance_basis: "derived_from_current_balance"`, so a consumer never mistakes a derived figure for a stored snapshot. A reconciliation is visible because it records an adjustment transaction dated the day it was made, so it lands in that month; an account's initial balance is not a transaction, so months before that account existed report its opening balance unchanged.
  - `tique_get_tax_calendar`: input `fiscal_year` (default 2026). Per month it reports the SUNAT due date of the user's RUC digit with its source, whether that date has passed, the PEN-converted 4th-category income, the 8% `advanceTax`, the `compensatedCredit` of the previous months, the `cashPaymentDue`, the `remainingTaxCredit` after that month and a filing `status`. Tique records no SUNAT declaration, so `DECLARED` means the month's RHE is recorded (`statusBasis: "RHE_RECORDED"`, S4's note-based rule) and `dueDatePassed` lets the caller flag lateness; the month fields use the checklist's own formulas, so each month equals `tique_get_monthly_tax_checklist` for that period.
- **common**: pure rules behind those tools. `deriveMonthEndNetWorth` / `balanceEffects` replay balances backwards per account and consolidate by currency. `localMonthRange` is the server-local `YYYY-MM` range the tax surfaces bucket rows with, shared by the checklist and the calendar so the two can never disagree about a month. `resolveMonthWindow` turns optional `YYYY-MM` bounds into the month list and the UTC read range, defaulting the window and refusing a malformed or inverted one. `monthlyEquivalentAmount` / `sumMonthlyCosts` / `recurrenceLabel` normalize recurrence to a monthly amount with the same factors the Tique UI already uses (`SavingsCapacityCalculatorService.normalizeSubscriptionMonthly`), so the MCP surface and the app never disagree about what a WEEKLY cost is per month; an unknown frequency stays as-is.

### Changed

- **tax**: the SUNAT monthly filing schedule moved out of `tax-rules.constant.ts` into `src/tax/domain/sunat-due-dates.ts`, keyed by fiscal year and RUC last digit instead of a single digit-3 constant. Only the verified 2026 digit-3 table is published; any other digit or year keeps the day-20 fallback the checklist already used, now reported with its source (`SUNAT_TABLE` or `GENERIC_DAY_20`). `getMonthlyTaxChecklist` reports the same `filingDueDate` it did before for every digit, and the month bucketing of both tax surfaces comes from one shared `localMonthRange` rule.

### Fixed

- **tax**: `tique_get_tax_calendar` compares each SUNAT due date against the server-local calendar day (the same day `localMonthRange` buckets the months with) instead of the UTC day. In Lima an evening on the due date is already the next UTC day, so `dueDatePassed` used to flip to `true` up to five hours before the due date had passed locally. `localDateKey` in `src/common/domain/month-window.ts` is now that day, shared by the tax surfaces.
- **mcp**: `tique_get_tax_calendar` bounds `fiscal_year` to 2000-2100 inclusive, default 2026. A negative or absurd year is refused by the input schema before the tool runs, instead of building a bogus calendar (a negative year came out as 1900).

## [0.8.0] - 2026-12-04

### Added

- **exchange-rates**: SUNAT buy rate by payment date (`GetSunatBuyRateUseCase`). `SunatRateProvider.fetchBuyRateForDay('YYYY-MM-DD')` reads the official **compra** (PEN per USD) of a specific day from `api.apis.net.pe`; a day SUNAT did not publish reuses the previous published close, walking back day by day but never more than 7 days, and resolved days are cached in memory because past rates are immutable. No schema change: the durable record stays the rate on the transaction. The latest-only `open.er-api.com` fallback is deliberately not used for a dated lookup, since it would attach today's rate to another date.
- **common**: pure USD-income rate rule (`needsSunatBuyRate` / `exchangeRateForCreate`): only an `INCOME` on a USD account with no usable rate of its own gets the official buy rate, and a rate the caller sent always wins.
- **mcp**: read-only tool `tique_list_transactions`, registered in both toolsets (HTTP read-only and stdio) and added to `MCP_READ_ONLY_TOOL_NAMES`, so `tools/list` over HTTP now shows 6 tools. Inputs: `period` (`YYYY-MM`, optional), `search_text` (optional, case-insensitive match on the transaction note), `type` (`INCOME|EXPENSE|TRANSFER`, optional) and `limit` (default 50, max 200). Every row is scoped to the token owner and reports `id`, `date`, `amount`, the account `currency`, `type`, `note`, `category`, the tax metadata (`taxCategory`, `taxDocumentType`, `taxDocumentNumber`), `exchangeRate` when set, `accountId`, and `amountPEN`.
- **common**: pure PEN-conversion helper (`toPenAmount` / `penOrRawAmount`): a PEN account's amount is already PEN; a USD amount converts with the stored PEN-per-USD `exchangeRate` rounded to 2 decimals; VES rows (whose rate is VES-per-USD) and USD rows without a rate stay unconverted.
- **tax**: per-user, per-fiscal-year `initial_tax_credits` table (unique `userId + fiscalYear`, created by `prisma db push`; the repo keeps no migrations). `bun prisma/seed.ts [email] [fiscalYear] [amount]` idempotently bootstraps the owner's carried credit (defaults: first active ADMIN, 2026, S/ 2,800).

### Changed

- **transactions**: creating a USD `INCOME` now stores SUNAT's official buy rate of the transaction date in `exchangeRate`, on both ingest paths: REST `POST /transactions` (so the Tique frontend needs no change) and the stdio `tique_create_transaction`. `tique_list_transactions` then reports that `exchangeRate` and a real `amountPEN`, and the tax math converts the income with it instead of the raw amount. VES and PEN accounts, and `EXPENSE`/`TRANSFER`, keep their previous behavior exactly. **Best effort:** when SUNAT cannot be reached the transaction is still created without a rate and a warning is logged — nothing is retried or backfilled later, so those rows need the rate set by hand. Updating a transaction never re-fetches the rate: set `exchangeRate` explicitly.
- **tax**: the monthly checklist and the fiscal settlement are derived from real transactions instead of hardcoded assumptions. The Datincorp RHE is detected only by `note` containing `datincorp` (case-insensitive) among 4th-category income — never by amount. The monthly advance is exactly 8% of the PEN-converted 4th-category income of the period (no silent `326.40` fallback), the yearly 4th-category gross in the fiscal summary is the PEN-converted sum (rows without a usable conversion keep their raw amount), and the available credit comes from `initial_tax_credits` (no row means no credit). The reported `rucLastDigit` now derives from `User.taxRuc`: the 2026 digit-3 SUNAT calendar applies only to that digit; any other digit or a missing RUC keeps the day-20 fallback. `getBudgetAudit.total_income` counts PEN-converted income the same way (L5.2); expense columns are untouched.

### Removed

- **tax** (breaking for MCP consumers): the global constants `DATINCORP_MONTHLY_GROSS`, `DATINCORP_MONTHLY_ADVANCE_TAX`, `INITIAL_TAX_CREDIT_2026` and `RUC_LAST_DIGIT`. `datincorpExpectedGross` in the checklist is now the PEN gross of the detected RHE rows (0 when none), and `rucLastDigit` can be `null`.

## [0.7.0] - 2026-12-02

### Added

- **health**: public `GET /api/v1/health` for uptime monitors. It answers `200 {"status":"ok","checks":{"database":"up"}}` when PostgreSQL answers `SELECT 1`, and `503 {"status":"error","checks":{"database":"down"}}` when the query fails or takes longer than 2 seconds. The response is never cached and never includes error details.

### Fixed

- **mcp**: revoking a token that is already revoked keeps its original `revokedAt`. The owner still gets the same `200 {"success":true}` answer as the first revoke, and a foreign or missing token still answers `404` with no row written.
- **mcp**: `GET` and `DELETE /api/v1/mcp` answer `405` with `Allow: POST` even when the client sends `Content-Type: application/json` with an empty body. The bodiless methods of that route are no longer handed to a JSON body parser, so the answer comes from the route itself; every other route keeps the status it gave an empty JSON body before.

## [0.6.0] - 2026-11-20

### Added

- **mcp**: revocable MCP access tokens (`gmcp_` prefix, high entropy, shown once at creation; only their SHA-256 hash is stored). An authenticated `ADMIN` manages them with `POST /api/v1/mcp/tokens`, `GET /api/v1/mcp/tokens`, and `DELETE /api/v1/mcp/tokens/:id`; the list never exposes the value or the hash, and revoking a foreign or missing token answers `404` and changes nothing. The new `mcp_tokens` table is created on deploy by `prisma db push` in `start:prod`; there are no migrations to run.
- **mcp**: stateless Streamable HTTP endpoint `POST /api/v1/mcp`, authenticated only with `Authorization: Bearer <MCP token>`. Each request gets a fresh server bound to the token's owner; `GET` and `DELETE` answer `405` with `Allow: POST`.

### Fixed

- **mcp**: a valid MCP token keeps working when recording its last use fails, and creating a token with a `null` body answers `400` instead of `500`.
- **mcp**: `bun run mcp:start` loads again; it crashed at startup with `Export named 'WatchtowerWebhookPayload' not found` because the webhook controller imported an interface as a value.
- **webhooks**: the GitHub signature is verified over the exact bytes GitHub sent. The JSON body parser now keeps the raw body, so a payload whose bytes differ from its re-serialized JSON (for example `1.0` or `<` escapes) is no longer rejected with 401.
- **webhooks**: a missing `GITHUB_WEBHOOK_SECRET` now rejects GitHub webhooks with 401 in every environment, not only when `NODE_ENV=production`. Local development can skip verification only with `GITHUB_WEBHOOK_ALLOW_UNSIGNED=true`, which production ignores.
- **tax**: the monthly checklist rejects a period that is not `YYYY-MM` with a 400 error, instead of silently falling back to January 2026 and reporting a malformed due date such as `2026-undefined-20`.
- **categories**: category API responses always include `taxCategory` and `taxDeductionType`, defaulting to `NONE` like the entity getters, instead of omitting them when unset.

### Changed

- **ci**: unit tests run with `test:cov`, so a pull request that drops coverage below the thresholds in `vitest.config.ts` (80/70/80/80) now fails CI.
- **tests**: branch coverage rises from 66.37% to 71.4% with behavior tests for the GitHub webhook signature guard, the SUNAT tax service, and the transaction and category entities.
- **tests**: the tax service tests pin the Prisma query arguments (user, tax category, date windows, order) and the exact tax profile returned after an update, so a query that loses its `userId` filter or a response that leaks user fields fails the suite.
- **mcp**: remote MCP access is now read-only and acts as the token's owner. The HTTP route exposes only `tique_get_fiscal_summary`, `tique_get_monthly_tax_checklist`, `tique_simulate_tax_scenario`, `tique_get_net_worth_and_liquidity`, and `tique_get_budget_audit`; the write tools are stdio-only, and the MCP user never comes from `MCP_USER_ID`, `MCP_USER_EMAIL`, or the first active `ADMIN`. A revoked, malformed, or unknown token, or an owner that is no longer an active `ADMIN`, answers `401`.

### Removed

- **mcp** (breaking): the SSE transport is gone — `GET /api/v1/mcp/sse` and `POST /api/v1/mcp/messages` are removed, replaced by the Streamable HTTP route `POST /api/v1/mcp` with an MCP access token. Clients still pointing at the SSE endpoints must be reconfigured.

## [0.5.2] - 2026-11-13

### Added

- **docs**: startup log line stating whether Swagger is enabled, so a rejected `SWAGGER_ENABLED` value is visible in the container logs.
- **tests**: route-level tests boot a minimal Fastify app and assert that `/api/v1/docs` and `/api/v1/docs-json` answer `404` unless `SWAGGER_ENABLED=true`, so removing the guard now fails the suite.

## [0.5.1] - 2026-11-12

### Security

- **docs**: Swagger UI (`/api/v1/docs`) and the OpenAPI JSON (`/api/v1/docs-json`) are served only when `SWAGGER_ENABLED=true`, so production no longer exposes the endpoint map. Local `start` scripts enable it.

### Changed

- **loans, accounts**: `userId` in the create-loan and create-account bodies is documented as optional and deprecated. The owner always comes from the token; the field was already ignored and is still accepted for compatibility.

## [0.5.0] - 2026-11-06

### Added

- **leon**: 11th edition catalog API, one stored package per faction with an index, a per-faction read, and an admin-only import that never deletes missing factions.

### Changed

- **discord**: release announcements are published in Spanish, using the `## Resumen (ES)` section of the release notes when present.
- **webhooks**: Watchtower notifications skip empty deployment sessions and detect failures precisely, so quiet deployments no longer post noise to Discord.
- **ci**: releases are published from the CHANGELOG when a release PR from `dev` merges into `main`.
- **docs**: README and CHANGELOG are now in English.

## [0.4.2] - 2026-11-06

### Fixed

- **goals**: A savings goal's target date is now cleared when the update sends it as null.

## [0.4.1] - 2026-11-06

### Fixed

- **accounts**: Every route resolves the owner from the JWT, so one user can no longer read or write another user's accounts.
- **transactions**: Every route is scoped to the token user.
- **budgets**: Every route is scoped to the token user.
- **categories**: Every route is scoped to the token user.
- **subscriptions**: Every route is scoped to the token user.
- **goals**: Both the goal and any referenced account are ownership-checked on every route.
- **loans**: Every route is scoped to the token user, and a payment that is missing or belongs to another user now answers the same 404.
- **tax**: Requests naming a `userId` other than the token user's are rejected.

## [0.4.0] - 2026-11-06

### Added

- **leon**: Isolated wargaming bounded context with its own JWT auth (`app: 'LEON'`), admin user management, and per-user army rosters.
- **transaction-templates**: Per-user expense, income, and transfer templates for fast entry in Tique, ordered by most recently used.

### Fixed

- **leon**: Decorator metadata now uses type-only imports so the build stays clean.

## [0.3.1] - 2026-09-26

### Changed

- **docs**: README carries the Built with Gentle-AI badge.

## [0.3.0] - 2026-09-24

### Added

- **webhooks**: Releases can be published to a dedicated Discord changelog channel (`DISCORD_CHANGELOG_CHANNEL_ID`), falling back to the notifications channel when it is not configured.

## [0.2.0] - 2026-09-17

### Added

- **subscriptions**: Payments can be recorded in a different currency than the subscription, with a custom exchange rate and the actual debited amount.

## [0.1.0] - 2026-09-17

### Added

- **server**: Guilliman backend service initialized with NestJS, Fastify, Prisma and a CI/CD pipeline publishing a GHCR image.
- **mcp**: Tique MCP server exposing financial and tax tools over stdio and SSE, restricted to active ADMIN users.
- **exchange-rates**: Official SUNAT (USD→PEN) and BCV (USD→VES) rate sync on a daily 8pm Caracas cron.
- **transactions**: Multi-currency transfers with exact balance recalculation, and a script to backfill historical VES rates on past transactions.
- **categories**: `budgetGroup` classification for income and expense categories.
- **goals**: Priority level on savings goals.
- **accounts**: Account currency is immutable after creation.
- **blog**: Multilanguage support through the Notion Languages relation and translated slugs.
- **webhooks**: Watchtower deployment webhook with Discord embed notifications.
- **discord**: Discord bot for GitHub Actions workflow-run notifications, a release webhook handler, and changelog embeds.

### Fixed

- **server**: Fastify accepts JSON, text, and urlencoded webhook payloads without duplicate parser registrations.
- **webhooks**: Removed a redundant status from the Watchtower status union.
- **transactions**: Account balances revert safely when a transaction is deleted.
- **build**: Production entrypoint points to `dist/src/main.js` and the runner image copies `prisma.config.ts` for `db push`.
- **prisma**: Datasource URL declared in `schema.prisma` so the container runtime can connect.
- **ci**: Initial version resolution works when the repository has no tags, and the GHCR image is named `guilliman`.
