# Search tickets

Search tickets lets a signed-in owner find a seeded ticket by title text, tell a miss from a hit, and open that ticket by its id.

## Sub-features

- `tickets-match` returns seeded ticket `910001` for a title query.
- `tickets-empty` returns an empty page when nothing matches.
- `tickets-open-excludes-done` hides that completed ticket when the view is `open`.
- `tickets-read` loads the same ticket by its seeded id.

## How to get to it (user POV)

- `GET /api/v1/tickets?search=attendance%20report&limit=50`
- `GET /api/v1/tickets?search=volcano&limit=50`
- `GET /api/v1/tickets?search=attendance%20report&view=open&limit=50`
- `GET /api/v1/tickets/cf0a0b8a-beb1-5ca4-8d88-cd051f202c54`

## Driving it with verify-meedo-api

Preconditions:

- Doctor reports this run's `api` and a `meedo_verify_` database.
- Ticket `910001` was seeded. Its id is `cf0a0b8a-beb1-5ca4-8d88-cd051f202c54` and its title is `Implement attendance report filters`.
- The owner session cookie is not required yet; the first step signs in.

- **Sign in.** Create the owner session. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request POST /api/v1/auth/sign-in/email --body-file .cursor/skills/verify-meedo-api/fixtures/admin-sign-in.json --expect 200 --evidence search-tickets/sign-in.json`. Status is 200 and `body.user.email` is `admin@geoplanph.com`.
- **Title match.** Search the seeded title. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/tickets?search=attendance%20report&limit=50" --expect 200 --evidence search-tickets/match.json`. `data` has one object. Its `id` is `cf0a0b8a-beb1-5ca4-8d88-cd051f202c54`, its `title` is `Implement attendance report filters`, and its `ticketNumber` is `910001`. `meta.total` is `1`.
- **Empty query.** Search for text the seed does not contain. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/tickets?search=volcano&limit=50" --expect 200 --evidence search-tickets/empty.json`. `data` is `[]` and `meta.total` is `0`.
- **Open view.** Repeat the title search on the open view. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/tickets?search=attendance%20report&view=open&limit=50" --expect 200 --evidence search-tickets/open-view.json`. `data` is `[]` and `meta.total` is `0`, because ticket `910001` is `Done`.
- **Read the ticket.** Load the seeded id. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET /api/v1/tickets/cf0a0b8a-beb1-5ca4-8d88-cd051f202c54 --expect 200 --evidence search-tickets/detail.json`. `data.id` is `cf0a0b8a-beb1-5ca4-8d88-cd051f202c54`, `data.title` is `Implement attendance report filters`, and `data.ticketNumber` is `910001`.

## Gotchas

- Omit `view`, or pass `view=all`, when the ticket you need is `Done`. `view=open` excludes completed tickets, including `910001`.
- Search matches title and description, case-insensitive. `attendance report` matches this ticket's title. `Demo work item` matches every seeded description and is not a unique proof.
- `limit` above `50` is rejected. The default page size is `10`.
- A missing cookie on this route is 403 `No active organization selected.`, not an empty list.
- The owner sees every department. A non-owner only sees their department, their own tickets, and tickets assigned to them. These steps sign in as the owner.
