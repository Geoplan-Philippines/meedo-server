import { ForbiddenException } from '@nestjs/common';
import { AuditAction, AuditModule, Prisma } from '@prisma/client';
import { isOrgAdminRole } from '../../../common/constants/org-roles.constants';

/** { field: { from, to } } for each field whose value changed. */
export type FieldChanges = Record<string, { from: unknown; to: unknown }>;

/** Keeps only the keys of `next` whose value differs from `current`. */
export function diffFields<T extends Record<string, unknown>>(current: T, next: Partial<T>): FieldChanges {
  const changes: FieldChanges = {};
  for (const [field, to] of Object.entries(next)) {
    if (to !== undefined && to !== current[field]) {
      changes[field] = { from: current[field] ?? null, to };
    }
  }
  return changes;
}

/**
 * Member id of the acting owner/admin. The controllers already guard these edits with
 * @OrgRoles; this repeats the check next to the write so the rule holds for any caller.
 */
export async function resolveAdminActor(
  db: Pick<Prisma.TransactionClient, 'member'>,
  organizationId: string,
  userId: string | undefined,
): Promise<string> {
  const member = userId
    ? await db.member.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        select: { id: true, role: true },
      })
    : null;

  if (!member || !isOrgAdminRole(member.role)) {
    throw new ForbiddenException('Only organization owners and admins can edit projects and clients.');
  }
  return member.id;
}

export type MaintenanceEntityKind = 'project' | 'client';

export async function recordMaintenanceAudit(
  db: Pick<Prisma.TransactionClient, 'auditLog'>,
  params: {
    organizationId: string;
    entityType: MaintenanceEntityKind;
    entityId: string;
    actorMemberId: string;
    changes: FieldChanges;
  },
): Promise<void> {
  const action = params.entityType === 'project' ? AuditAction.PROJECT_FIELD_CHANGED : AuditAction.CLIENT_FIELD_CHANGED;
  await db.auditLog.create({
    data: {
      organizationId: params.organizationId,
      module: AuditModule.CLIENTS_AND_PROJECTS,
      action,
      description: `${params.entityType === 'project' ? 'Project' : 'Client'} field changed`,
      actorMemberId: params.actorMemberId,
      entityType: params.entityType,
      entityId: params.entityId,
      changes: params.changes as Prisma.InputJsonValue,
    },
  });
}

/** Recent audit rows for one entity, newest first, with the actor's name. */
export const MAINTENANCE_AUDIT_HISTORY_LIMIT = 10;

export const MAINTENANCE_AUDIT_SELECT = {
  id: true,
  changes: true,
  createdAt: true,
  actor: { select: { id: true, user: { select: { name: true, email: true } } } },
} satisfies Prisma.AuditLogSelect;

export type MaintenanceAuditEntry = Prisma.AuditLogGetPayload<{ select: typeof MAINTENANCE_AUDIT_SELECT }>;
