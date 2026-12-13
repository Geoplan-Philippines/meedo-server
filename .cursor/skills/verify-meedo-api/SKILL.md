---
name: verify-meedo-api
description: Drive the Meedo NestJS HTTP API in meedo-server against a throwaway Postgres database and capture response proof. Use when verifying API behavior, regressions, or bug fixes in meedo-server. Does not drive the Angular client or face recognition.
---

# Verify the Meedo API

The primary surface is the HTTP API under `/api/v1`. The Angular app in `meedo-client` (including assetwise-frontend) is out of scope. Socket.IO, Swagger at `/api/docs`, Apptivo sync, Cloudinary uploads, Hikvision, and face recognition are out of scope.

Face recognition is paused. Do not call `/api/v1/timekeeping/attendance/face/*` and do not install or create the pgvector extension. The checked-in migration `20260618010758_reinitialize_migration` still contains `CREATE EXTENSION "vector"` and a `vector` column. This Postgres does not provide that extension, and the existing `meedo` database stores `face_embeddings.embedding` as `real[]`. Launch rewrites those two statements in memory so the throwaway database matches that paused state. It does not edit `prisma/migrations`. If a later migration still contains the word `vector` after that rewrite, launch stops.

One verification instance at a time. A second `launch` while `run/state.json` exists is refused. Do not start `docker compose`, do not use port `8000`, and do not connect this run to the databases `meedo` or `meedo_bench`.

Run every command from the `meedo-server` repository root.

## Launch

Preconditions: `bun` is on `PATH`, `bun install` has been run, `.env` exists, and local Postgres is already listening on the host in `DATABASE_URL` (`localhost` or `127.0.0.1` only). The helper reads that URL for credentials, then opens a new database. It does not start, stop, or install Postgres.

```text
node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs launch
```

Launch creates database `meedo_verify_<runId>`, applies every file in `prisma/migrations` in order with the face-recognition rewrite above, runs `bun ./prisma/seed.ts`, and starts `bun run start` on `127.0.0.1` at the first free port from `18080` upward. That includes `20261210000000_add_audit_logs`, which only creates the `audit_logs` table. Migration `20261126050000_org_scope_leads_and_subscribers` raises only when leads or subscribers already exist and organization slug `geoplan-philippines-inc` is missing. Launch still inserts that organization before the file when it is absent. The seed then upserts the same slug.

Launch refuses to start unless `node_modules/resend` exists and the generated Prisma client exports `AuditLog`. The audit-log module and `src/core/mail/mail.service.ts` are loaded with the API. A client generated from a schema without `model AuditLog` cannot boot. Run `bun install` and `bunx prisma generate` after the schema contains that model.

The API process is given its own `DATABASE_URL`, a verification-only `BETTER_AUTH_SECRET`, dummy Apptivo and Cloudinary values, and empty Hikvision, Google, and Resend settings. `FACE_RECOGNITION_API_URL` is `http://127.0.0.1:9`. Those overrides win over `.env`, so verification does not send invitation mail or enable Google sign-in.

Ready means the seed log contains `Seed complete:` with a date range, and `GET /api/v1/health` returns HTTP 200 with the database check `up`. A successful launch prints:

```text
ready api=http://127.0.0.1:<port> pid=<pid> database=meedo_verify_<runId> attendanceThrough=<YYYY-MM-DD>
```

The seed signs in no one. It does create organization `Geoplan Philippines Inc.` (`geoplan-philippines-inc`), user `admin@geoplanph.com` / `admin123` with role `owner`, and ticket `910001` titled `Implement attendance report filters`.

If launch fails, it drops the database it created and stops the process it started. Evidence already written under `evidence/` is kept.

## Doctor

Run this first whenever a request fails or the process looks unfamiliar.

```text
node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs doctor
```

Doctor passes only when all of these are true:

- `run/state.json` names a database matching `meedo_verify_<runId>`
- the API pid is alive, its command line is bun, node, or nest, and it or a child is the listener on the recorded port
- `GET /api/v1/health` is HTTP 200 and the database check is `up`
- `GET /api/v1` returns the exact text `Hello World!`
- `SELECT current_database()` matches the recorded name and `users` contains `admin@geoplanph.com`

A passing doctor prints one `ready` line with `api`, `pid`, `database`, and `attendanceThrough`. Anything else exits non-zero and prints `not ready:`. Do not drive an instance that fails doctor. Do not point requests at port `8000` or at a database named `meedo` or `meedo_bench`.

## Drive

The harness is `verify-meedo-api.mjs request`. It sends `Origin` set to this run's API base, stores `Set-Cookie` in `run/cookies.json`, and resends that jar. Session cookies are not written into evidence; evidence records cookie names only.

Nest JSON responses are wrapped as `{ "statusCode", "message": "Success", "data", "meta"? }`. `GET /api/v1` is the raw string `Hello World!` and is not wrapped. Better Auth at `/api/v1/auth/*` is also unwrapped. Its session cookie name on this HTTP origin is `better-auth.session_token`.

Sign in as the seeded owner before any organization route:

```text
node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request POST /api/v1/auth/sign-in/email --body-file .cursor/skills/verify-meedo-api/fixtures/admin-sign-in.json --expect 200
```

A completed HTTP response exits 0 even when the status is 4xx, unless `--expect` is set and does not match. Connection failures, a missing launch, and any URL whose origin is not this run's `apiBase` exit non-zero.

`--no-cookie` sends no cookie and does not update the jar. `{attendanceThrough}` and `{attendanceFrom}` expand from the launch state. Do not invent those dates.

Do not call these routes. They leave the throwaway database or reach an external system:

- `POST /api/v1/maintenance/projects/sync`
- `POST /api/v1/maintenance/clients/sync`
- `POST /api/v1/attendance/biometrics/sync`
- `/api/v1/timekeeping/attendance/face/*`
- ticket attachment upload

The feature map is `.cursor/skills/verify-meedo-api/features/README.md`. Drive the feature file that matches the behavior under test. A proof that uses one entry point does not cover the others listed there.

## Evidence

Write proof with `--evidence <relative-path>`. Files land in `.cursor/skills/verify-meedo-api/evidence/<runId>/` and survive cleanup. Record the feature id and the path in the artifact. Capture the request path, the status, and the response body, not only the last call.

For a list or create, follow the write or search with a second read of the same record. Redacted fields in evidence are `token`, `password`, `accessToken`, `refreshToken`, and `idToken`. Assert the visible fields (email, title, ticket number, id), not the redacted token.

Ticket `910001` is a stable seeded row. Its id is `cf0a0b8a-beb1-5ca4-8d88-cd051f202c54`. Created tickets get a random ticket number; assert the id returned by the create call.

## Cleanup

```text
node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs cleanup
```

Cleanup stops the recorded API process tree with `taskkill /T /F` after checking the command line is bun, node, or nest. It then terminates connections to the recorded database and drops only that `meedo_verify_<runId>` database. It deletes `run/` (state, cookies, logs). It does not stop the Postgres service, does not drop `meedo` or `meedo_bench`, and does not delete `evidence/`.

Run cleanup after a failed drive too, so a broken attempt does not leave the process or the database behind. If no state file exists, cleanup prints that nothing was recorded and exits 0.

## Helpers

| Command | What it does |
| --- | --- |
| `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs launch` | Creates the database, applies migrations, seeds, starts the API, and prints the ready line. |
| `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs doctor` | Read-only check that this run is the one listening and the seed is present. |
| `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request <METHOD> <PATH> [--body-file <file>] [--evidence <relative>] [--expect <status>] [--no-cookie]` | Sends one API call to this run and prints the status and redacted body. |
| `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs cleanup` | Stops the recorded API and drops the recorded database. Keeps evidence. |

Quote paths that contain `?` or `&` when the shell is PowerShell.

## Maintenance

When routes, seed data, or auth cookies change, update this skill and the feature map with `/maintain-verification-skill`.
