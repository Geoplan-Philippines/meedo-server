# Create a ticket

Create a ticket lets a signed-in owner save a title and description, then read that same ticket back by the id the create call returned.

## Sub-features

- `create-save` persists a title and description and returns the new id.
- `create-read` loads that id and shows the saved title and description.
- `create-search` finds the saved title from the ticket list.

## How to get to it (user POV)

- `POST /api/v1/tickets` with a title and description.
- `GET /api/v1/tickets/<id>` using the id from the create response.
- `GET /api/v1/tickets?search=Verification%20checklist&limit=50`

## Driving it with verify-meedo-api

Preconditions:

- Doctor reports this run's `api` and a `meedo_verify_` database.
- No ticket is titled `Verification checklist`. A fresh launch satisfies this. Do not run this recipe twice on the same database.

- **Sign in.** Create the owner session. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request POST /api/v1/auth/sign-in/email --body-file .cursor/skills/verify-meedo-api/fixtures/admin-sign-in.json --expect 200 --evidence create-ticket/sign-in.json`. Status is 200 and `body.user.email` is `admin@geoplanph.com`.
- **Create.** Post the fixture title and description. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request POST /api/v1/tickets --body-file .cursor/skills/verify-meedo-api/fixtures/create-ticket.json --expect 201 --evidence create-ticket/created.json`. Status is 201. `data.title` is `Verification checklist`, `data.description` is `Created by the verification skill`, and `data.id` is a UUID. Keep that id for the next call. `data.ticketNumber` is present and is not a seeded number from `910001` through `910105`.
- **Read it back.** Replace `<id>` with `data.id` from the create response. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET /api/v1/tickets/<id> --expect 200 --evidence create-ticket/detail.json`. `data.id` equals the create response id, `data.title` is `Verification checklist`, and `data.description` is `Created by the verification skill`.
- **Find it in the list.** Search the saved title. Run `node .cursor/skills/verify-meedo-api/scripts/verify-meedo-api.mjs request GET "/api/v1/tickets?search=Verification%20checklist&limit=50" --expect 200 --evidence create-ticket/list.json`. `meta.total` is `1` and `data[0].id` equals the create response id.

## Gotchas

- The create status is 201. A 200 from another route is not this proof.
- Ticket numbers for created rows are random. Assert the returned id, not a fixed ticket number.
- Unknown JSON fields are rejected. Send only the fixture fields.
- The owner may omit `teamId`. A department member cannot create a ticket without one of their departments.
- Cleanup drops the database, which removes `Verification checklist`. Do not delete the evidence files to undo the create.
