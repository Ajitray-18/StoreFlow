# StoreFlow 1.0.0 — release verification

**Result: local release passed; ready for deployment setup.** No cloud account was connected or changed.

## Verified on 30 December 2026

| Suite | Result |
|---|---|
| JavaScript domain tests | 19/19 passed |
| Java 21 / Spring Boot 3.5.8 JUnit | 11/11 passed (includes two local mock HTTP email transport tests) |
| Desktop/mobile frontend browser | 9/9 workflow groups passed |
| Actual running Spring Boot REST API | 6/6 workflow groups passed |
| Actual running server authentication browser | 3/3 workflow groups passed |
| Runnable JAR | ZIP integrity verified; launched in embedded Tomcat with H2; health returned OK; bundled scanner asset served unchanged |
| Source configuration | JavaScript syntax, Maven POM XML and Render free-plan YAML/secret fields checked |

### Tested workflows

- Account registration, pending verification, wrong-code rejection, email verification with local-only OTP, sign in, password reset and old-session invalidation.
- Separate stores and unauthorized-access rejection; roles, cost redaction, cashier receipt scoping, revocation and audit records.
- Product CRUD, search, low-stock alerts, barcode/QR decode from generated image, barcode-assisted checkout, receipt, stock deduction, negative-stock rejection and persistence through reload.
- Server-priced sales and weighted-average purchase costing; duplicate transaction and overselling prevention, idempotence, append-only history and optimistic concurrent updates.
- Suppliers, purchases, stock ledger, customer records, linked sales, expenses and expense voiding, reports, CSV exports, JSON backup restoration, overwrite prevention.
- Desktop/mobile navigation, dark mode, no observed JavaScript exceptions, no mobile page overflow in tested viewport.
- Real authenticated browser registration, verification, product, barcode sale, receipt and reload; branch creation/switching; logout and recovery.
- HTTPS provider request contract tested against local mock HTTP server: request method/key/body and non-success response handling. No real email sent. QR fallback decoded a generated QR PNG without a physical camera.

## How this run was performed

The source was compiled by the actual Java 21 JDK using the resolved Spring Boot 3.5.8 runtime and test dependency JARs. JUnit Platform ran all 11 tests, and a runnable Spring Boot application archive was assembled with the standard Spring Boot loader and nested dependencies. The release archive was launched using `java -jar`. Playwright/Chromium used both the static dev server and the real boot application over loopback HTTP, with a fresh in-memory H2 database. The Node HTTP suite targeted only the local dev service.

The regular Maven clean verify pipeline was not completed in this workspace because dependency/plugin downloads were unreliable. The source is configured for standard Maven, but the CI build is a required next gate. Docker is not installed in the workspace: the Dockerfile has been prepared, not locally built. No dependency or security audit against a public deployment has been completed.

## Pending deployment checks

- Confirm the new GitHub account and clean build in CI; verify the Render Docker build.
- Confirm an eligible free web service, separate persistent MySQL-compatible database and approved HTTPS email sender/provider. Provision no paid resources.
- Validate remote database TLS, schema initialization/compatibility, and persistence across a real cloud restart.
- Test real registration and recovery email delivery, access controls and production startup with secret configuration.
- Confirm camera permissions and actual device/scanner behavior.
- Check free-host cold-start/wake-up behavior and public HTTPS health.

This report distinguishes local test evidence from cloud readiness; it does not certify production uptime, security or accounting compliance.

## Gmail relay follow-up

The initial release above is the historical local test evidence. The GitHub CI runner was subsequently pinned to Ubuntu 24.04 and all checks passed. The Gmail relay update adds seven locally passed Node mock tests (signature, replay, expiry, sender, single recipient, quota and provider failure), two Java tests for the signing contract and input validation, and a new GitHub CI run. Live Gmail delivery still requires authorized Apps Script deployment and secrets.
