# Sign in

Sign in lets a client exchange the seeded owner's email and password for a session cookie, and shows that a wrong password or a missing cookie does not enter the organization.

## Sub-features

- `sign-in-owner` accepts `admin@geoplanph.com` and returns that user.
- `sign-in-bad-password` rejects a wrong password and does not set a session cookie.
- `sign-in-anonymous` rejects a ticket list call that sends no cookie.

## How to get to it (user POV)

- `POST /api/v1/auth/sign-in/email` with the seeded owner's email and password.
- `POST /api/v1/auth/sign-in/email` with the same email and a wrong password.
- `GET /api/v1/tickets` with no session cookie.

## Driving it with verify-meedo-api

Preconditions:

- Doctor reports this run's `api` and a `meedo_verify_` database.
- The seed user `admin@geoplanph.com` exists.

- **Owner sign-in.** Send the seeded password. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request POST /api/v1/auth/sign-in/email --body-file .cursor/skills/verify-meedo-api/fixtures/admin-sign-in.json --expect 200 --evidence sign-in/owner.json`. Status is 200, `setCookieNames` includes `better-auth.session_token`, and `body.user.email` is `admin@geoplanph.com`. `body.token` is `[redacted]`.
- **Session works.** Read the owner back through a cookie-authenticated route. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/settings/members?search=admin%40geoplanph.com&limit=50" --expect 200 --evidence sign-in/session.json`. `data` contains one row whose `user.email` is `admin@geoplanph.com` and whose `role` is `owner`.
- **Wrong password.** Send a password the seed did not set. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request POST /api/v1/auth/sign-in/email --body-file .cursor/skills/verify-meedo-api/fixtures/bad-sign-in.json --no-cookie --expect 401 --evidence sign-in/bad-password.json`. Status is 401, `body.message` is `Invalid email or password`, and `setCookieNames` is empty.
- **No cookie.** List tickets without the jar. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/tickets?limit=1" --no-cookie --expect 403 --evidence sign-in/anonymous.json`. Status is 403 and `message` is `No active organization selected.`

## Gotchas

- Sign-in is Better Auth and is not wrapped in `statusCode` / `data`. Organization routes are wrapped.
- Run the wrong-password call with `--no-cookie`. Without that flag, a failed sign-in still updates the jar from `Set-Cookie` and can drop the owner session.
- Ticket routes are marked anonymous in the controller, but a missing session still returns 403 `No active organization selected.` Member routes without a cookie return 401 instead.
- The verification API uses its own `BETTER_AUTH_SECRET`. A cookie captured from port 8000 or from another run is not valid here.
- Email sign-up is disabled. `POST /api/v1/auth/sign-up/email` is not a way to create the owner. The seed inserts that user and a credential password directly.
- Do not print or copy `run/cookies.json` into evidence. The evidence file already lists cookie names.
