# hella.fast — Security Model & Hardening Specification

**hella.fast** is engineered with defense-in-depth across transport, auth, storage, browser execution, and anti-cheat verification.

## 1. Zero Supply-Chain Attack Surface
- Zero runtime `npm` packages (`"dependencies": {}`).
- Zero third-party CDNs, fonts, trackers, or external scripts.

## 2. Cryptographic Authentication & Sessions
- **Password Hashing**: `crypto.scrypt` (`N=16384, r=8, p=1`, 64-byte derived key, unique 16-byte CSPRNG salt per account).
- **Constant-Time Verification**: `crypto.timingSafeEqual` + precomputed dummy hash verification on unknown usernames to prevent timing-based user enumeration.
- **Session Storage**: 256-bit CSPRNG opaque tokens stored server-side as SHA-256 digests (database compromise cannot forge active sessions).
- **Cookies**: `HttpOnly; SameSite=Strict; Path=/` (`Secure` enabled automatically in production / `SECURE_COOKIES=1`).

## 3. Injection, XSS & CSRF Immunity
- **Strict CSP**: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`.
- **Safe DOM Construction**: Frontend strictly avoids `innerHTML` for all dynamic content, using `document.createElement` and `textContent`.
- **SQL Injection Immunity**: 100% parameterized SQLite prepared statements.
- **CSRF Defense**: SameSite=Strict cookies + mandatory custom `X-Requested-With: hella.fast` header + Origin/Host verification on all mutating HTTP requests and WebSocket upgrades.
- **Path Traversal Guard**: Rejects raw `..`, `%2e%2e`, and null bytes before canonical `path.resolve` prefix enforcement.

## 4. DoS & Abuse Protection
- Per-IP sliding-window rate limits on registration, login, REST API, and WebSocket message bursts.
- Strict payload caps: 32 KB HTTP JSON body limit, 8 KB WebSocket frame limit, 12 concurrent WebSockets per IP, Slowloris timeouts (`headersTimeout`, `requestTimeout`), and WebSocket write-buffer backpressure disconnects.
- Hardened container (`Dockerfile` & `docker-compose.yml`): non-root `node` user, `read_only: true`, `no-new-privileges:true`, `cap_drop: [ALL]`.

## 5. Server-Authoritative Anti-Cheat (`src/server/anticheat.mjs`)
- Canonical prompt resolution and WPM/accuracy recomputation on the server.
- Detects copy-paste bursts, robotic near-zero-variance macro cadences, and implausible WPM caps (separate bounds for desktop typing vs mobile thumb texting).
- Flagged runs are excluded from global leaderboards.
