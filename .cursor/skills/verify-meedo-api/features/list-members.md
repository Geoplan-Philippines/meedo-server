# List members

List members lets a signed-in owner find people in the organization by name or email, and narrow the page to one role.

## Sub-features

- `members-search` finds the seeded owner by email.
- `members-owner-role` returns the owner and does not return a department member.
- `members-member-role` returns a seeded department member and does not return the owner.

## How to get to it (user POV)

- `GET /api/v1/settings/members?search=admin%40geoplanph.com&limit=50`
- `GET /api/v1/settings/members?role=owner&limit=50`
- `GET /api/v1/settings/members?role=member&search=Miguel%20Santos&limit=50`

## Driving it with verify-meedo-api

Preconditions:

- Doctor reports this run's `api` and a `meedo_verify_` database.
- The seed includes owner `admin@geoplanph.com` and member `demo.miguel.santos@geoplanph.com`.

- **Sign in.** Create the owner session. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request POST /api/v1/auth/sign-in/email --body-file .cursor/skills/verify-meedo-api/fixtures/admin-sign-in.json --expect 200 --evidence list-members/sign-in.json`. Status is 200 and `body.user.email` is `admin@geoplanph.com`.
- **Email search.** Search the owner email. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/settings/members?search=admin%40geoplanph.com&limit=50" --expect 200 --evidence list-members/search.json`. `meta.total` is `1`. The row's `role` is `owner` and `user.email` is `admin@geoplanph.com`.
- **Owner role.** List owners. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/settings/members?role=owner&limit=50" --expect 200 --evidence list-members/owners.json`. `meta.total` is `1`. `data[0].user.email` is `admin@geoplanph.com`. The page does not contain `demo.miguel.santos@geoplanph.com`.
- **Member role.** Search Miguel inside members. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/settings/members?role=member&search=Miguel%20Santos&limit=50" --expect 200 --evidence list-members/member.json`. `meta.total` is `1`. `data[0].role` is `member`, `data[0].user.email` is `demo.miguel.santos@geoplanph.com`, and `data[0].user.name` is `Miguel Santos`.

## Gotchas

- The seed has 11 users and the default `limit` is `10`. An unfiltered first page is not proof that someone is absent. Pass `limit=50` or a search.
- Search requires every word to match the name or the email. `Miguel Santos` matches that member. A single unrelated word does not.
- This route requires a session. No cookie returns 401, not an empty page.
- Role values are `member`, `admin`, and `owner`. The seeded admin user is `owner`, not `admin`.
- Each user object also includes `teamMembers`. Assert email, name, and role. An empty `teamMembers` array on the owner is expected, because that user is not on a department.
