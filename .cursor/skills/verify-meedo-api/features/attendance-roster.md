# Attendance roster

The attendance roster lets an organization owner see who has attendance on a day, search that day by name, and see an empty page for a day the seed did not write.

## Sub-features

- `roster-seeded-day` shows Miguel Santos on the last seeded workday.
- `roster-search-miss` shows an empty page for a name that is not in the seed.
- `roster-today-empty` shows an empty page when the date is omitted, because the seed does not write today's attendance.

## How to get to it (user POV)

- `GET /api/v1/attendance/roster?date={attendanceThrough}&limit=50&search=Miguel%20Santos`
- `GET /api/v1/attendance/roster?date={attendanceThrough}&limit=50&search=volcano`
- `GET /api/v1/attendance/roster?limit=50`

## Driving it with verify-meedo-api

Preconditions:

- Doctor reports this run's `api`, a `meedo_verify_` database, and `attendanceThrough`.
- The owner session is created by the first step. The owner sees the whole organization (`meta.viewerIsManager` is true).

- **Sign in.** Create the owner session. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request POST /api/v1/auth/sign-in/email --body-file .cursor/skills/verify-meedo-api/fixtures/admin-sign-in.json --expect 200 --evidence attendance-roster/sign-in.json`. Status is 200 and `body.user.email` is `admin@geoplanph.com`.
- **Seeded day.** Open the last seeded workday and search Miguel. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/attendance/roster?date={attendanceThrough}&limit=50&search=Miguel%20Santos" --expect 200 --evidence attendance-roster/miguel.json`. Leave `{attendanceThrough}` in the command so the helper fills the seed date. `meta.total` is `1`, `meta.viewerIsManager` is true, and `data[0].email` is `demo.miguel.santos@geoplanph.com`. `data[0].name` is `Miguel Santos` and `data[0].employeeCode` is `DEMO-SD-003`.
- **Miss.** Search a name the seed does not contain, on that same day. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/attendance/roster?date={attendanceThrough}&limit=50&search=volcano" --expect 200 --evidence attendance-roster/empty.json`. `data` is `[]` and `meta.total` is `0`.
- **Current day.** Omit `date`. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/attendance/roster?limit=50" --expect 200 --evidence attendance-roster/today.json`. `data` is `[]` and `meta.total` is `0`. The seed writes previous weekdays only, and the roster defaults to today in Asia/Manila.

## Gotchas

- Do not replace `{attendanceThrough}` with today's date. Today is not a seeded attendance day.
- `date` is `YYYY-MM-DD` in the company calendar (Asia/Manila). Any other shape is a 400.
- A department member sees only their own row, so `meta.viewerIsManager` is false and Miguel is absent unless that member is Miguel. These steps sign in as the owner.
- Leave days have no roster row. Miguel is not on leave in the seed. Some other seeded people are absent on one weekday; do not treat a short unfiltered page as a failed seed.
- The default `limit` is `10`. Pass `limit=50` when asserting who is on a day.
