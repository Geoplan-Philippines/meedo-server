# Meedo backend server

NestJS API for Meedo. It uses Prisma, PostgreSQL, and the `pgvector` extension for face-recognition embeddings.

See [the data model guide](docs/DATA_MODEL.md) for internal projects, membership, tickets, timesheets, notifications, and manual Apptivo sync. Run `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` to type-check application code and specs. The single demo seed writes to the PostgreSQL database configured by the application's `DATABASE_URL`.

## Stack

- [NestJS](https://nestjs.com/) and [TypeScript](https://www.typescriptlang.org/)
- [Bun](https://bun.sh/) for install and scripts
- [Prisma](https://www.prisma.io/) for queries and migrations
- [PostgreSQL](https://www.postgresql.org/) with `pgvector` for face-recognition embeddings
- Better Auth for authentication

## Project structure

```text
├── prisma/                 # Database schema definitions and migration history
│   ├── schema/             # Prisma schema, one .prisma file per domain (see AGENTS.md)
│   │   └── schema.prisma   # Generator and datasource only
│   └── migrations/         # Migration history
├── src/                    # Main application source code
│   ├── modules/            # Domain-specific modules (CRM, maintenance, etc.)
│   ├── main.ts             # Application entrypoint
│   └── app.module.ts       # Root module definition
├── .env.example            # Template for environment configuration
├── Dockerfile              # Container deployment configuration
└── package.json            # Scripts, metadata, and dependencies
```

## Setup

### 1. Clone the repository

```bash
git clone https://github.com/Geoplan-Philippines/meedo-server.git
cd meedo-server
```

### 2. Install dependencies

This project uses Bun.

```bash
bun install
```

### 3. Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and set these values:

```env
# Basic App Settings
NODE_ENV=development
APP_URL=http://localhost:8000
PORT=8000

# Database Settings
DATABASE_URL="postgresql://postgres:password@localhost:54321/meedo"

# Better Auth Configuration
BETTER_AUTH_SECRET=your-secret-key

# Security & CORS Settings
CORS_ALLOWED_ORIGINS=http://localhost:4200

# Optional: the on-premise biometric agent sends this in the x-biometric-key header (at least 32 characters).
# When unset, the API still starts and biometric agent routes reject all requests (401).
# Generate one with: openssl rand -hex 32
# BIOMETRIC_INGEST_KEY=replace_with_a_random_value_of_at_least_32_characters

# Face Recognition Service
FACE_API_BASE_URL=http://localhost:8001/api/v1
FACE_API_TIMEOUT_MS=8000
```

## Database

### 1. Generate the Prisma client

```bash
bunx prisma generate
```

### 2. Run migrations

```bash
bunx prisma migrate dev
```

### 3. Enable pgvector

Run this SQL in the database, with pgAdmin, psql, or another SQL client:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

To wipe the schema and reapply migrations:

```bash
bunx prisma migrate reset
```

## pgvector on Windows

If StackBuilder does not include `pgvector`, install the binary yourself.

1. Download the precompiled zip that matches your PostgreSQL version, for example `vector.v0.8.2-pg18.zip`. Ask the team if you need the binary.
2. Extract the zip.
3. Copy the extracted folders into the PostgreSQL install directory, usually `C:\Program Files\PostgreSQL\<version>\`:
    * `bin/` into `C:\Program Files\PostgreSQL\<version>\bin\`
    * `lib/` into `C:\Program Files\PostgreSQL\<version>\lib\`
    * `share/` into `C:\Program Files\PostgreSQL\<version>\share\`
4. Restart the service. Open `services.msc`, find `postgresql-x64-<version>`, and restart it.
5. Connect to the database and run:

    ```sql
    CREATE EXTENSION IF NOT EXISTS vector;
    ```

## Run the server

### Development, with reload

```bash
bun run start:dev
```

### Production

```bash
bun run build
bun run start:prod
```

The process listens on the configured port. Defaults:

* Server: [http://localhost:8000](http://localhost:8000)
* API base: [http://localhost:8000/api/v1](http://localhost:8000/api/v1)

## Health check

| Method | Endpoint | What it checks |
| :--- | :--- | :--- |
| GET | `/api/v1/health` | Database connectivity and critical services |

## Platform admin and the internal API

Platform admins run the whole installation: they create organizations and
their owners, add users, and suspend or reactivate organizations. The role is
`users.platform_role = 'platform_admin'`, separate from organization roles.

### Create the first platform admin

Run this once per environment. It reads three values from the shell only (never
from `.env`), refuses if a platform admin already exists, and refuses a password
under 12 characters. An existing user with the email is promoted and keeps their
password.

```bash
export PLATFORM_ADMIN_EMAIL=admin@example.com
export PLATFORM_ADMIN_NAME="Platform Admin"
read -rs PLATFORM_ADMIN_PASSWORD && export PLATFORM_ADMIN_PASSWORD   # not saved in shell history
bun run platform:bootstrap
```

In the deployed container, pass the values from the host shell:

```bash
docker exec -e PLATFORM_ADMIN_EMAIL -e PLATFORM_ADMIN_NAME -e PLATFORM_ADMIN_PASSWORD <api-container> bun run platform:bootstrap
```

### Internal routes

All under `/api/v1/internal`. Each needs a signed-in platform admin (401 signed
out, 403 for anyone else) and allows 10 requests a minute per route. Every
change is written to `platform_audit_logs`.

| Method | Path | Body or query |
| :--- | :--- | :--- |
| POST | `/organizations` | `name`, optional `slug`, `owner: { name, email, password }` |
| GET | `/organizations` | `page`, `limit`, `search`, `sortOrder` |
| GET | `/organizations/:id` | |
| POST | `/organizations/:id/users` | `email`, `role` (`owner`, `admin`, `member`), optional `teamId`; `name` and `password` for a new user |
| POST | `/organizations/:id/suspend` | `reason` |
| POST | `/organizations/:id/reactivate` | |
| GET | `/audit-logs` | `page`, `limit`, `action`, `organizationId` |

Organizations are created only here: `POST /api/v1/auth/organization/create`
answers 404. A suspended organization's members can still sign in, but every
org-scoped request answers 403 `This organization is suspended` and the
notifications websocket refuses them.

## Auth and invitations

Invitations are created by org admins (`POST /api/v1/admin/invite-member`) and emailed to the invitee.
A signed-in user who has not yet accepted can retrieve their own pending invitations without selecting an organization first:

| Method | Endpoint | Auth |
| :--- | :--- | :--- |
| GET | `/api/v1/admin/invitations/mine` | Signed in (no active organization required) |

Response: `{ data: [ { id, organizationName, role, expiresAt } ] }` — empty array when none pending.
The invite guard (`auth.hooks.ts → inviteGuardHook`) rejects new Google sign-ins whose email has no pending, unexpired invitation; existing users are unaffected.

## Tests

```bash
bun run test               # Jest unit and HTTP tests
bun run test:integration   # Bun: real better-auth organization creation and hooks
```

## Before you start

* PostgreSQL has to be running before the API starts.
* Check the port in `DATABASE_URL` (`5432`, or `54321` when Postgres runs in Docker).
* Register `pgvector` in the database, or face recognition will not run.
* Do not commit real credentials. Use a strong random `BETTER_AUTH_SECRET` in staging and production.
* Set `BIOMETRIC_INGEST_KEY` (>= 32 characters) in environments that use the on-premise biometric sync agent; when unset, biometric agent routes reject all requests with 401.
