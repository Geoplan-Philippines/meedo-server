# Meedo API verification map

This directory is the maintained source for verifying user-facing HTTP behavior of the Meedo API. Read the index before driving the app, then use the matching feature file as the recipe.

The Angular client is not an entry point. Face recognition, Apptivo sync, Cloudinary upload, and Hikvision sync are not features in this map.

## Baseline preconditions

- Launch with `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs launch` from the `meedo-server` root.
- Require the `ready` line. Its `api` value is the only origin this run may call. Its `database` value starts with `meedo_verify_`.
- Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs doctor` and require the same `api`, `database`, and `attendanceThrough` values.
- The seed includes owner `admin@geoplanph.com`, ticket `910001` titled `Implement attendance report filters`, and attendance on the weekdays from `attendanceFrom` through `attendanceThrough`.
- Never drive an instance that was not started by this verification run. Never use port `8000` or the databases `meedo` and `meedo_bench`.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Send calls through `verify-meedo-api.mjs request`. Quote paths that contain `?` or `&`.
- Treat every command as literal. Keep quoted paths, fixture files, and flags unchanged.
- `{attendanceThrough}` and `{attendanceFrom}` are expanded from the launch state. Do not replace them with a guessed date.
- Nest list and object responses use `statusCode`, `message`, `data`, and sometimes `meta`. Better Auth sign-in is unwrapped and sets cookie `better-auth.session_token`.
- Sign in as `admin@geoplanph.com` before an organization route. The cookie jar lives in `run/cookies.json` for this run only.
- Restore nothing by hand. Cleanup drops the whole verification database. Do not remove proof artifacts during cleanup.

## Proof and skip reporting

- Capture the request path, the status, and the response body.
- A create or update is proven only when a later GET returns the same id and the saved fields.
- Record the feature id and the path with every artifact via `--evidence`.
- Report an unreachable path with the attempted command and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with verify-meedo-api` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

## Features

- [Sign in](./sign-in.md) covers owner sign-in, a rejected password, and a call with no session.
- [Search tickets](./search-tickets.md) covers title search, an empty query, the open view, and reading the seeded ticket.
- [Create a ticket](./create-ticket.md) covers creating a ticket and reading it back by the returned id.
- [List members](./list-members.md) covers search and the owner role filter.
- [Attendance roster](./attendance-roster.md) covers the seeded workday, search, and the empty current day.
