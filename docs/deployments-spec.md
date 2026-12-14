# Deployments and the deployment report

Status: agreed, 2026-12-13. Every scope decision is locked. Section 13 lists the last ones that were resolved.

Spans `meedo-server` and `meedo-client`.

## 1. Goal

Some Geoplan employees work for a client (for example Meralco, which contracts "4 people for 6 months"). This feature has two goals:

1. **Separation.** Record which days each person worked for a client and which were internal, and show that split across Meedo.
2. **Deployment report.** For a client and date range, list each deployed person's approved timesheet hours, checked day by day against their attendance. Export it as PDF and Excel.

Billing math happens in a separate system. Meedo only reports hours.

Copy rule: no user-facing text may describe the report as a way to defend or justify billing.

## 2. Scope

**In scope**

- Deployments: a client contract and the employees deployed under it, each with dates.
- "Working for" choice at clock-in, and one account per attendance day (Internal or one deployment).
- Remove the automatic clock-out.
- Overnight shifts: a clock-out closes the open clock-in even after midnight.
- Punch corrections: employee requests, admin approval, and direct admin corrections, all with a required reason.
- Showing the separation on the users list, attendance roster and history, timesheet week view, and payroll export.
- Deployment report: on-screen view, Excel export, PDF export.

**Out of scope**

- Split days (part internal, part client).
- Lunch deduction. Admins deduct lunch in their own system.
- Money: rates, amounts, invoices, billing periods.
- OT, night differential and holiday premium rules. Hours are shown split by type, but nothing is priced.
- Client-issued employee IDs. Meedo uses the regular employee code.
- Client logins. The client receives the PDF.
- Per-client schedules. Planned for the next phase.
- Data Privacy Act review of sharing GPS with clients. Planned for later.
- Closing the API back-dating gap in `POST /attendance/events` (deferred; see 13.1).
- Backfilling client days from before go-live. Admins do this by hand with corrections.

## 3. Terms

| Term | Meaning |
| :--- | :--- |
| Deployment | A contract with a client to supply people for a period. Example: "Meralco manpower 2026", Jan 1 – Jun 30. |
| Deployed employee | A person on a deployment, with their own start and end dates inside it. |
| Working for | The account an attendance day is charged to: **Internal** or one deployment. Shown to users with the client's display name. |
| Client day | An attendance day charged to a deployment. |
| Open day | An attendance day that has a clock-in but no closing clock-out yet. |

## 4. Data model

### 4.1 New domain file: `prisma/schema/deployments.prisma`

Add this file to the table in `AGENTS.md`. Back-relations go in `organization.prisma` (Organization, Member), `projects.prisma` (Client) and `auth.prisma` (User).

```prisma
model Deployment {
  id                String   @id @default(uuid())
  organizationId    String   @map("organization_id")
  clientId          String   @map("client_id")          // Client, onDelete: Restrict
  name              String
  startDate         DateTime @map("start_date")         // calendar date
  endDate           DateTime @map("end_date")           // calendar date, inclusive
  headcount         Int?
  notes             String?  @db.Text
  isArchived        Boolean  @default(false) @map("is_archived")
  archivedAt        DateTime? @map("archived_at")
  createdAt / updatedAt

  members           DeploymentMember[]
  attendances       Attendance[]

  @@unique([organizationId, name])
  @@index([organizationId, clientId])
  @@map("deployments")
}

model DeploymentMember {
  id                String   @id @default(uuid())
  organizationId    String   @map("organization_id")
  deploymentId      String   @map("deployment_id")      // onDelete: Cascade
  userId            String   @map("user_id")            // onDelete: Cascade
  startDate         DateTime @map("start_date")
  endDate           DateTime @map("end_date")           // inclusive
  createdAt / updatedAt

  @@index([deploymentId])
  @@index([organizationId, userId, startDate, endDate])
  @@map("deployment_members")
}
```

Validation, done in the service because Prisma can't express it:

- A deployment's `startDate` must be on or before its `endDate`.
- A member's dates must fall inside the deployment's dates.
- One person's windows in the same deployment must not overlap.
- Windows in different deployments may overlap. A person can be on two clients at once and chooses at clock-in.
- An admin can't shrink or remove a member window if that would leave client days outside it. The error message gives the count and tells the admin to change those days' "Working for" first.
- A deployment with client days can't be deleted, only archived. An archived deployment can't be chosen at clock-in.

### 4.2 Changes to attendance (`attendance.prisma`)

```prisma
model AttendanceEvent {
  // existing fields …
  attendanceDate     DateTime  @map("attendance_date")   // the attendance day this punch belongs to (same convention as Attendance.date)
  deploymentId       String?   @map("deployment_id")     // "Working for" chosen on an app clock-in; null otherwise
  voidedAt           DateTime? @map("voided_at")
  voidedByMemberId   String?   @map("voided_by_member_id")
  voidReason         String?   @map("void_reason")
  correctionId       String?   @map("correction_id")     // set when the punch came from a correction
  @@index([employeeId, attendanceDate])
}

model Attendance {
  // existing fields …
  deploymentId       String?   @map("deployment_id")     // null = Internal; onDelete: Restrict
  sessionOpenedAt    DateTime? @map("session_opened_at") // start of the still-open session; null once the day is closed
  @@index([deploymentId, date])
}

enum AttendanceOrigin {
  BIOMETRICS
  MANUAL
  AUTO          // legacy rows only; nothing writes AUTO any more
  CORRECTION
}
```

New model, also in `attendance.prisma`:

```prisma
model AttendanceCorrection {
  id                    String   @id @default(uuid())
  organizationId        String   @map("organization_id")
  employeeId            String   @map("employee_id")          // User
  kind                  AttendanceCorrectionKind
  status                AttendanceCorrectionStatus @default(PENDING)

  // ADD_PUNCH
  eventType             AttendanceEventType? @map("event_type")
  timestamp             DateTime?
  // VOID_PUNCH
  targetEventId         String?  @map("target_event_id")
  // CHANGE_ACCOUNT (and the account for an added IN punch)
  attendanceDate        DateTime? @map("attendance_date")
  setsWorkingFor        Boolean  @default(false) @map("sets_working_for") // false: an added clock-in leaves the account as recorded
  deploymentId          String?  @map("deployment_id")        // null = Internal (when setsWorkingFor)

  reason                String   @db.Text                     // required
  requestedByMemberId   String   @map("requested_by_member_id")
  decidedByMemberId     String?  @map("decided_by_member_id")
  decidedAt             DateTime? @map("decided_at")
  decisionNote          String?  @map("decision_note")        // required on reject
  createdAt / updatedAt

  @@index([organizationId, status, createdAt])
  @@index([employeeId])
  @@map("attendance_corrections")
}

enum AttendanceCorrectionKind   { ADD_PUNCH  VOID_PUNCH  CHANGE_ACCOUNT }
enum AttendanceCorrectionStatus { PENDING  APPROVED  REJECTED  CANCELLED }
```

Rules for punches:

- Punches are never edited or deleted. A wrong punch is voided, and every read and recompute ignores voided punches.
- A corrected time is a new punch with `origin = CORRECTION`, linked to its correction.

### 4.3 Audit and notifications

`audit.prisma`:

- `AuditModule` gains `DEPLOYMENTS`.
- `AuditAction` gains `DEPLOYMENT_CREATED`, `DEPLOYMENT_UPDATED`, `DEPLOYMENT_ARCHIVED`, `DEPLOYMENT_RESTORED`, `DEPLOYED_EMPLOYEE_ADDED`, `DEPLOYED_EMPLOYEE_CHANGED`, `DEPLOYED_EMPLOYEE_REMOVED`, `CORRECTION_REQUESTED` and `CORRECTION_REJECTED`.
- Applied corrections reuse `ATTENDANCE_CORRECTION`. Report exports reuse `EXPORTED`.

`NOTIFICATION_TYPES` gains:

- `attendanceCorrectionRequested`, sent to owners and admins.
- `attendanceCorrectionApproved`, sent to the employee.
- `attendanceCorrectionRejected`, sent to the employee.

### 4.4 Date conventions

- `Attendance.date` and `AttendanceEvent.attendanceDate` are the UTC instant of Manila midnight.
- `TimesheetEntry.workDate` and the deployment dates are calendar dates.
- The report joins on `YYYY-MM-DD` keys in Asia/Manila. Never compare the raw values directly.

## 5. Attendance changes

### 5.1 Remove the automatic clock-out

Remove all of the following:

- The cron job: `attendance.scheduler.ts`, and its registration in `attendance.module.ts`.
- `runAutoClockOut`, `createAutoClockOut` and `isOpenSession` in `attendance.service.ts`.
- `AUTO_CLOCK_OUT_HOUR` and `getAutoClockOutInstant`.
- The settings fields `autoClockOutEnabled` and `autoClockOutTime`: from the policy DTO, from Settings → Attendance → Policy (`policy.html`, `policy.ts`), and from the client models.

Today the scheduler ignores those two policy fields and always runs at 18:00, so the toggle has never controlled anything.

Keep the `AUTO` origin and the `AUTO_CLOCK_OUT` audit action so old rows still read correctly. The report labels old AUTO punches "Automatic time-out (legacy)".

### 5.2 Pairing punches into days (overnight shifts)

Today a day is the calendar window 00:00–24:00 in Manila. That breaks overnight shifts: the 06:00 clock-out has no clock-in on its own day and is dropped. The new rule assigns each punch to an attendance day.

Constant: `MAX_SESSION_HOURS = 16`.

Walk an employee's non-voided punches in time order:

| Punch at time *t* | Goes to |
| :--- | :--- |
| App clock-in (`*_IN`) | The open day whose first clock-in is no earlier than *t* − 16 h. If there isn't one, the existing day for *t*'s Manila date, which reopens it. Otherwise a new day dated *t*'s Manila date. |
| Door tap (`OFFICE_ACCESS`) | Any day, open or closed, whose first clock-in is no earlier than *t* − 16 h. The tap is presence only: it never reopens a closed day. Otherwise a new open day. |
| App clock-out (`*_OUT`) | The open day whose first clock-in is no earlier than *t* − 16 h, which it closes. If there isn't one, the clock-out is refused: "No clock-in in the last 16 hours. Request a correction instead." |

How the rule plays out:

- **Overnight.** A 22:00 clock-in and a 06:00 clock-out make one day, dated the clock-in date. A 06:05 door tap on the way out joins that same day.
- **Door taps after clocking out** no longer reopen the day. Today they do, and only the 18:00 automatic clock-out hides it.
- **Abandoned sessions.** If the day an app clock-in joins still has a session open for more than 16 h, that session is abandoned and the clock-in starts a new one, so the next clock-out closes the new session rather than the forgotten one.
- **Stored dates.** `attendanceDate` stores each punch's assigned day.
- **Late or new punches.** Whenever a punch is inserted or voided, re-pair that employee's punches from 24 h before it to 24 h after it. This covers door taps that arrive late because the on-site agent was offline, and corrections. Then recompute every affected day.
- **Concurrency.** Handle each employee's punches one at a time with a transaction-scoped advisory lock on the employee (`pg_advisory_xact_lock(hashtext(employeeId))`). Unlike a row lock, this also covers an employee with no attendance row yet. Deployment edits take a similar lock on `deployment:<id>`.
- **What is materialized.** `firstIn` is the day's first non-OUT punch. `lastOut` is the latest OUT, but only while the day is closed; otherwise it is null. Clocked hours are `lastOut − firstIn`, as today; lunch handling is out of scope.

Every read that uses a timestamp window to find a day's punches must switch to `attendanceDate`:

- `attendance.service.ts`: the daily summary, the roster detail and the recompute.
- `attendance-board.service.ts:315`: "clocked in now". This should be read from open days instead.

### 5.3 Missing time-out

An open day whose session (`Attendance.sessionOpenedAt`) is more than 16 h old is flagged `missingTimeOut`. It shows as **Missing time-out** in attendance views and in the report. A correction fixes it. Nothing closes it automatically.

### 5.4 Corrections

**Employees**

- The clock-in card only ever records "now". There is no back-dating in the UI.
- For a missed punch or a wrong "Working for", the employee files a request from the clock-in page (it also warns about a Missing time-out in the last 7 days) or from the Corrections page:
  - `ADD_PUNCH`: type, time, reason, and "Working for" if the punch is a clock-in.
  - `CHANGE_ACCOUNT`: the day, the new "Working for", and a reason.
- The employee can cancel a request while it is pending.

**Admins (owners and admins)**

- Approve or reject requests on Timekeeping → **Corrections** (`/timekeeping/attendance/corrections`; members see their own requests there). Rejecting requires a note.
- Correct a punch directly from an employee's attendance detail with `ADD_PUNCH`, `VOID_PUNCH` or `CHANGE_ACCOUNT`. A reason is always required. A direct correction is stored as an `AttendanceCorrection` that is approved at creation, so there is one evidence trail.

**When a correction is applied**

- The punch is created or voided, or the day's account is changed.
- The day is re-paired and recomputed.
- An audit entry and a notification are written.
- An `ADD_PUNCH` that can't pair (for example, a clock-out with no open day) can't be approved, and the error says why.
- A `CHANGE_ACCOUNT` to a deployment is only valid if the person was a deployed employee of it on that date and the deployment isn't archived.

## 6. Deployments (admin)

Location: Workspace → Clients → *client* → new **Deployments** tab, next to Projects (`/clients/:clientId/deployments`). Only owners and admins see it. Deployed employees are managed in a side panel opened from the list.

- **List:** name, dates, headcount, people deployed today, archived toggle.
- **Create or edit:** name, start date, end date, headcount (optional), notes.
- **Deployed employees:** add a person with start and end dates (they default to the deployment's dates), edit their dates, or remove them. Rules are in 4.1.
- Every change writes an audit entry (module `DEPLOYMENTS`).

## 7. Clocking in for a client

- `GET /attendance/deployments/active` returns the caller's deployments that are active today and not archived.
- **Empty list:** the clock-in card is unchanged and the day is Internal.
- **One or more deployments:** the card shows **Working for:** Internal, plus each client by display name. Nothing is pre-selected; the choice is required before Office, Field or WFH.
- **Setting the account:**
  - The first app clock-in of the day sets the day's account (`Attendance.deploymentId`). The choice is also saved on the punch (`AttendanceEvent.deploymentId`).
  - Later app clock-ins that day reuse it, and the card shows it read-only.
  - A clock-in that sends a different account gets HTTP 409: "Today is already recorded as working for *X*. Request a correction to change it."
- **Door taps** never set the account. A day with only door taps is Internal. If the person later clocks in through the app for a client, that choice sets the day's account.
- Office, Field and WFH work the same for client days. GPS is captured for app punches, as today.

## 8. Where the separation shows

| Screen | Change |
| :--- | :--- |
| Settings → Users | "Deployment" column (for example "Manila Electric Company · until Jun 30, 2026"), plus a filter: All, Internal only, Deployed, or a specific client. |
| Timekeeping → Attendance roster | "Working for" column for the selected day, plus a filter: All, Internal, or a specific client. |
| Attendance history (own and employee detail) | "Working for" column and the Missing time-out flag: on the roster rows (members see their own), in the employee detail header, and in its "Recent days" list (last 14 days). |
| Timesheet week view | Read-only client badge under the day header on client days. Data comes from the attendance history the page already loads. |
| Timesheet payroll export | "Working for" column in the *Timesheet Details* sheet. Totals are unchanged. |

## 9. Deployment report

Location: Timekeeping → **Deployment report** (`/timekeeping/deployment-report`). Only owners and admins can see or use it.

**Filters**

- Client (required).
- Deployment (optional; all of that client's deployments by default).
- Employee (optional).
- Date range (required; at most 92 days).

### 9.1 Rules

For each deployed employee in scope, and each date that falls in both the range and their deployment window:

| Situation that day | Mark | Hours counted |
| :--- | :--- | :--- |
| Client day, closed, with approved timesheet hours | **Verified** | Approved timesheet hours |
| Client day, closed, with timesheet entries but none approved | **Timesheet not approved** | 0 |
| Client day, closed, no timesheet entries | **No timesheet** | 0 |
| Client day still open, session under 16 h | **In progress** | 0 |
| Client day still open, session over 16 h | **Missing time-out** | 0 |
| No attendance, but approved timesheet hours | **No attendance** | 0 |
| Day charged to Internal or another deployment | Not listed | — |
| No attendance and no timesheet | Not listed | — |

Hour rules:

- Only `APPROVED` timesheet entries count.
- All approved entries on a Verified day count, whatever their project. Each entry's project and work order are shown.
- Hours are split as in the payroll export: Regular, OT, ND, and Rest day.
- `LEAVE` and `OFFSET` entries are listed but never counted.
- "Clocked hours" (last out minus first in) are shown next to each day for comparison and never counted.

### 9.2 Screen

- A summary table, one row per person:
  - Employee and code.
  - Verified days.
  - Regular, OT, ND, Rest day, and total verified hours.
  - Days needing review (every mark except Verified).
- Expanding a row shows its daily rows.
- Buttons: **Export PDF** and **Export Excel**.

### 9.3 PDF

Generated on the server with `pdfmake`, a pure-JS library with tables, page breaks, headers and footers, and no headless browser in the Docker image. Add it with `bun add pdfmake` (team), then run `pnpm import` locally.

1. **Header on every page:**
   - Organization name and logo.
   - The title "Deployment report".
   - The client, the deployment(s), and the date range.
   - "Prepared by *name*" and the generation date and time (Asia/Manila).
   - Page *n* of *m*.
2. **Summary:** the table from 9.2.
3. **Daily record, per person:**
   - Date and weekday.
   - Time in, with mode (Office, Field or WFH, or door tap).
   - Time out, with mode.
   - Clocked hours and timesheet hours.
   - Projects and work orders.
   - The mark.
4. **Timesheet entries, per person:**
   - Date.
   - Project and work order.
   - Description.
   - Hours, with OT and ND flags.
   - Approved by, and the approval date.
5. **Punch log, per person:**
   - Date and time, and the punch type.
   - How it was recorded: Door device, App, Correction, or Automatic time-out (legacy).
   - GPS as latitude/longitude, with a Google Maps link.
   - For corrections: the reason, who requested it, who approved it, and when.

File name: `deployment-report_<client-slug>_<from>_to_<to>.pdf`.

### 9.4 Excel

ExcelJS, styled like the existing timesheet export. It has the same content in four sheets: Summary, Daily record, Timesheet entries, Punch log. The sheets have frozen headers and autofilter. File name: `deployment-report_<client-slug>_<from>_to_<to>.xlsx`.

Every PDF or Excel export writes an audit entry (`DEPLOYMENTS` / `EXPORTED`) that records the filters used.

### 9.5 Locking

The report doesn't lock anything. If timesheet entries are edited after an export, the next export will differ. Admins should lock the timesheet period, an existing feature, before exporting a report they will send.

## 10. API

| Method and path | Who | Purpose |
| :--- | :--- | :--- |
| `GET /deployments?clientId=&includeArchived=` | admin | List deployments |
| `POST /deployments` | admin | Create a deployment |
| `GET /deployments/:id` | admin | Deployment with its employees |
| `PATCH /deployments/:id` | admin | Edit a deployment |
| `POST /deployments/:id/archive` and `/restore` | admin | Archive or restore |
| `POST /deployments/:id/members` | admin | Add an employee with dates |
| `PATCH /deployments/:id/members/:memberId` | admin | Change an employee's dates |
| `DELETE /deployments/:id/members/:memberId` | admin | Remove an employee (only if they have no client days) |
| `GET /deployments/client-options` | any member | Clients that have deployments, for "Working for" filters |
| `GET /attendance/deployments/active?date=&employeeId=` | self; admin for anyone | Deployments active on a day (today by default), for clock-in and the correction form |
| `POST /attendance/events` | self | Gains an optional `deploymentId`, used on clock-ins only |
| `POST /attendance/corrections` | self | Request `ADD_PUNCH` or `CHANGE_ACCOUNT` |
| `GET /attendance/corrections?status=&employeeId=` | self (own) / admin (all) | List requests |
| `POST /attendance/corrections/:id/cancel` | requester | Cancel a pending request |
| `POST /attendance/corrections/:id/approve` | admin | Approve and apply |
| `POST /attendance/corrections/:id/reject` | admin | Reject; a note is required |
| `POST /attendance/admin-corrections` | admin | Apply `ADD_PUNCH`, `VOID_PUNCH` or `CHANGE_ACCOUNT` immediately |
| `GET /deployment-report?clientId=&deploymentId=&employeeId=&from=&to=` | admin | Data for the report screen |
| `GET /deployment-report/export.pdf?…` and `/export.xlsx?…` | admin | Downloads |

Existing responses that gain fields:

- The roster and history responses gain `workingFor` (`{ deploymentId, deploymentName, clientId, clientName } | null`) and `missingTimeOut`.
- `GET /attendance/roster` gains a `workingFor` filter: `internal` or a client id.
- `GET /settings/members` takes `deployment=internal|deployed|<clientId>` and returns `deployments` (the deployments each person is on today).

"Admin" means `ORG_MANAGER_ROLES` (owner, admin).

## 11. Migrations

1. Create `deployments` and `deployment_members`.
2. Add `attendance_date` to `attendance_events`. Backfill it with each punch's Manila calendar date (today's behavior), then make it `NOT NULL`. Add the index.
3. Add `deployment_id`, the void columns and `correction_id` to `attendance_events`.
4. Add `deployment_id` to `attendances`. Existing rows stay null, meaning Internal.
5. Create `attendance_corrections`.
6. Add the new enum values: origin `CORRECTION`, the audit module and actions, and the correction enums.
7. Drop `auto_clock_out_enabled` and `auto_clock_out_time` from `attendance_policies`.

Existing days are not re-paired. History keeps its calendar-day grouping, and pairing applies to new punches.

## 12. Delivery order

Each step can ship on its own.

1. **Attendance foundation:**
   - Remove the automatic clock-out.
   - Add `attendanceDate` and overnight pairing.
   - Add the Missing time-out flag.
   - Add the corrections flow (requests, approvals, admin direct corrections, notifications, audit).

   This step helps internal staff too.
2. **Deployments:**
   - The schema.
   - The Deployments tab on the client page.
   - The "Working for" choice at clock-in.
   - `CHANGE_ACCOUNT`.
3. **Separation on screens:** everything in section 8.
4. **Deployment report:** the screen, the Excel export, then the PDF export.

## 13. Resolved decisions

1. **Back-dating via the API.** `POST /attendance/events` still accepts a past `timestamp`. The UI never sends one. This is deferred to a later fix and is out of scope here.
2. **Office staff and the missing automatic clock-out.** Every employee, including office staff, must clock out in Meedo. Announce this before step 1 ships. Otherwise the first days after release fill up with Missing time-out.
3. **Leave and offset on client days.** They are listed but not counted.
4. **History from before go-live.** Out of scope. Existing Meralco days stay Internal. Admins backfill them manually with `CHANGE_ACCOUNT` corrections.

## 14. Risks

- **Door taps arriving late.** If the on-site agent goes offline, re-pairing within ±24 h fixes the grouping, but a day's mark can change after it was first viewed.
- **More admin work.** Without the automatic clock-out, forgotten clock-outs land in the admin's corrections queue. Requiring everyone to clock out in Meedo (13.2) reduces this but won't eliminate it.
- **Back-dated punches via the API (13.1).** Any signed-in employee can send a past `timestamp` from their own browser session, because the session cookie is already there. Until this is fixed, a punch's `createdAt` is the only sign that it was recorded late.
- **GPS in client PDFs.** This shares employee location data with a third party. Compliance with the Data Privacy Act is deferred, not solved.
