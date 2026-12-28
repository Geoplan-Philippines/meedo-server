import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { AuditModule, Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { PrismaService } from '../../core/database/prisma.service';
import { PaginatedResponse, buildPaginationMeta } from '../../common/responses/paginated-api.response';
import { isOrgAdminRole } from '../../common/constants/org-roles.constants';
import { GetAuditLogsQueryDTO } from './dto/get-audit-logs-query.dto';

const EXPORT_ROW_CAP = 10_000;
const MANILA_TZ = 'Asia/Manila';
const NO_DEPARTMENT = 'NO_DEPARTMENT';

const AUDIT_LOG_INCLUDE = {
  actor: {
    select: { id: true, role: true, user: { select: { id: true, name: true, email: true } } },
  },
  employee: { select: { id: true, name: true, email: true } },
} satisfies Prisma.AuditLogInclude;

type AuditLogRow = Prisma.AuditLogGetPayload<{ include: typeof AUDIT_LOG_INCLUDE }> & {
  departments: { id: string; name: string }[];
};

function toManilaString(date: Date): string {
  return date.toLocaleString('en-PH', {
    timeZone: MANILA_TZ, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

const isFieldDiff = (value: unknown): value is { from: unknown; to: unknown } =>
  value !== null && typeof value === 'object' && 'from' in value && 'to' in value;

/** `field: from → to` for diffs; `field: value` for entries that record plain values. */
function formatChanges(changes: unknown): string {
  if (!changes || typeof changes !== 'object') return '';
  return Object.entries(changes as Record<string, unknown>)
    .map(([field, value]) =>
      isFieldDiff(value)
        ? `${field}: ${JSON.stringify(value.from)} → ${JSON.stringify(value.to)}`
        : `${field}: ${JSON.stringify(value)}`,
    )
    .join('; ');
}

const ENTRY_FIELD_KEYS = new Set(['work_date', 'hours', 'work_type', 'description', 'project', 'location', 'overtime', 'night_diff']);

/** Extract a single field from a changes object (snapshot or diff). Diffs show `before → after`. */
function extractEntryField(changes: unknown, key: string): string {
  if (!changes || typeof changes !== 'object') return '';
  const val = (changes as Record<string, unknown>)[key];
  if (val === null || val === undefined) return '';
  if (isFieldDiff(val)) {
    const from = val.from !== null && val.from !== undefined ? String(val.from) : '—';
    const to = val.to !== null && val.to !== undefined ? String(val.to) : '—';
    return `${from} → ${to}`;
  }
  return String(val);
}

function extractBoolField(changes: unknown, key: string): string {
  const raw = extractEntryField(changes, key);
  if (!raw) return '';
  return raw.replace('true', 'Y').replace('false', 'N');
}

/** Changes that are NOT timesheet-entry fields (e.g. rejection reason, approval details). */
function formatNonEntryChanges(changes: unknown): string {
  if (!changes || typeof changes !== 'object') return '';
  return Object.entries(changes as Record<string, unknown>)
    .filter(([k]) => !ENTRY_FIELD_KEYS.has(k))
    .map(([field, value]) =>
      isFieldDiff(value)
        ? `${field}: ${JSON.stringify(value.from)} → ${JSON.stringify(value.to)}`
        : `${field}: ${JSON.stringify(value)}`,
    )
    .join('; ');
}

@Injectable()
export class AuditLogService {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveMember(organizationId: string, userId?: string) {
    if (!userId) throw new ForbiddenException('Sign in to continue.');
    const member = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { id: true, role: true },
    });
    if (!member) throw new ForbiddenException('You are not a member of this organization.');
    if (!isOrgAdminRole(member.role)) throw new ForbiddenException('Only an organization owner or admin can view the audit log.');
    return member;
  }

  /** Base WHERE that always applies: org, optional module/action filters, date range. */
  private buildBaseWhere(organizationId: string, query: GetAuditLogsQueryDTO): Prisma.AuditLogWhereInput {
    const where: Prisma.AuditLogWhereInput = { organizationId };
    if (query.module) where.module = query.module as AuditModule;
    if (query.action) where.action = query.action;
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to + 'T23:59:59.999Z') } : {}),
      };
    }
    return where;
  }

  /** OR condition that matches entries where `userId` is the employee OR the sole actor. */
  private personCondition(userId: string): Prisma.AuditLogWhereInput {
    return {
      OR: [
        { employeeId: userId },
        { employeeId: null, actorMemberId: { not: null }, actor: { userId } },
      ],
    };
  }

  /** OR condition that matches entries for any user in `userIds`. */
  private deptCondition(userIds: string[]): Prisma.AuditLogWhereInput {
    return {
      OR: [
        { employeeId: { in: userIds } },
        { employeeId: null, actorMemberId: { not: null }, actor: { userId: { in: userIds } } },
      ],
    };
  }

  /** OR condition for members who are NOT in any team for this org. */
  private noDeptCondition(inTeamUserIds: string[]): Prisma.AuditLogWhereInput {
    if (inTeamUserIds.length === 0) return {}; // everyone has no dept — no extra filter
    return {
      OR: [
        {
          AND: [
            { employeeId: { not: null } },
            { NOT: { employeeId: { in: inTeamUserIds } } },
          ],
        },
        {
          employeeId: null,
          actorMemberId: { not: null },
          actor: { userId: { notIn: inTeamUserIds } },
        },
      ],
    };
  }

  /**
   * Resolves the dept WHERE fragment. Returns null if the team has no members
   * (caller should return an empty result set).
   */
  private async buildDeptCondition(
    organizationId: string,
    teamId: string,
  ): Promise<Prisma.AuditLogWhereInput | null> {
    if (teamId === NO_DEPARTMENT) {
      const inTeamUserIds = (
        await this.prisma.teamMember.findMany({
          where: { team: { organizationId } },
          select: { userId: true },
        })
      ).map((tm) => tm.userId);
      return this.noDeptCondition(inTeamUserIds);
    }

    const deptMembers = await this.prisma.teamMember.findMany({
      where: { teamId, team: { organizationId } },
      select: { userId: true },
    });
    if (deptMembers.length === 0) return null;
    return this.deptCondition(deptMembers.map((m) => m.userId));
  }

  private combineWhere(
    base: Prisma.AuditLogWhereInput,
    ...extras: (Prisma.AuditLogWhereInput | null)[]
  ): Prisma.AuditLogWhereInput {
    const valid = extras.filter((e): e is Prisma.AuditLogWhereInput => e !== null && Object.keys(e).length > 0);
    if (valid.length === 0) return base;
    return { ...base, AND: valid };
  }

  private async attachDepartments(rows: AuditLogRow[], organizationId: string): Promise<AuditLogRow[]> {
    const userIds = new Set<string>();
    for (const row of rows) {
      if (row.employeeId) userIds.add(row.employeeId);
      else if (row.actor?.user?.id) userIds.add(row.actor.user.id);
    }
    if (userIds.size === 0) return rows.map((r) => ({ ...r, departments: [] }));

    const teamMembers = await this.prisma.teamMember.findMany({
      where: { userId: { in: [...userIds] }, team: { organizationId } },
      select: { userId: true, team: { select: { id: true, name: true } } },
    });
    const deptsByUser = new Map<string, { id: string; name: string }[]>();
    for (const tm of teamMembers) {
      const list = deptsByUser.get(tm.userId) ?? [];
      list.push({ id: tm.team.id, name: tm.team.name });
      deptsByUser.set(tm.userId, list);
    }
    return rows.map((row) => {
      const uid = row.employeeId ?? row.actor?.user?.id ?? null;
      return { ...row, departments: uid ? (deptsByUser.get(uid) ?? []) : [] };
    });
  }

  async list(
    organizationId: string,
    userId: string | undefined,
    query: GetAuditLogsQueryDTO,
  ): Promise<PaginatedResponse<AuditLogRow>> {
    await this.resolveMember(organizationId, userId);

    const base = this.buildBaseWhere(organizationId, query);
    const personCond = query.employeeId ? this.personCondition(query.employeeId) : null;

    let where: Prisma.AuditLogWhereInput;
    if (query.teamId) {
      const deptCond = await this.buildDeptCondition(organizationId, query.teamId);
      if (deptCond === null) {
        return { data: [], meta: buildPaginationMeta(0, query.page, query.limit) };
      }
      where = this.combineWhere(base, deptCond, personCond);
    } else {
      where = this.combineWhere(base, personCond);
    }

    const { page, limit } = query;
    const [data, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        include: AUDIT_LOG_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const enriched = await this.attachDepartments(data as AuditLogRow[], organizationId);
    return { data: enriched, meta: buildPaginationMeta(total, page, limit) };
  }

  async export(
    organizationId: string,
    userId: string | undefined,
    query: GetAuditLogsQueryDTO,
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string }> {
    await this.resolveMember(organizationId, userId);

    // Ticket activity has its own per-ticket log; exclude it from the Excel export.
    if (query.module === 'TICKETS') return this.emptyExport(organizationId);

    const base = this.buildBaseWhere(organizationId, query);
    if (!query.module) base.module = { not: AuditModule.TICKETS };
    const personCond = query.employeeId ? this.personCondition(query.employeeId) : null;

    let where: Prisma.AuditLogWhereInput;
    if (query.teamId) {
      const deptCond = await this.buildDeptCondition(organizationId, query.teamId);
      if (deptCond === null) return this.emptyExport(organizationId);
      where = this.combineWhere(base, deptCond, personCond);
    } else {
      where = this.combineWhere(base, personCond);
    }

    const total = await this.prisma.auditLog.count({ where });
    if (total > EXPORT_ROW_CAP) {
      throw new BadRequestException(
        `Export exceeds the ${EXPORT_ROW_CAP.toLocaleString()}-row limit. Apply narrower filters.`,
      );
    }

    const rows = await this.prisma.auditLog.findMany({
      where,
      include: AUDIT_LOG_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    const enriched = await this.attachDepartments(rows as AuditLogRow[], organizationId);

    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, slug: true },
    });

    // Resolve filter labels for the summary row
    let deptLabel: string;
    if (!query.teamId) {
      deptLabel = 'All departments';
    } else if (query.teamId === NO_DEPARTMENT) {
      deptLabel = 'No department';
    } else {
      const team = await this.prisma.team.findUnique({ where: { id: query.teamId }, select: { name: true } });
      deptLabel = team?.name ?? query.teamId;
    }
    let personLabel: string | null = null;
    if (query.employeeId) {
      const user = await this.prisma.user.findUnique({
        where: { id: query.employeeId },
        select: { name: true, email: true },
      });
      personLabel = user ? (user.name ?? user.email) : query.employeeId;
    }

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Audit Log');

    sheet.mergeCells('A1:O1');
    sheet.getCell('A1').value = `${org?.name ?? 'Organization'} — Audit Log Export`;
    sheet.getCell('A1').font = { bold: true, size: 13 };

    sheet.mergeCells('A2:O2');
    sheet.getCell('A2').value = `Exported at: ${toManilaString(new Date())} (Asia/Manila)`;

    const filterParts: string[] = [`Department: ${deptLabel}`];
    if (personLabel) filterParts.push(`Person: ${personLabel}`);
    if (query.module) filterParts.push(`Module: ${query.module}`);
    if (query.action) filterParts.push(`Action: ${query.action}`);
    if (query.from) filterParts.push(`From: ${query.from}`);
    if (query.to) filterParts.push(`To: ${query.to}`);
    sheet.mergeCells('A3:O3');
    sheet.getCell('A3').value = `Filters: ${filterParts.join(', ')}`;

    const headerRow = sheet.addRow([
      'When (Asia/Manila)', 'Person', 'Changed by', 'Module', 'Action', 'Department',
      'Work Date', 'Hours', 'Work Type', 'Description', 'Project', 'Location', 'OT', 'ND',
      'Notes',
    ]);
    headerRow.font = { bold: true };
    sheet.columns = [
      { key: 'when', width: 22 },
      { key: 'person', width: 28 },
      { key: 'changedBy', width: 28 },
      { key: 'module', width: 18 },
      { key: 'action', width: 50 },
      { key: 'department', width: 20 },
      { key: 'workDate', width: 14 },
      { key: 'hours', width: 10 },
      { key: 'workType', width: 14 },
      { key: 'description', width: 42 },
      { key: 'project', width: 32 },
      { key: 'location', width: 16 },
      { key: 'ot', width: 8 },
      { key: 'nd', width: 8 },
      { key: 'notes', width: 40 },
    ];

    for (const row of enriched) {
      const person = row.employee ? (row.employee.name || row.employee.email) : '';
      const changedBy = row.actor ? (row.actor.user.name || row.actor.user.email) : 'System';
      const dataRow = sheet.addRow([
        toManilaString(row.createdAt),
        person,
        changedBy,
        row.module,
        row.description,
        (row.departments ?? []).map((d) => d.name).join(', '),
        extractEntryField(row.changes, 'work_date'),
        extractEntryField(row.changes, 'hours'),
        extractEntryField(row.changes, 'work_type'),
        extractEntryField(row.changes, 'description'),
        extractEntryField(row.changes, 'project'),
        extractEntryField(row.changes, 'location'),
        extractBoolField(row.changes, 'overtime'),
        extractBoolField(row.changes, 'night_diff'),
        formatNonEntryChanges(row.changes),
      ]);
      dataRow.getCell(10).alignment = { wrapText: true, vertical: 'top' };
    }

    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const now = new Date().toISOString().slice(0, 10);
    return {
      buffer,
      filename: `audit-log-${org?.slug ?? organizationId}-${now}.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  private async emptyExport(organizationId: string): Promise<{ buffer: Buffer; filename: string; mimeType: string }> {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Audit Log');
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const now = new Date().toISOString().slice(0, 10);
    return { buffer, filename: `audit-log-${organizationId}-${now}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }
}
