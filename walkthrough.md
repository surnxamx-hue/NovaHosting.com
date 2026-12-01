# Security Summary

**Reviewed Files**: 29
**Issues Resolved**: 15

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Static 2FA Recovery Code | `src/server/routes.ts` | 753 | Login accepted a static recovery code (`246810`) across accounts and exposed it in the sign-in hint. | High | Fixed | Replaced with six per-user hashed single-use recovery codes stored in `two_factor_recovery_codes` and invalidated upon use; removed the UI hint. |
| Symlink Escape in File Manager | `src/lib/security.ts` | 30 | Canonical path checking did not inspect intermediate symbolic links on disk inside tenant directories. | High | Fixed | Added per-segment `fs.lstatSync().isSymbolicLink()` and `fs.realpathSync()` boundary verification in both Node.js and PHP `SecurityService`. |
| Unverified Backup Restore | `src/server/routes.ts` | 2716 | Backup archives could be restored without re-verifying the stored SHA-256 checksum or inspecting ZIP entries for unsafe paths. | High | Fixed | Recomputes SHA-256 digest using constant-time comparison and validates all ZIP archive entries prior to restoring files or SQL dumps. |
| Node Agent Replay Vulnerability | `src/server/routes.ts` | 3202 | Signed heartbeats inside the 5-minute timestamp window could be replayed repeatedly. | Medium | Fixed | Added `agent_nonces` replay tracking in Control Plane and nonce tracking in PHP `agent.php`, rejecting duplicate nonces with HTTP `401`. |
| Unsigned Payment State Transitions | `src/server/routes.ts` | 2960 | Billing webhook lacked HMAC signature verification and idempotent event deduplication. | High | Fixed | Added `verifyBillingWebhookSignature()` and `payment_webhook_events` deduplication in both Express and PHP `BillingService`. |
| Admin Bundle Export Access | `src/server/routes.ts` | 4125 | Public download link pointed to `/api/admin/export-php-bundle`, conflating privileged admin export with public template distribution, and could include local runtime files if present. | Medium | Fixed | Protected `/api/admin/export-php-bundle` behind admin RBAC, separated `/api/public/php-bundle`, and excluded `.env` and `storage/` from ZIP exports. |
| Cross-Origin State-Changing Requests | `server.ts`, `nova-hosting/public/index.php` | 22 / 100 | State-changing `POST`/`PATCH`/`DELETE` requests were accepted without validating `Origin` against `Host`. | Medium | Fixed | Enforced strict `Origin` validation on non-GET `/api/*` requests in both Node.js and PHP front controllers. |
| Unchecked External Domain Activation | `src/server/routes.ts` | 1533 | External domains could be activated or issued SSL without live DNS ownership verification. | Medium | Fixed | Enforced live `_nova-verify` TXT or assigned node IP A-record resolution before domain activation or ACME SSL issuance. |
| Plan Downgrade Quota Bypass | `src/server/routes.ts` | 1295 | Switching to a smaller hosting plan did not verify existing resource usage against target plan caps. | Medium | Fixed | Added pre-change quota checks rejecting downgrades when active usage exceeds target plan limits. |
| A-Record IPv4 Octet Validation | `src/lib/security.ts` | 179 | Regex allowed out-of-range IPv4 octets (e.g., `999.0.113.10`) in DNS `A` records. | Low | Fixed | Added `0–255` bounds validation per octet in both TypeScript and PHP `SecurityService`. |
| Missing Rate Limit on PHP Login | `nova-hosting/public/index.php` | 113 | PHP login routes did not record or throttle repeated failed password attempts despite `login_attempts` existing in schema. | High | Fixed | Added `isLoginRateLimited()` and `recordLoginAttempt()` enforcing a 5-failure / 15-minute lockout (`HTTP 429`) on both JSON and SSR login routes. |
| Missing CSRF on PHP Logout & Installer | `nova-hosting/public/index.php`, `nova-hosting/install/index.php` | 817 / 37 | SSR `POST /logout` did not check CSRF tokens, `issueSession()` did not regenerate PHP session IDs, and `install/index.php` interpolated `db_name` without identifier validation or CSRF. | High | Fixed | Added CSRF verification on `/logout` and `/install/index.php`, added `session_regenerate_id(true)`, proxy-aware HTTPS `Secure` flag, and strict SQL identifier allowlist `/^[a-zA-Z0-9_]{1,64}$/`. |
| PHP Provisioning Tenant Directory Bug | `nova-hosting/public/index.php` | 491 | `POST /api/portal/hosting` threw HTTP `500` because `FileManagerService::writeFileContent()` checked `realpath()` before `public_html` was created on disk. | Medium | Fixed | Created `$base/public_html` (`0750`) prior to writing starter files and added a regression assertion in `NovaPlatformTest.php`. |
| SQLite → MySQL Password & Quote Parity | `nova-hosting/app/Services/SecurityService.php`, `nova-hosting/public/index.php` | 227 / 415 | Migrated SQLite accounts use Node.js `scrypt` (`salt:hex`) which PHP `password_verify()` rejects, and PHP queries used double quotes (`"deleted"`). | Medium | Fixed | Implemented `SecurityService::verifyNodeScrypt()` (OpenSSL FFI + pure-PHP fallback) with automatic upgrade to `Argon2id` on login, and normalized SQL string literals to single quotes. |
| PHP utf8mb4 & Bilingual Parity | `nova-hosting/config/database.php`, `nova-hosting/lang/{th,en}.php` | 32 | PDO connection lacked explicit `SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci` init command and PHP views lacked Thai/EN i18n parity. | Low | Fixed | Added `MYSQL_ATTR_INIT_COMMAND` utf8mb4 collation, created `lang/th.php` & `lang/en.php` (57 keys), and added automated UTF-8 & parity tests. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `.env.example`, `nova-hosting/.env.example`, `src/server/db.ts` | Private tokens (`NOVA_SESSION_SECRET`, `CLOUDFLARE_API_TOKEN`, `NODE_AGENT_SHARED_SECRET`, `PAYMENT_WEBHOOK_SECRET`) are loaded from server environment variables only, encrypted at rest with AES-256-GCM when stored in DB, and never bundled into ZIP exports or sent to browsers. |
| Password Hashing & Sessions | `src/server/db.ts`, `nova-hosting/public/index.php`, `nova-hosting/app/Services/SecurityService.php` | Uses salted `scrypt` (Node.js) and `Argon2id` (PHP) with constant-time verification, SHA-256 hashed bearer tokens, `HttpOnly; SameSite=Lax` cookies (`Secure` when HTTPS), `session_regenerate_id(true)`, and automatic session invalidation on logout/password reset. |
| Database Queries | `src/server/routes.ts`, `nova-hosting/config/database.php`, `nova-hosting/public/index.php` | All SQLite (`node:sqlite`) and MySQL/MariaDB (`PDO` with `ATTR_EMULATE_PREPARES => false`) queries use prepared statements with bound parameters; installer database names are validated against `/^[a-zA-Z0-9_]{1,64}$/`. |
| Access Control & Tenant Isolation | `src/server/routes.ts`, `nova-hosting/public/index.php` | Every portal/admin route verifies session identity, role membership, and resource ownership before reading or writing tenant data or files. |
| Multi-Node Scheduler Saturation Guard | `src/lib/scheduler.ts`, `nova-hosting/app/Services/NodeSchedulerService.php` | Rejects offline, maintenance, capacity-full, and CPU-overloaded (`>= 95%`) nodes before provisioning. |
| Runtime Verification Scope | `nova-hosting/tests/NovaPlatformTest.php`, `src/server/api.test.ts` | Verified live on PHP `8.2.36` + MariaDB `10.11.19` (`php -l` 15/15, `NovaPlatformTest.php`, `schema.sql` `utf8mb4`, `install/index.php`, `migrate_sqlite_to_mysql.php` 0 mismatches across 40 tables, live `curl` smoke tests) alongside Node.js unit/API integration tests and `bun audit` (0 flagged packages). |

---

## PoC Verification

### 1. Tenant File Manager Symlink & Path Traversal
#### Summary
| Field | Value |
|---|---|
| Issue Type | Path & Symlink Escape inside Tenant Storage |
| Impact | High |
| Affected File | `src/lib/security.ts:13-52` and `src/server/routes.ts:1777-1787` |
| Test Scenario | `GET /api/portal/files/:accountId?path=../../etc/passwd` and reading a symlink `sym-escape.txt` pointing outside `TENANTS_ROOT` |

#### How It Was Fixed
`resolveSafeTenantPath` rejects null bytes and `..` segments, resolves canonical paths, and walks every segment inside the tenant root calling `fs.lstatSync(probe).isSymbolicLink()` and `fs.realpathSync(probe)`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `GET /api/portal/files/:accountId` (`src/server/routes.ts:1767`) after verifying account ownership (`getOwnedAccount`). | Handler calls `resolveSafeTenantPath(baseDir, relPath)` |
| 2 | `../../etc/passwd` resolves outside `resolvedBase` at `src/lib/security.ts:21`; `sym-escape.txt` triggers `lst.isSymbolicLink()` at `src/lib/security.ts:40`. | Throws confinement error |
| 3 | Route catch block returns HTTP `400` / `403` without reading filesystem bytes. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by unit test (`security.test.ts`), live Express integration test (`api.test.ts`), and PHP `NovaPlatformTest.php`.

---

### 2. Tampered Backup Archive Restoration
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Integrity Verification on Archive Restore |
| Impact | High |
| Affected File | `src/server/routes.ts:2716-2740` |
| Test Scenario | Modify a generated backup `.zip` file on disk and invoke `POST /api/portal/backups/:id/restore` |

#### How It Was Fixed
Before unzipping or copying files into `public_html` or `db_dumps`, the restore endpoint hashes the archive bytes with SHA-256 and compares against `backups.checksum_sha256` via `crypto.timingSafeEqual()`, followed by `validateZipExpansion()`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated owner calls `POST /api/portal/backups/:id/restore` (`src/server/routes.ts:2702`). | Reads backup file into buffer |
| 2 | `crypto.timingSafeEqual()` compares actual vs stored SHA-256 digest (`src/server/routes.ts:2722`). | Digest mismatch detected |
| 3 | Endpoint aborts immediately with HTTP `400` (`Backup integrity verification failed: SHA-256 checksum mismatch.`). | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by `api.test.ts`: valid checksums restore deleted tenant files, while tampered ZIPs are rejected with HTTP `400`.

---

### 3. Signed Payment Webhook Replay & Forgery
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unauthenticated / Non-Idempotent Payment Webhook |
| Impact | High |
| Affected File | `src/server/routes.ts:2960-3003` and `src/lib/security.ts:226-242` |
| Test Scenario | Send `POST /api/billing/webhook` with invalid `X-Nova-Signature`, then valid signature, then replay identical `eventId` |

#### How It Was Fixed
Requires `verifyBillingWebhookSignature()` (HMAC-SHA256 over `<timestamp>.<bodyJson>` within a 5-minute window) and checks `payment_webhook_events` by unique `eventId` before applying billing state transitions inside a transaction.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unsigned/forged request hits `POST /api/billing/webhook` (`src/server/routes.ts:2960`). | `verifyBillingWebhookSignature()` returns `false` -> HTTP `401` |
| 2 | Valid signed `payment.succeeded` payload transitions pending order/payment/invoice to `paid` and activates hosting. | Transaction committed |
| 3 | Replayed delivery with same `eventId` matches `payment_webhook_events` at `src/server/routes.ts:2983`. | Returns `{ ok: true, duplicate: true }` without re-processing |

#### Conclusion
**Fix Verified** - Verified by `api.test.ts` and `security.test.ts`.

---

### 4. Node Agent Replay & Static 2FA Bypass Prevention
#### Summary
| Field | Value |
|---|---|
| Issue Type | Replayable Agent Heartbeats & Static 2FA Recovery Secret |
| Impact | High |
| Affected File | `src/server/routes.ts:753-761` and `src/server/routes.ts:3188-3214` |
| Test Scenario | Replay a valid signed heartbeat nonce to `POST /api/agent/heartbeat`, and attempt `POST /api/auth/login` with static `246810` |

#### How It Was Fixed
Heartbeat requests validate HMAC-SHA256 (or per-node token) and record unique nonces in `agent_nonces`, rejecting duplicates with HTTP `401`. Authentication rejects `246810` and checks per-user hashed single-use recovery codes in `two_factor_recovery_codes`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Duplicate heartbeat with identical `X-Nova-Nonce` reaches `src/server/routes.ts:3205`. | Found in `agent_nonces` -> HTTP `401` |
| 2 | Login with `twoFactorCode: "246810"` checks TOTP HMAC and `two_factor_recovery_codes` at `src/server/routes.ts:754`. | Neither matches -> HTTP `401` |
| 3 | Login with one of the user's 6 generated recovery codes marks `used_at` and issues session token. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified end-to-end in `api.test.ts` and browser inspection of `AuthView.tsx`.

---

### 5. PHP 8.2 Login Rate Limiting, CSRF Enforcement & Cross-Origin Protection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Brute-Force Login & Missing CSRF / Origin Guards in PHP Bundle |
| Impact | High |
| Affected File | `nova-hosting/public/index.php:96-140`, `nova-hosting/public/index.php:817-830`, `nova-hosting/install/index.php:37-50` |
| Test Scenario | Send 6 failed logins to `POST /api/auth/login`, submit `POST /?route=/login` and `POST /?route=/logout` without CSRF, and send `POST /api/portal/tickets` with `Origin: https://evil.example` against PHP `8.2.36` + MariaDB `10.11.19` |

#### How It Was Fixed
Implemented `isLoginRateLimited()` / `recordLoginAttempt()` backed by MariaDB `login_attempts` (5 failed attempts per 15 min), enforced `SecurityService::verifyCsrfToken()` on `/login`, `/register`, `/logout`, and `/install/index.php`, and rejected cross-origin state-changing `/api/*` requests via `SecurityService::validateOriginMatchesHost()`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | 6th failed login hits `authenticateUserWithPassword()` at `nova-hosting/public/index.php:248`. | `isLoginRateLimited()` returns `true` -> HTTP `429` |
| 2 | `POST /?route=/logout` or `POST /?route=/login` without CSRF token hits route check (`nova-hosting/public/index.php:764,818`). | `verifyCsrfToken()` returns `false` -> HTTP `403` |
| 3 | Forged `Origin: https://evil.example` on `POST /api/portal/tickets` hits front-controller Origin guard (`nova-hosting/public/index.php:100`). | `validateOriginMatchesHost()` returns `false` -> HTTP `403` |

#### Conclusion
**Fix Verified** - Verified live against `php -S 127.0.0.1:8089` + MariaDB `10.11.19` via `curl` smoke tests.

---

### 6. Nginx + PHP-FPM HTTPS Hardening, Owner Recovery & Strict TLS Node Agent
#### Summary
| Field | Value |
|---|---|
| Scope Tested in Sandbox | Isolated `nginx/1.22.1` + `php8.2-fpm` (`/run/php/php8.2-fpm.sock`) + `MariaDB 10.11.19` + Self-Signed CA (`staging.local`, `agent.local`) |
| Affected Files | `nova-hosting/infrastructure/nginx/control-plane.conf`, `nova-hosting/app/Http/Router.php`, `nova-hosting/public/index.php`, `nova-hosting/app/Services/NodeAgentService.php`, `nova-hosting/infrastructure/node-agent/agent.php`, `nova-hosting/infrastructure/scripts/{owner-recovery.php,cutover.sh,rollback.sh}` |

#### Verification Results (Sandbox)
1. **Nginx Secret Path Blocking (`curl -kI`)**: All 22 internal paths/files (`/.env`, `/.env.example`, `/config/`, `/config/database.php`, `/database/`, `/database/schema.sql`, `/storage/`, `/app/`, `/tests/`, `/lang/`, `/install/`, `/infrastructure/`, `/.git/config`, `/backup.sql`) returned **HTTP `403`**.
2. **Router `HEAD` Support & Headers**: Fixed `Router::dispatch()` to map `HEAD` -> `GET` (`HTTP/2 200` on `HEAD /` and `HEAD /api/health`), deduplicated headers behind Nginx, enforced `HTTP -> HTTPS 301`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Content-Security-Policy`, `server_tokens off`, and `expose_php = Off` + `fastcgi_hide_header X-Powered-By`.
3. **Owner HTTPS Auth & Hardened Recovery**: `owner-recovery.php` rejected CLI `--password` args (`exit 1`), wrote generated password strictly to a `0600` file (`0` stdout leaks), suspended `maya@aurora-studio.io`, and authenticated `owner@novahost.cloud` over HTTPS (`Set-Cookie: secure; HttpOnly; SameSite=Lax`, `session_regenerate_id(true)`, CSRF `403`, Origin `403`, rate limit `429`, `ไทย | EN` switch).
4. **Remote Node Agent over HTTPS (`NodeAgentService::call`)**: Verified `agent.php` behind Nginx TLS + PHP-FPM (`200 OK` valid HMAC, `401` duplicate nonce replay, `401` invalid HMAC, `401` expired timestamp, `/api/admin/nodes/heartbeat-pull` `200 OK`), and confirmed TLS hostname mismatch and untrusted CA fail loudly (`cURL #60`).
5. **Cutover & Rollback Dry-Run**: Executed `cutover.sh --dry-run` (WAL-safe `sqlite3 ".backup"`, `mysqldump`, 40-table migration with `0 mismatches`, atomic symlink switch, HTTPS `/api/health`) and `rollback.sh --dry-run` cleanly without modifying `/app/applet/storage/nova_control_plane.db`.

#### Remaining Items for Real VPS
- Public DNS + Let's Encrypt (`certbot --nginx`) + external `curl -I` check.
- Multi-host Node Agent over separate VPS/IPs + `ufw` firewall rules.
- Production cron daemon execution (`/etc/cron.d/nova-hosting`) + secret rotation (`CLOUDFLARE_API_TOKEN`, `.env`).

---

### 7. Final Production-Readiness Fixes (Installer, Rehash, Cutover Gate, CSP Audit & Shellcheck)
#### Summary
| Area | File | Root Cause & Fix | Verification |
|---|---|---|---|
| `.gitignore` Hygiene | `.gitignore` | Excluded `storage/`, `*.db*`, `.aistudio/`, `*.zip`, `nova-hosting/storage/`. | Verified ZIP excludes `.env`, `storage/`, `.aistudio/`, nested `.zip` (`zipinfo`). |
| Provisioner Hardening | `nova-hosting/infrastructure/scripts/deploy-ubuntu.sh` | Replaced open SSH with mandatory `ADMIN_IP`, restricted `node-agent` via `CONTROL_IP`, enabled `chrony`, enforced MySQL `127.0.0.1` bind, and generated `0600` `nova_app@127.0.0.1` credentials without stdout leaks. | Verified error guards (`exit 1`) + `shellcheck` (`0` issues across all 6 `.sh` files). |
| Installer Non-Root Policy | `nova-hosting/install/index.php`, `lang/{th,en}.php` | Defaulted DB user to `nova_app`, rejected `root` (`HTTP 400`, TH/EN), removed inline `style`, avoided credential logging, and enforced `installation.lock` (`HTTP 403` on re-run). | Tested live via `curl` against MariaDB (`nova_vrf_usr` install -> `200`, re-access -> `403`, `root` -> `400`). |
| Legacy `scrypt` -> `Argon2id` Rehash | `nova-hosting/app/Services/SecurityService.php`, `public/index.php`, `tests/NovaPlatformTest.php` | Encapsulated `SecurityService::verifyAndUpgradePassword()` updating only the authenticating user's hash to Argon2id on login without disturbing sessions. | Automated SQLite PDO regression test in `NovaPlatformTest.php` (`62` i18n keys + rehash assertions pass). |
| Release Pruning & Cutover Gate | `nova-hosting/infrastructure/scripts/harden-release.sh`, `cutover.sh`, `rollback.sh` | Added `harden-release.sh` (`install/` + `tests/` removal), mandatory pre-switch gate blocking cutover (`exit 4`) if `maya` is active or `owner` holds baseline/scrypt hash, and fixed `php <<'PHP'` `php://stderr` bug caught during live dry-run. | Live dry-run verified gate blocks (`exit 4`, symlink untouched), passes with `--rotate-owner-out`, and `harden-release.sh` removes `install/` + `tests/`. |
| CSP & Path-Bypass Audit | `nova-hosting/infrastructure/nginx/control-plane.conf`, `path-bypass.sh` | Added `*.md` deny rule and 6 extra probes (`.db-wal`, `.db-shm`, `/.aistudio/`, release `.zip`, `walkthrough.md`, `README.md`); kept `listen 443 ssl http2;` for `nginx/1.22.1` (`< 1.25.1`). | Live `path-bypass.sh` blocked `44/44` probes (`403`/`400`); headless Chromium (`1440x900` & `390x844`, `TH` & `EN`, 16 renders) logged `0` CSP violations and `0` console errors. |


