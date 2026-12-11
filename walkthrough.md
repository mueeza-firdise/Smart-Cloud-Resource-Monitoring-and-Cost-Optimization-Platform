# Security Summary

**Reviewed Files**: 14
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Unverified Email Token Acceptance | `src/middleware/auth.ts` | 37 | Backend `requireAuth` accepted Firebase tokens without checking `email_verified === true` or bounding `uid` format. | Medium | Fixed | Added strict `email_verified === true`, UID pattern (`^[a-zA-Z0-9_-]{1,128}$`), and bearer token length validation before syncing or serving user records. |
| Global Oversized JSON Limit | `server.ts` | 70 | A global `35mb` JSON body limit applied to every API route, enabling large-payload memory pressure on standard endpoints. | High | Fixed | Scoped `35mb` JSON parsing exclusively to `POST /api/documents/analyze` and enforced a tight `256kb` limit on all other API endpoints, plus a clean `413`/`400` JSON error handler. |
| Missing Rate Limiting & Security Headers | `server/security.ts`, `server.ts` | 1 | API endpoints had no request throttling, prototype-pollution key filtering, same-origin write checks, or security response headers. | High | Fixed | Added sliding-window per-IP and per-user rate limiters (`429 Retry-After`), prototype-pollution key stripping, cross-origin write blocking, `no-store` API caching headers, and safe HTTP hardening headers. |
| Legacy Fallback Password Literal | `server/db.ts` | 187 | Legacy SQLite helper contained a `'admin123'` fallback password string when `ADMIN_DEFAULT_PASSWORD` was unset. | Medium | Fixed | Removed the hardcoded password fallback so legacy seeding only runs if `ADMIN_DEFAULT_PASSWORD` is explicitly configured. |
| Symlink Traversal & Unbounded Session ID | `server.ts` | 514, 811 | `sessionId` accepted arbitrary strings and `/api/project-file` checked resolved paths without verifying realpath against symlinks or null bytes. | Medium | Fixed | Validated `sessionId` against `^[a-zA-Z0-9_-]{1,64}$` and enforced `fs.realpathSync` confinement + null-byte rejection on file reads. |
| Missing Database Timeouts & Ownership Count Check | `src/db/index.ts`, `src/db/cloudRepo.ts` | 14, 449 | PostgreSQL pool lacked idle/statement timeouts, and document deletion did not signal `404` when an ID did not belong to the caller. | Low | Fixed | Added `idleTimeoutMillis: 30000` and `statement_timeout: 15000` on `pg.Pool`, bounded query limits, and checked user-scoped `.returning()` deletion before responding. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server/gemini.ts`, `server/alerts.ts` | Gemini and optional Resend keys load solely from server `process.env` and are never exposed in client bundles. |
| Relational Database Queries | `src/db/cloudRepo.ts`, `src/db/users.ts` | Every PostgreSQL read and mutation uses Drizzle parameterized queries scoped strictly by `userId`. |
| Firestore Access Rules | `firestore.rules` | Default-deny catch-all, verified-email owner gates, strict field allowlists (`hasOnly`), server timestamps (`request.time`), and `isValidId` path guards pass ESLint security rules checks. |
| Outbound Alert Webhooks | `server/alerts.ts` | Parses URLs, blocks credentials, restricts to HTTP/HTTPS, resolves DNS via `dns.lookup`, blocks private/loopback/metadata IPs, and disables HTTP redirects. |
| XSS & Markdown Output | `src/components/MarkdownContent.tsx` | Renders model and document text exclusively via React JSX nodes with zero raw HTML injection. |

## PoC Verification

### 1. Oversized Body & Prototype Pollution on Standard API Routes
#### Summary
| Field | Value |
|---|---|
| Issue Type | Oversized Payload / Prototype Key Injection |
| Impact | High |
| Affected File | `server.ts`, `server/security.ts` |
| Test Scenario | Sending a `300 KB` JSON payload or `{"__proto__": {"polluted": true}}` to `POST /api/simulate` |

#### How It Was Fixed
Scoped the `35mb` JSON parser solely to `POST /api/documents/analyze`, enforced `256kb` on all other `/api/*` routes, and recursively stripped `__proto__`, `constructor`, and `prototype` in `sanitizeBodyMiddleware`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request hits `/api` body selector in `server.ts` | `standardJsonParser` (`256kb`) is selected |
| 2 | Payload > `256kb` triggers `apiErrorMiddleware` (`entity.too.large`) | **Rejected with HTTP 413** |
| 3 | Smaller payloads enter `sanitizeBodyMiddleware` in `server/security.ts` | `__proto__` / `constructor` / `prototype` keys stripped before handlers |

#### Conclusion
**Fix Verified** - Standard endpoints cannot be flooded with multi-megabyte bodies or prototype-pollution keys.

---

### 2. Unverified Email Token & Cross-Origin State Mutation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Email Verification Gate & Cross-Origin Write Protection |
| Impact | Medium |
| Affected File | `src/middleware/auth.ts`, `server/security.ts` |
| Test Scenario | Sending a `POST /api/alert-rules` request from a mismatched `Origin: https://evil.example` or with a Firebase token where `email_verified: false` |

#### How It Was Fixed
Added `enforceSameOriginApiPolicy` on `/api/*` mutations and enforced `decodedToken.email_verified === true` inside `requireAuth`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `enforceSameOriginApiPolicy` inspects `Origin` against `Host` / `X-Forwarded-Host` / `APP_URL` | **Rejected with HTTP 403** if origin mismatches |
| 2 | `requireAuth` verifies token and checks `decodedToken.email_verified === true` | **Rejected with HTTP 403** if email is unverified |

#### Conclusion
**Fix Verified** - Cross-origin writes and unverified account tokens are blocked before reaching business logic or PostgreSQL.

---

### 3. Symlink Traversal & Unbounded Session Identifiers
#### Summary
| Field | Value |
|---|---|
| Issue Type | Path Confinement & Input Validation |
| Impact | Medium |
| Affected File | `server.ts`, `server/security.ts` |
| Test Scenario | Calling `GET /api/project-file?path=../../etc/passwd` or `GET /api/chat/history?sessionId=../../../` |

#### How It Was Fixed
Validated `sessionId` with `normalizeSessionId` (`^[a-zA-Z0-9_-]{1,64}$`) and verified `fs.realpathSync(resolved)` stays inside `fs.realpathSync(PROJECT_ROOT) + path.sep` after rejecting null bytes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `normalizeSessionId` rejects non-alphanumeric or oversized session IDs | **Rejected with HTTP 400** |
| 2 | `GET /api/project-file` checks null bytes, `path.resolve`, and `fs.realpathSync` prefix | **Rejected with HTTP 404/403** outside `project/` |

#### Conclusion
**Fix Verified** - Neither path traversal nor symlinks can access files outside `project/`.
