# StoreFlow 3.0 — serverless migration candidate

This branch is a parallel migration, not a production cutover. The Spring Boot backend remains unchanged. The existing Vercel frontend can be built against the old Render API until the serverless flag is explicitly enabled.

## What is implemented

- Vercel Node.js 22 function under `frontend/api/index.js` with same-origin API routing and the existing static frontend.
- Existing StoreFlow SQL table names, account IDs, PBKDF2-HMAC-SHA256 (600,000 rounds, 256-bit) password hashes, bearer session tokens, email verification, password reset and store data format.
- Same store access roles, inventory revision checks, transaction receipts, refunds, stock movements, staff management, shifts and audit logs.
- Persistent SQL-backed rate limits instead of in-memory counters. Production never returns local development OTPs.
- TLS certificate/hostname verification enabled for MySQL; no credentials are committed. The frontend output contains neither database configuration nor email secrets.

## Verified locally

Use Node.js 22.13+ or a current Node.js 24 release. In two terminals:

```sh
node tests/serverless-local.cjs
node tests/api.cjs
node tests/serverless-smoke.cjs
node --test tests/domain.test.cjs
```

The local test harness uses a disposable in-memory SQLite database, with a minimal SQL dialect adapter, only on loopback. It is never deployed; this is not proof of compatibility with the live MySQL/TiDB database. The existing API suite passed all six groups and the domain suite passed 20 tests. Additional smoke tests cover returns, session revocation, shifts, OTP lockout, and password-hash compatibility.

## Safe Vercel preview and production sequence

1. Back up the original StoreFlow database and verify that the backup can be restored. Keep it separate from CampusHub.
2. Create a separate test database using the existing StoreFlow schema and the additive `backend/src/main/resources/serverless-rate-limit.sql` table. Use synthetic accounts and data only. Configure network access and a dedicated least-privilege database user; do not open a database broadly just to make a preview work.
3. In **StoreFlow's Vercel project**, configure preview environment variables on this branch through Vercel Settings. Use a protected preview for testing. Use the actual provider dashboard for secrets; never post them in chat or commit them. This branch's frontend build uses the original behavior unless `STOREFLOW_SERVERLESS=1` is set.
4. Configure preview DB/OTP values using the test database and an authorized test email setup. Verify real SQL/TLS, login, OTP, reset, role isolation, receipt creation/return, concurrent revisions, and logout. Review Vercel build and runtime logs. Check anonymous API error responses; health must return HTTP 200.
5. Before production cutover, apply the additive rate-limit table to the backed-up original database. Configure production environment variables and database network access. Preserve the original OTP secret and mail relay configuration if existing codes must remain valid. Verify original password hashes and a controlled test account on the actual data backend, without exposing real user data.
6. Stage and verify the production release; promote only after the checks pass. Confirm the existing Vercel production URL and browser login. The previous Render deployment can be retained for rollback. Do not remove it or delete data without separate confirmation.

## Vercel environment variables

| Key | Purpose |
|---|---|
| STOREFLOW_SERVERLESS | `1` (only for the tested environment) |
| DB_URL | existing TLS-verified JDBC MySQL URL, e.g. `jdbc:mysql://HOST:4000/storeflow?sslMode=VERIFY_IDENTITY` |
| DB_USER | StoreFlow database username (not CampusHub) |
| DB_PASSWORD | secret database password |
| DB_CA | optional trusted CA PEM if required by the database provider |
| OTP_SECRET | original high-entropy OTP secret |
| MAIL_FROM | dedicated verified sender |
| MAIL_MODE | `google-script` or `https` |
| MAIL_SCRIPT_URL | original project-owned Apps Script HTTPS execution URL (google-script mode) |
| MAIL_SCRIPT_SECRET | original relay HMAC secret (google-script mode) |
| EMAIL_API_KEY | secret (alternative HTTPS provider only) |

The current production API credentials have not been copied into Vercel. A deployment with missing database configuration intentionally responds with 503 rather than silently falling back to demo or anonymous data. A preview build may succeed while its API remains unavailable. No real database or email migration was performed by local tests. Serverless cold starts, database connectivity and free-tier quotas can still affect availability. Retain the existing Java project and the original backend during the migration.
