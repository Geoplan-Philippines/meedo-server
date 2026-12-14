import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, AuditModule, Prisma } from '@prisma/client';

import { isOrgAdminRole } from '../../common/constants/org-roles.constants';
import { PrismaService } from '../../core/database/prisma.service';
import { attendanceDayKeyFromCalendarDate } from '../attendance/utils/attendance-day.util';
import { formatCalendarDate, parseCalendarDate } from '../deployments/utils/calendar-date.util';
import { clientDisplayName } from '../maintenance/projects/utils/display-name';
import { ReportSources, buildDeploymentReport } from './deployment-report.builder';
import { DeploymentReport, DeploymentReportFile } from './deployment-report.types';
import { GetDeploymentReportQueryDTO } from './dto/get-deployment-report-query.dto';
import { buildDeploymentReportWorkbook } from './exports/deployment-report-excel';
import { ReportDocumentContext, reportFilename } from './exports/deployment-report-format';
import { buildDeploymentReportPdf } from './exports/deployment-report-pdf';

/** Longest range one report may cover, in days (about a quarter). */
export const MAX_REPORT_DAYS = 92;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Logos are uploaded to Cloudinary; nothing else is fetched for the PDF. */
const LOGO_HOST = 'res.cloudinary.com';
const LOGO_FETCH_TIMEOUT_MS = 5000;
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const PDF_IMAGE_TYPES = ['image/png', 'image/jpeg'];

const PERSON_NAME_SELECT = { user: { select: { name: true, email: true } } } satisfies Prisma.MemberSelect;

type ExportFormat = 'pdf' | 'xlsx';

const EXPORT_MIME_TYPES: Record<ExportFormat, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/**
 * The deployment report: for one client and date range, each deployed person's
 * approved timesheet hours checked day by day against their attendance.
 * Owners and admins only. Every export is audited.
 */
@Injectable()
export class DeploymentReportService {
  private readonly logger = new Logger(DeploymentReportService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getDeploymentReport(
    organizationId: string,
    userId: string,
    query: GetDeploymentReportQueryDTO,
  ): Promise<DeploymentReport> {
    await this.resolveAdmin(organizationId, userId);
    return buildDeploymentReport(await this.loadSources(organizationId, query));
  }

  async exportDeploymentReportPdf(
    organizationId: string,
    userId: string,
    query: GetDeploymentReportQueryDTO,
  ): Promise<DeploymentReportFile> {
    return this.exportDeploymentReport(organizationId, userId, query, 'pdf');
  }

  async exportDeploymentReportExcel(
    organizationId: string,
    userId: string,
    query: GetDeploymentReportQueryDTO,
  ): Promise<DeploymentReportFile> {
    return this.exportDeploymentReport(organizationId, userId, query, 'xlsx');
  }

  private async exportDeploymentReport(
    organizationId: string,
    userId: string,
    query: GetDeploymentReportQueryDTO,
    format: ExportFormat,
  ): Promise<DeploymentReportFile> {
    const admin = await this.resolveAdmin(organizationId, userId);
    const report = buildDeploymentReport(await this.loadSources(organizationId, query));
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { name: true, logo: true },
    });
    const context: ReportDocumentContext = {
      organizationName: organization?.name ?? 'Organization',
      organizationLogo: format === 'pdf' ? await this.loadLogoDataUrl(organization?.logo ?? null) : null,
      preparedBy: admin.name,
      generatedAt: new Date(),
    };

    const buffer = format === 'pdf'
      ? await buildDeploymentReportPdf(report, context)
      : await buildDeploymentReportWorkbook(report, context);

    await this.prisma.auditLog.create({
      data: {
        organizationId,
        module: AuditModule.DEPLOYMENTS,
        action: AuditAction.EXPORTED,
        description: `Deployment report exported (${format.toUpperCase()}) for ${report.client.name}, ${report.from} to ${report.to}`,
        actorMemberId: admin.memberId,
        employeeId: query.employeeId ?? null,
        entityType: 'deployment_report',
        entityId: report.client.id,
        changes: {
          format,
          client: report.client.name,
          deploymentId: query.deploymentId ?? null,
          employeeId: query.employeeId ?? null,
          from: report.from,
          to: report.to,
        },
      },
    });

    return { buffer, filename: reportFilename(report, format), mimeType: EXPORT_MIME_TYPES[format] };
  }

  /* ─── Loading ────────────────────────────────────────── */

  private async loadSources(organizationId: string, query: GetDeploymentReportQueryDTO): Promise<ReportSources> {
    const range = parseRange(query.from, query.to);
    const client = await this.prisma.client.findFirst({
      where: { id: query.clientId, organizationId },
      select: { id: true, displayName: true, customerName: true },
    });
    if (!client) throw new NotFoundException('Client not found.');
    if (query.deploymentId) await this.assertClientDeployment(organizationId, client.id, query.deploymentId);

    const deployments = await this.prisma.deployment.findMany({
      where: {
        organizationId,
        clientId: client.id,
        ...(query.deploymentId ? { id: query.deploymentId } : {}),
        startDate: { lte: range.end },
        endDate: { gte: range.start },
      },
      select: { id: true, name: true, startDate: true, endDate: true, isArchived: true },
      orderBy: [{ startDate: 'asc' }, { name: 'asc' }],
    });
    const members = await this.prisma.deploymentMember.findMany({
      where: {
        deploymentId: { in: deployments.map((deployment) => deployment.id) },
        startDate: { lte: range.end },
        endDate: { gte: range.start },
        ...(query.employeeId ? { userId: query.employeeId } : {}),
      },
      select: {
        deploymentId: true,
        startDate: true,
        endDate: true,
        user: { select: { id: true, name: true, email: true, employeeCode: true } },
      },
    });

    const employeeIds = [...new Set(members.map((member) => member.user.id))];
    const dayKeys = {
      gte: attendanceDayKeyFromCalendarDate(range.start),
      lte: attendanceDayKeyFromCalendarDate(range.end),
    };
    const [attendances, entries, punches] = employeeIds.length === 0
      ? [[], [], []]
      : await Promise.all([
          this.prisma.attendance.findMany({
            where: { employeeId: { in: employeeIds }, date: dayKeys },
            select: {
              employeeId: true,
              date: true,
              firstIn: true,
              lastOut: true,
              billableHours: true,
              sessionOpenedAt: true,
              deploymentId: true,
            },
          }),
          this.prisma.timesheetEntry.findMany({
            where: { organizationId, userId: { in: employeeIds }, workDate: { gte: range.start, lte: range.end } },
            select: {
              id: true,
              userId: true,
              workDate: true,
              hours: true,
              description: true,
              task: true,
              isOvertime: true,
              isNightDifferential: true,
              workType: true,
              status: true,
              approvedAt: true,
              createdAt: true,
              approvedBy: { select: PERSON_NAME_SELECT },
              project: { select: { displayName: true, quoteSubject: true, workOrderNumber: true } },
            },
            orderBy: [{ workDate: 'asc' }, { createdAt: 'asc' }],
          }),
          this.prisma.attendanceEvent.findMany({
            where: { employeeId: { in: employeeIds }, voidedAt: null, attendanceDate: dayKeys },
            select: {
              id: true,
              employeeId: true,
              attendanceDate: true,
              timestamp: true,
              eventType: true,
              origin: true,
              latitude: true,
              longitude: true,
              correction: {
                select: {
                  reason: true,
                  decidedAt: true,
                  requestedBy: { select: PERSON_NAME_SELECT },
                  decidedBy: { select: PERSON_NAME_SELECT },
                },
              },
            },
            orderBy: { timestamp: 'asc' },
          }),
        ]);

    return {
      client: { id: client.id, name: clientDisplayName(client) },
      from: formatCalendarDate(range.start),
      to: formatCalendarDate(range.end),
      now: new Date(),
      deployments,
      members,
      attendances,
      entries,
      punches,
    };
  }

  private async assertClientDeployment(organizationId: string, clientId: string, deploymentId: string): Promise<void> {
    const deployment = await this.prisma.deployment.findFirst({
      where: { id: deploymentId, organizationId, clientId },
      select: { id: true },
    });
    if (!deployment) throw new NotFoundException("That deployment isn't one of this client's.");
  }

  /**
   * The organization logo as a PNG data URL for the PDF header, or null. Only
   * Cloudinary URLs are fetched, converted to PNG by Cloudinary; any failure
   * leaves the logo out rather than failing the export.
   */
  private async loadLogoDataUrl(logoUrl: string | null): Promise<string | null> {
    if (!logoUrl) return null;
    try {
      const url = new URL(logoUrl);
      if (url.protocol !== 'https:' || url.hostname !== LOGO_HOST) return null;
      url.pathname = url.pathname.replace('/image/upload/', '/image/upload/f_png/');

      const response = await fetch(url, { signal: AbortSignal.timeout(LOGO_FETCH_TIMEOUT_MS) });
      const contentType = response.headers.get('content-type')?.split(';')[0].trim() ?? '';
      if (!response.ok || !PDF_IMAGE_TYPES.includes(contentType)) return null;

      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > LOGO_MAX_BYTES) return null;
      return `data:${contentType};base64,${bytes.toString('base64')}`;
    } catch (error) {
      this.logger.warn(`Organization logo left out of the deployment report: ${(error as Error).message}`);
      return null;
    }
  }

  private async resolveAdmin(organizationId: string, userId: string | undefined): Promise<{ memberId: string; name: string }> {
    const member = userId
      ? await this.prisma.member.findUnique({
          where: { organizationId_userId: { organizationId, userId } },
          select: { id: true, role: true, user: { select: { name: true, email: true } } },
        })
      : null;
    if (!member || !isOrgAdminRole(member.role)) {
      throw new ForbiddenException('Only organization owners and admins can view the deployment report.');
    }
    return { memberId: member.id, name: member.user.name?.trim() || member.user.email };
  }
}

function parseRange(from: string, to: string): { start: Date; end: Date } {
  const start = parseCalendarDate(from);
  const end = parseCalendarDate(to);
  if (start.getTime() > end.getTime()) {
    throw new BadRequestException('The start date must be on or before the end date.');
  }
  const days = (end.getTime() - start.getTime()) / DAY_MS + 1;
  if (days > MAX_REPORT_DAYS) {
    throw new BadRequestException(`Choose a range of at most ${MAX_REPORT_DAYS} days.`);
  }
  return { start, end };
}
