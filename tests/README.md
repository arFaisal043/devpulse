# DevPulse Testing Documentation

This document summarizes the automated testing setup, test suites, execution commands, observed results, and findings for the **DevPulse** backend.

---

## 1. Test Stack & Structure

- **Test Runner:** [Vitest](https://vitest.dev/) (`^5.1.2`)
- **HTTP Assertions:** [Supertest](https://github.com/ladjs/supertest) + `@types/supertest`
- **Language:** TypeScript (`strict` mode)
- **Configuration:** [`vitest.config.mts`](../vitest.config.mts) (`fileParallelism: false`, `testTimeout: 20000`, `hookTimeout: 20000`)

```text
tests/
├── README.md
├── unit/
│   ├── auth.service.test.ts          # 15 tests (auth business logic)
│   ├── issues.service.test.ts        # 22 tests (issues CRUD, RBAC, filters)
│   ├── auth.middleware.test.ts       # 5 tests (JWT/user/role middleware)
│   └── globalErrorHandler.test.ts    # 2 tests (error response formatting)
└── integration/
    ├── testDb.ts                     # Isolated test DB lifecycle & cleanup
    ├── auth.integration.test.ts      # 17 tests (/ and /api/auth/* endpoints)
    └── issues.integration.test.ts    # 20 tests (/api/issues/* endpoints)
```

---

## 2. Test Approach & Isolation

### Unit Tests (`tests/unit/`)
- Follow the **Arrange–Act–Assert (AAA)** pattern.
- Mock **external dependencies only** (`pool.query` and env config via `src/config`, `bcryptjs`, and `jsonwebtoken`) while exercising internal utilities (such as `CustomError`) directly.
- Reset mocks in `beforeEach` so every test executes independently.

### Integration Tests (`tests/integration/`)
- Exercise the full Express pipeline (`app` → middlewares → routes → controllers → services → PostgreSQL → `globalErrorHandler`) via **Supertest**.
- Use a **dedicated test database (`devpulse_test`)** managed by [`testDb.ts`](./integration/testDb.ts):
  - Uses `TEST_DATABASE_URL` if set (e.g., in `.env.test`), or derives `devpulse_test` from `DATABASE_URL` in `.env`.
  - Refuses to run against the primary `neondb` database.
  - Automatically creates `devpulse_test` if absent and initializes `users` and `issues` tables via `createTable()`.
- **Cleanup:**
  - `beforeEach`: runs `TRUNCATE TABLE issues, users RESTART IDENTITY CASCADE`.
  - `afterEach`: restores any `vi.spyOn` spies (used only to simulate unexpected DB errors).
  - `afterAll`: truncates tables again and calls `pool.end()` to close DB connections cleanly.

---

## 3. Running Tests

```bash
# Run all unit + integration tests (requires network/DB access for integration tests)
npx vitest run

# Run unit tests only (offline, no DB required)
npx vitest run tests/unit

# Run integration tests only
npx vitest run tests/integration
```

> **Optional `.env.test`:** Set `TEST_DATABASE_URL` in `.env.test` to point integration tests at a local or Docker PostgreSQL test database instead of the remote Neon `devpulse_test` database.

---

## 4. Test Coverage Summary

| Suite | File | Tests | Scenarios Covered |
| --- | --- | --- | --- |
| Auth Service (Unit) | [`auth.service.test.ts`](./unit/auth.service.test.ts) | 15 | Signup (default/maintainer/coerced role), duplicate email, non-string password, login success/failures, refresh token, DB & JWT errors |
| Issues Service (Unit) | [`issues.service.test.ts`](./unit/issues.service.test.ts) | 22 | Issue creation, boundary lengths (`150` / `20`), filtering/sorting, null reporter, `PATCH` RBAC (`403`/`409`/`404`/`400`), empty updates, `DELETE`, DB errors |
| Auth Middleware (Unit) | [`auth.middleware.test.ts`](./unit/auth.middleware.test.ts) | 5 | Valid JWT + DB user check, missing header (`401`), JWT error forwarding, missing user (`404`), disallowed role (`403`) |
| Error Handler (Unit) | [`globalErrorHandler.test.ts`](./unit/globalErrorHandler.test.ts) | 2 | `CustomError` status/message output, default `500` `"Internal Server Error"` fallback |
| Auth API (Integration) | [`auth.integration.test.ts`](./integration/auth.integration.test.ts) | 17 | `GET /`, `404` unknown route, `POST /api/auth/signup`, `POST /api/auth/login` (`Set-Cookie`), `POST /api/auth/refresh-token`, missing/invalid/malformed JSON bodies, duplicate email (`400`), invalid credentials (`401`), deleted user (`401`), unexpected DB/JWT errors (`500`) |
| Issues API (Integration) | [`issues.integration.test.ts`](./integration/issues.integration.test.ts) | 20 | `POST /api/issues`, `GET /api/issues` (filter/sort), `GET /api/issues/:id`, `PATCH /api/issues/:id` (owner/maintainer/status/conflict), `DELETE /api/issues/:id`, unauthorized (`401`/`403`), conflict (`409`), not found (`404`), non-numeric ID & DB errors (`500`) |

---

## 5. Observed Results

- **Full Suite (`npx vitest run`):** `6` test files passed, `81` tests passed (`44` unit + `37` integration), `0` failed, `0` skipped.
- **Unit Suite after `tests/unit/` reorganization (`npx vitest run tests/unit`):** `4` test files passed, `44` tests passed.
- **TypeScript Strict Check (`tsc --noEmit`):** Exited with code `0` across `src/` and all unit/integration test files.
- **Post-Run DB Cleanup Verification:** `SELECT COUNT(*) FROM users` = `0`, `SELECT COUNT(*) FROM issues` = `0` in `devpulse_test`.

---

## 6. Findings & Known Implementation Gaps

Testing and code review identified the following gaps between the current `src/` implementation and [`requirement.md`](../requirement.md) (left untouched per no-production-code-changes constraint):

1. **`DELETE /api/issues/:id` missing role check:** `issues.route.ts` / `issues.service.ts` only check authentication, not `role === "maintainer"`, so an authenticated `contributor` can currently delete issues.
2. **Unmapped JWT & PostgreSQL errors return `500`:** Invalid/expired JWTs (`JsonWebTokenError`, `TokenExpiredError`) and invalid `:id` casts (`22P02`) lack `statusCode` mapping in `globalErrorHandler.ts` and return `500` instead of `401` / `400`.
3. **`authMiddleware` `403` branch missing `return`:** In `src/middleware/auth.middleware.ts`, `res.status(403).json(...)` does not `return`, allowing `next()` to run afterward.
4. **Raw `Authorization` header expected:** `authMiddleware` passes `req.headers.authorization` directly to `jwt.verify` without stripping a `Bearer ` prefix.
5. **Error response `errors` field & 404 JSON handler:** `globalErrorHandler.ts` returns `{ success, message }` without `errors`, and undefined routes return Express's default HTML 404.
6. **File logging side effect:** `logMiddleware` appends to `logger.txt` on every request and throws inside an async `fs.appendFile` callback on write failure.
