import { prisma } from "../database/prisma.client";

import { SYSTEM_STATUSES } from "src/common/constants/statuses.constants";
import { seedLeadSystemFields, seedSubscriberSystemFields } from "src/modules/crm/field-definitions/system-fields";

/**
 * Rejects new user creation from Google OAuth if the email has no pending invitation.
 * With email sign-up disabled, only Google can create new users, so this effectively
 * makes Google sign-in invite-only. Existing users (email already in DB) bypass this
 * because databaseHooks.user.create.before only fires for brand-new User rows.
 */
export const inviteGuardHook = async (user: { email: string; [key: string]: unknown }): Promise<{ data: typeof user }> => {
  const invitation = await prisma.invitation.findFirst({
    where: {
      email: user.email.toLowerCase(),
      status: 'pending',
      expiresAt: { gt: new Date() },
    },
    select: { id: true },
  });

  if (!invitation) {
    throw new Error(
      'This Google account has not been invited to Meedo. Ask an admin for an invitation.',
    );
  }

  return { data: user };
};

export const sessionHooks = {
  create: {
    before: async (session: { userId: string; activeOrganizationId?: string | null }) => {
      if (session.activeOrganizationId) return { data: session };

      const member = await prisma.member.findFirst({
        where: { userId: session.userId },
        orderBy: { createdAt: 'asc' },
        select: { organizationId: true },
      });

      return {
        data: {
          ...session,
          activeOrganizationId: member?.organizationId ?? null,
        },
      };
    },
  },
};

export const organizationHooks = {
  afterCreateOrganization: async ({ organization }: { organization: { id: string } }) => {
    await prisma.ticketStatus.createMany({
      data: SYSTEM_STATUSES.map((status) => ({
        ...status,
        isSystem: true,
        organizationId: organization.id,
      })),
    });
    await seedLeadSystemFields(prisma, organization.id);
    await seedSubscriberSystemFields(prisma, organization.id);
  },
  afterAcceptInvitation: async ({
    invitation,
    member,
    user,
  }: {
    invitation: { id: string; teamId?: string | null; jobTitle?: string | null };
    member: { id: string };
    user: { id: string };
    organization: { id: string };
  }) => {
    const hasJobTitle = 'jobTitle' in invitation && invitation.jobTitle !== undefined;
    const hasTeamId = 'teamId' in invitation && invitation.teamId !== undefined;

    const invitationRecord =
      hasJobTitle && hasTeamId
        ? {
            jobTitle: typeof invitation.jobTitle === 'string' ? invitation.jobTitle : null,
            teamId: typeof invitation.teamId === 'string' ? invitation.teamId : null,
          }
        : await prisma.invitation.findUnique({
            where: { id: invitation.id },
            select: { jobTitle: true, teamId: true },
          });

    const jobTitle = hasJobTitle
      ? typeof invitation.jobTitle === 'string'
        ? invitation.jobTitle
        : null
      : (invitationRecord?.jobTitle ?? null);
    const teamId = hasTeamId
      ? typeof invitation.teamId === 'string'
        ? invitation.teamId
        : null
      : (invitationRecord?.teamId ?? null);

    await prisma.member.update({
      where: { id: member.id },
      data: {
        onboardingRequired: true,
        ...(jobTitle ? { jobTitle } : {}),
      },
    });

    if (teamId) {
      await prisma.teamMember.upsert({
        where: { teamId_userId: { teamId, userId: user.id } },
        create: { teamId, userId: user.id },
        update: {},
      });
    }
  },
};
