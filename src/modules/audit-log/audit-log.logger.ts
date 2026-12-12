import { Injectable } from '@nestjs/common';
import { AuditAction, AuditModule, Prisma } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';

export interface AuditLogParams {
  organizationId: string;
  module: AuditModule;
  action: AuditAction;
  description: string;
  actorMemberId?: string | null;
  employeeId?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  changes?: Record<string, unknown> | null;
}

@Injectable()
export class AuditLogLogger {
  constructor(private readonly prisma: PrismaService) {}

  async log(params: AuditLogParams, tx?: Prisma.TransactionClient): Promise<void> {
    const db = tx ?? this.prisma;
    await db.auditLog.create({
      data: {
        organizationId: params.organizationId,
        module: params.module,
        action: params.action,
        description: params.description,
        actorMemberId: params.actorMemberId ?? null,
        employeeId: params.employeeId ?? null,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
        changes: params.changes ? (params.changes as Prisma.InputJsonValue) : undefined,
      },
    });
  }
}
