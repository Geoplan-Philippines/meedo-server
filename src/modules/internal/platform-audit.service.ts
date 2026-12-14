import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../core/database/prisma.service';
import { PaginatedResponse } from '../../common/responses/paginated-api.response';
import { pageArgs, toPage } from '../../common/utils/pagination.util';
import { PlatformActor } from './current-platform-actor.decorator';
import { GetPlatformAuditLogsQueryDTO } from './dto/get-platform-audit-logs-query.dto';
import { PlatformAuditAction } from './platform.constants';

/** Metadata keys that could carry a secret. Dropped before saving, whatever the caller sends. */
const SECRET_KEY_PATTERN = /password|secret|token|hash/i;

const PLATFORM_AUDIT_LOG_SELECT = {
  id: true,
  action: true,
  metadata: true,
  ipAddress: true,
  createdAt: true,
  actor: { select: { id: true, name: true, email: true } },
  targetOrganization: { select: { id: true, name: true, slug: true } },
  targetUser: { select: { id: true, name: true, email: true } },
} satisfies Prisma.PlatformAuditLogSelect;

export type PlatformAuditLogView = Prisma.PlatformAuditLogGetPayload<{ select: typeof PLATFORM_AUDIT_LOG_SELECT }>;

export interface PlatformAuditEntry {
  action: PlatformAuditAction;
  actor: PlatformActor;
  targetOrganizationId?: string | null;
  targetUserId?: string | null;
  metadata?: Record<string, unknown>;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

/** Copy of `metadata` without keys that look like secrets, in nested objects too. */
export function omitSecrets(metadata: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(metadata)
      .filter(([key]) => !SECRET_KEY_PATTERN.test(key))
      .map(([key, value]) => [key, isPlainObject(value) ? omitSecrets(value) : value]),
  );
}

@Injectable()
export class PlatformAuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Writes one platform_audit_logs row; pass a transaction client to commit it with the change. */
  async recordPlatformAction(
    entry: PlatformAuditEntry,
    db: Pick<Prisma.TransactionClient, 'platformAuditLog'> = this.prisma,
  ): Promise<void> {
    await db.platformAuditLog.create({
      data: {
        action: entry.action,
        actorUserId: entry.actor.userId || null,
        ipAddress: entry.actor.ipAddress,
        targetOrganizationId: entry.targetOrganizationId ?? null,
        targetUserId: entry.targetUserId ?? null,
        metadata: entry.metadata ? (omitSecrets(entry.metadata) as Prisma.InputJsonObject) : Prisma.JsonNull,
      },
    });
  }

  /** Newest first, with the actor and targets' names. */
  async getPlatformAuditLogs(query: GetPlatformAuditLogsQueryDTO): Promise<PaginatedResponse<PlatformAuditLogView>> {
    const where: Prisma.PlatformAuditLogWhereInput = {
      ...(query.action ? { action: query.action } : {}),
      ...(query.organizationId ? { targetOrganizationId: query.organizationId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.platformAuditLog.findMany({
        where,
        select: PLATFORM_AUDIT_LOG_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.platformAuditLog.count({ where }),
    ]);
    return toPage(rows, total, query);
  }
}
