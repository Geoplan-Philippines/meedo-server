import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { clientDisplayName } from '../../maintenance/projects/utils/display-name';
import { WorkingFor } from '../constants/attendance.constants';

/** What a day's "Working for" needs from its deployment. */
export const WORKING_FOR_SELECT = {
  id: true,
  name: true,
  client: { select: { id: true, displayName: true, customerName: true } },
} satisfies Prisma.DeploymentSelect;

export type WorkingForDeployment = Prisma.DeploymentGetPayload<{ select: typeof WORKING_FOR_SELECT }>;

export function toWorkingFor(deployment: WorkingForDeployment | null | undefined): WorkingFor | null {
  if (!deployment) return null;
  return {
    deploymentId: deployment.id,
    deploymentName: deployment.name,
    clientId: deployment.client.id,
    clientName: clientDisplayName(deployment.client),
  };
}

/** "Internal" or the client's name, for messages and exports. */
export function workingForLabel(workingFor: WorkingFor | null): string {
  return workingFor ? workingFor.clientName : 'Internal';
}

type DeploymentReader = Pick<Prisma.TransactionClient, 'deployment'>;

/** Unarchived deployments the person is on for a calendar date (UTC-midnight value). */
export function findActiveDeployments(
  db: DeploymentReader,
  organizationId: string,
  userId: string,
  calendarDate: Date,
): Promise<WorkingForDeployment[]> {
  return db.deployment.findMany({
    where: {
      organizationId,
      isArchived: false,
      startDate: { lte: calendarDate },
      endDate: { gte: calendarDate },
      members: { some: { userId, startDate: { lte: calendarDate }, endDate: { gte: calendarDate } } },
    },
    select: WORKING_FOR_SELECT,
    orderBy: { name: 'asc' },
  });
}

/** The deployment, if the person may charge `calendarDate` to it; otherwise a 400 that says why. */
export async function assertDeploymentActiveForEmployee(
  db: DeploymentReader,
  organizationId: string,
  userId: string,
  deploymentId: string,
  calendarDate: Date,
): Promise<WorkingForDeployment> {
  const active = await findActiveDeployments(db, organizationId, userId, calendarDate);
  const deployment = active.find((candidate) => candidate.id === deploymentId);
  if (!deployment) {
    throw new BadRequestException(
      `This person isn't on that deployment on ${calendarDate.toISOString().slice(0, 10)}. Choose Internal or one of their active deployments.`,
    );
  }
  return deployment;
}
