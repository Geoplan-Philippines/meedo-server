# Agent rules

## Prisma schema

The schema is split by domain in `prisma/schema/`. `prisma.config.ts` points at the folder, and Prisma reads every `.prisma` file in it.

- `schema.prisma` holds only the generator and datasource. Never add models or enums to it.
- Put a new model or enum in the file for its domain:

  | File | Holds |
  | :--- | :--- |
  | `auth.prisma` | Better Auth users, sessions, accounts, verifications |
  | `organization.prisma` | Organizations, teams, team members, members, invitations |
  | `attendance.prisma` | Attendance events and days, face recognition, policies, shifts, schedules, holidays |
  | `timesheet.prisma` | Timesheet entries, period locks, timesheet audit log |
  | `tickets.prisma` | Tickets, statuses, categories, assignees, relations, comments, activity, SLA policies, client intake links |
  | `projects.prisma` | Projects, clients, project members, maintenance audit log |
  | `crm.prisma` | Leads, newsletter subscribers and campaigns, custom fields, integration keys, webhooks |
  | `notifications.prisma` | Notifications |
  | `audit.prisma` | The unified audit log |
  | `deployments.prisma` | Client deployments and the people deployed under them |
  | `onboarding.prisma` | Organization staff onboarding content, rules, benefits, and walkthroughs |
  | `platform.prisma` | The platform audit log of platform-admin actions (internal API) |

- An enum goes in the same file as the model that owns it.
- A model's back-relation fields stay in the other model's file. For example, a new CRM model adds its `Organization` back-relation in `organization.prisma`.
- A new domain gets its own kebab-case `<domain>.prisma` file. Add it to this table.
