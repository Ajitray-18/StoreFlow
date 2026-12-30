# StoreFlow 2.0 — workspace usability update

**Live demo:** [StoreFlow on Vercel](https://storeflow-vert.vercel.app)

An independent, full-stack retail management portfolio project. Its architecture follows the Java + JavaScript + SQL workflow used in CampusHub, but its project files, users and future deployment will be separate. No paid API is required for local use.

## Features

- Dashboard: revenue, inventory value, low-stock items, operating results and recent sales.
- Products: create, edit, search, category and stock filters, SKU/barcode uniqueness, reorder thresholds, stock adjustment reasons, CSV import (validated as one batch), template and export.
- Sales and billing: multi-item checkout, price and stock verification on the server, idempotent transaction IDs, customer links, receipt printing and PDF through the browser.
- Supplier management: contacts, search, archive/reactivate, purchase invoices and duplicate prevention.
- Purchases: multi-product stock receipts and weighted-average cost rounded to the nearest paise.
- Customers: directory, contact details, purchase history, archive/reactivate.
- Expenses: category, amount, date, expense voiding and net operating result.
- Analytics: historical revenue, gross profit, expenses and a simple seven-day historical baseline projection (not AI predictions).
- Inventory stock ledger and transaction history, with no negative stock and append-only recorded source records.
- Authentication: hashed passwords, email verification, resend cooldown, expiry and attempt limits, password reset and revocation of old sessions. Local-only development OTPs are never returned in production.
- Multiple stores and roles: owner, manager and cashier; independent store data, server-authorized membership and revocation, cashier receipt scoping and cost redaction, audit trail.
- Barcode/QR input: manual lookup, keyboard-wedge scanners and compatible camera scanning with native BarcodeDetector or bundled ZXing fallback.
- Responsive dashboard, dark theme, PWA app-shell caching, low-stock alerts, manually saved offline sale draft and explicit review before online submission, JSON backup and restore into an empty store.
- Docker and Render Blueprint, GitHub CI for Java and browser tests.

All monetary values are stored as integer paise. Stock, sales, supplier purchases and workspace revisions are validated by the server, not trusted from the browser. This is a small-store MVP, not a certified accounting or GST invoicing system.

## Workspace 2.0 features
- Sticky header and global search, keyboard shortcuts, first-store onboarding, dashboard visibility preferences, help, and English/Hindi navigation (forms and error messages remain English).
- Discount and payment-method records, full returns with optional restocking, immutable source receipts, and net revenue/gross result after refunds. No payment processing or money transfer.
- Product-level batch reference, nearest expiry and shelf location, restock suggestions, and stock adjustment reasons. This is not multi-lot inventory allocation.
- Receipt contact details and footer, on-screen stock/expiry/daily sales reminders, monthly sales insights, active account sessions with revocation, role-scoped shift tracking. Sessions are identified without exposing credentials; email OTP transport stays unchanged.
- Branded waiting message, elapsed time, and quicker health check retries only on active demand; free backend cold-start time remains controlled by the host.
- Existing manager/cashier roles remain fixed. No background notification scheduler or paid services added.

## Fast local run (Windows, Mac, Linux)

Install a Java 21 or newer **JDK** and check `java -version`. Run the supplied standalone release JAR from the directory where you want its local database:

```powershell
java -jar StoreFlow-1.0.0.jar
```

Open http://localhost:8080. Register with a test email and use the displayed local-only code. This local server listens on 127.0.0.1 and creates `data/storeflow.mv.db` on disk; it needs no external account or email service. Stop with Ctrl+C. Keep the data directory private and back it up safely. This executable is for local review; deploy the source archive using the normal Maven/Docker workflow below.

To preview just the frontend, run `python -m http.server 8765 --bind 127.0.0.1 --directory frontend` from the source project directory and open http://localhost:8765. That standalone demo uses browser-local sample data, not secure server accounts. Use the JAR to test the complete backend.

## Build from source

Requirements: Java 21, Maven 3.9+, Node.js 22+ for frontend tests.

```powershell
mvn -B -f backend/pom.xml clean verify
java -jar backend/target/storeflow-1.0.0.jar
```

Frontend resources and third-party notices are packaged into the Spring Boot JAR. To run via IntelliJ, open backend/pom.xml as a Maven project and run StoreFlowApplication. The app uses `./data` relative to the launch directory.

## Project layout

```
StoreFlow/
  frontend/                     HTML, CSS, JS domain/operations/UI, PWA, ZXing
  backend/
    pom.xml                     Spring Boot 3.5.8, Java 21
    src/main/java/com/storeflow/  auth, store/RBAC, transaction and REST logic
    src/main/resources/          schema and local/production configuration
    src/test/java/               Java integration/unit tests
  integrations/google-mail/     dedicated Gmail OTP relay and setup
  licenses/                     bundled ZXing dependency license notices
  tests/                        JS unit, API, desktop/mobile and auth browser tests
  .github/workflows/ci.yml        clean build, browser and authenticated API CI
  Dockerfile
  render.yaml
  TEST_REPORT.md
```

Data is stored in a relational account, session, verification, membership and audit schema, plus a versioned JSON snapshot per store. This choice keeps the MVP's local-to-cloud data structure simple, with compare-and-swap revisions and validated server operations. It is not a fully normalized transactional inventory schema; larger deployments should migrate transaction records into normalized, indexed relational tables.

## Deployment handoff — no account connections yet

Use a separate GitHub repository and Render account only after the owner approves the new connections. No existing CampusHub repository, database or account should be reused. Source code includes no real credentials.

The chosen topology is **one Render web service** serving both frontend and backend, a separate persistent MySQL-compatible SQL database (e.g. TiDB if an eligible free plan is available), and HTTPS transactional email from a dedicated Gmail account. No Vercel instance is necessary. This avoids cross-origin configuration and duplicate hosting.

1. Create an authorized new GitHub repository and upload the contents of the StoreFlow directory, including the hidden .github folder and render.yaml. Confirm CI completes the standard Maven build.
2. Provision a separate SQL database under an approved eligible free allowance. Configure a database user scoped to this project, with schema creation permissions for initial startup. Never use the CampusHub database or send secrets in chat. Production uses a TLS certificate-verified JDBC URL, for example `jdbc:mysql://YOUR_HOST:4000/storeflow?sslMode=VERIFY_IDENTITY` (adapt host/port with the verified provider instructions).
3. Configure an authorized transactional email provider with sender verification. The default Render implementation uses a project-owned Google Apps Script MailApp relay with signed, narrowly scoped OTP requests. See integrations/google-mail/README.md. Brevo-compatible HTTPS API support remains available as an optional configuration. Only enable a provider if its account terms, sender requirements and free limits are suitable. Standard SMTP is not viable on Render free services; their outbound SMTP ports are blocked. Production's optional SMTP mode is included only for hosting where it is permitted.
4. Deploy the repository's Render Blueprint. It explicitly requests the free web plan. Stop if the dashboard proposes any paid resource. Choose environment values in the provider dashboards or secret settings, not the source repository.
5. Verify the deployed health endpoint, complete real email delivery and password reset tests, test multi-store/cashier isolation and actual database persistence across a restart. Use synthetic data only until these checks pass. Then share the public URL if desired.

Environment variables for Render:
| Variable | Value / purpose |
|---|---|
| SPRING_PROFILES_ACTIVE | prod (set in Blueprint) |
| DB_URL | project-specific TLS-verified JDBC URL |
| DB_USER | dedicated database username |
| DB_PASSWORD | secret database password |
| OTP_SECRET | generated private secret, at least 32 characters (Blueprint generateValue) |
| MAIL_SCRIPT_URL | dedicated Apps Script web app HTTPS /exec URL |
| MAIL_SCRIPT_SECRET | private 64-hex shared HMAC secret, same in Apps Script properties |
| MAIL_FROM | verified project sender address |
| MAIL_MODE | google-script (Blueprint default) |
| PORT | injected by Render |

The production profile binds on 0.0.0.0, requires real email configuration and refuses development OTP mode. Optional MAIL_MODE=https uses the existing Brevo-compatible EMAIL_API_KEY path. For other hosts only, optional MAIL_MODE=smtp enables MAIL_HOST, MAIL_PORT, MAIL_USER, MAIL_PASSWORD, MAIL_FROM with mandatory STARTTLS and server identity checks.

The database schema is created on startup using `CREATE TABLE IF NOT EXISTS`. Use a fresh, project-specific database. Actual compatibility with the chosen remote database, email sender verification, free quotas and deployment health must be tested when the new accounts are available.

Render's free API service can sleep/cold-start. Use a separate free static site as the public entry point so StoreFlow's own sign-in or registration view loads immediately and displays connection progress while the backend wakes. This does not keep the API awake or remove its startup delay. Existing direct API-host URLs can still display Render's wake-up page. Static sites use included build and bandwidth quotas; do not enable paid upgrades or automatic overage billing.

**Static frontend deployment:** create a Render Static Site from the same repository, root directory `frontend`, build command `node build-static.cjs`, publish directory `dist`, environment `STOREFLOW_API_ORIGIN` = the API's public HTTPS origin. On the API service add `FRONTEND_ORIGIN` = the actual static site's public HTTPS origin, then redeploy. CORS accepts only that origin without cookies; bearer-token authentication and OTP checks remain enforced. The static build includes only public assets and a public API URL, never database or email secrets. Share the static site URL with visitors.

## Tests

```powershell
npm install --no-audit --no-fund
npx playwright install chromium
npm test
mvn -B -f backend/pom.xml clean verify
```

For the local frontend browser suite start the Python server above in a second terminal and run `npm run test:browser`. For authenticated suites start the Spring Boot JAR with fresh **in-memory** local DB on a separate port:

```powershell
java -jar backend/target/storeflow-1.0.0.jar --server.port=18766 "--spring.datasource.url=jdbc:h2:mem:ci;MODE=MySQL;DB_CLOSE_DELAY=-1"
```

In a separate terminal run `node tests/api.cjs` and `node tests/server-browser.cjs`. Tests refuse non-local API URLs. See TEST_REPORT.md for the verified local results and external checks still pending.

## Scope and limitations

- Local development OTPs are for loopback testing only; real email delivery awaits permitted provider setup.
- The app's historical revenue projection is a simple baseline, not ML.
- CSV is spreadsheet-compatible; no native XLSX generator. Print-to-PDF produces receipts, not GST-certified invoices.
- Camera support requires HTTPS or localhost, permission and a compatible device. QR decoding was tested from a generated image; physical camera and hardware scanners have not been tested.
- Offline mode caches only the app shell and optionally a user-selected sale draft. It cannot commit inventory transactions offline. Review/re-submit when the server returns; protect drafts on shared devices.
- Browser demo data is not server data unless explicitly exported and restored into an empty store. Do not use real customer details in demo mode.
- The bundled ZXing browser library (0.1.5) and its dependencies are distributed with license notices in licenses/. No external CDN is required for barcode scanning.

## References

- Render outbound connection limits: https://render.com/docs/outbound-connections
- Render web services: https://render.com/docs/web-services
- HTTPS transactional email contract: https://developers.brevo.com/reference/send-transac-email
