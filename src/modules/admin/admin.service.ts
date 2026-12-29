import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { IncomingHttpHeaders } from 'node:http';
import type { Prisma } from '@prisma/client';
import { AuditAction, AuditModule } from '@prisma/client';
import { fromNodeHeaders } from "better-auth/node";

import { auth } from '../../core/auth/auth';
import { env } from '../../core/config/env.config';
import { prisma } from '../../core/database/prisma.client';
import { MailService } from '../../core/mail/mail.service';
import { CloudinaryService } from '../../shared/cloudinary/cloudinary.service';
import { InviteMemberDTO } from './dto/invite-member.dto';
import { OnboardMemberDTO } from './dto/onboard-member.dto';
import { SetPasswordDTO } from './dto/set-password.dto';
import { UpdateMemberDTO } from './dto/update-member.dto';

const INVITE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly mailService: MailService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  // ---------------------------------------------------------------------------
  // Invite flow
  // ---------------------------------------------------------------------------

  async inviteMember(dto: InviteMemberDTO, organizationId: string, inviterId: string) {
    await Promise.all([
      dto.teamId ? this.assertTeamInOrganization(dto.teamId, organizationId) : null,
    ]);

    // Cancel any existing pending invitation for this email in the same org so
    // re-invite gets a fresh 7-day window.
    await prisma.invitation.updateMany({
      where: { email: dto.email, organizationId, status: 'pending' },
      data: { status: 'canceled' },
    });

    const expiresAt = new Date(Date.now() + INVITE_EXPIRY_MS);

    const [invitation, inviter, organization] = await Promise.all([
      prisma.invitation.create({
        data: {
          email: dto.email,
          role: dto.role,
          jobTitle: dto.jobTitle || null,
          status: 'pending',
          expiresAt,
          inviterId,
          organizationId,
          teamId: dto.teamId ?? null,
        },
      }),
      prisma.user.findUnique({ where: { id: inviterId }, select: { name: true } }),
      prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } }),
    ]);

    await this.logUsersAndRoles(organizationId, inviterId, AuditAction.INVITE_SENT, `Invite sent to ${dto.email} (${dto.role ?? 'member'})`);

    if (!env.CLIENT_URL) {
      return {
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
        acceptUrl: null,
        emailSent: false,
        emailError: 'CLIENT_URL is not configured',
      };
    }

    const acceptUrl = `${env.CLIENT_URL}/invite/${invitation.id}`;

    const mailResult = await this.mailService.sendInvitationEmail({
      to: invitation.email,
      inviterName: inviter?.name ?? 'A team admin',
      organizationName: organization?.name ?? 'your organization',
      role: invitation.role ?? 'member',
      acceptUrl,
      expiresAt,
    });

    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      acceptUrl,
      emailSent: mailResult.sent,
      ...(mailResult.error ? { emailError: mailResult.error } : {}),
    };
  }

  async getMyInvitations(userEmail: string) {
    const invitations = await prisma.invitation.findMany({
      where: {
        email: { equals: userEmail, mode: 'insensitive' },
        status: 'pending',
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        role: true,
        expiresAt: true,
        organization: { select: { name: true } },
      },
    });

    return invitations.map((inv) => ({
      id: inv.id,
      organizationName: inv.organization.name,
      role: inv.role ?? 'member',
      expiresAt: inv.expiresAt,
    }));
  }

  async listInvitations(organizationId: string) {
    return prisma.invitation.findMany({
      where: { organizationId, status: 'pending' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true } },
      },
    });
  }

  async cancelInvitation(invitationId: string, organizationId: string, actorUserId?: string) {
    const invitation = await prisma.invitation.findFirst({
      where: { id: invitationId, organizationId },
      select: { id: true, status: true, email: true },
    });

    if (!invitation) throw new NotFoundException('Invitation not found');
    if (invitation.status !== 'pending') throw new BadRequestException('This invitation is no longer pending.');

    await prisma.invitation.update({
      where: { id: invitationId },
      data: { status: 'canceled' },
    });

    if (actorUserId) {
      await this.logUsersAndRoles(organizationId, actorUserId, AuditAction.INVITE_REVOKED, `Invite revoked for ${invitation.email}`);
    }
  }

  async getInvitationDetails(invitationId: string) {
    const invitation = await prisma.invitation.findUnique({
      where: { id: invitationId },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        expiresAt: true,
        user: { select: { name: true } },
      },
    });

    if (!invitation) throw new NotFoundException('Invitation not found');

    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expiresAt,
      inviterName: invitation.user?.name ?? null,
    };
  }

  async getInvitationPreview(invitationId: string) {
    const invitation = await prisma.invitation.findUnique({
      where: { id: invitationId },
      select: {
        email: true,
        role: true,
        jobTitle: true,
        status: true,
        expiresAt: true,
        user: { select: { name: true } },
        organization: { select: { name: true } },
        team: { select: { name: true } },
      },
    });

    if (!invitation) throw new NotFoundException('Invitation not found');

    if (invitation.status === 'accepted') {
      throw new GoneException({ reason: 'accepted', message: 'Invitation already accepted' });
    }
    if (invitation.status === 'canceled') {
      throw new GoneException({ reason: 'canceled', message: 'Invitation was canceled' });
    }
    if (new Date(invitation.expiresAt) < new Date()) {
      throw new GoneException({ reason: 'expired', message: 'Invitation has expired' });
    }

    return {
      email: invitation.email,
      role: invitation.role ?? 'member',
      jobTitle: invitation.jobTitle ?? null,
      teamName: invitation.team?.name ?? null,
      expiresAt: invitation.expiresAt,
      inviterName: invitation.user?.name ?? 'A team admin',
      organizationName: invitation.organization.name,
    };
  }

  // ---------------------------------------------------------------------------
  // Password management
  // ---------------------------------------------------------------------------

  async setPassword(dto: SetPasswordDTO, headers: IncomingHttpHeaders) {
    const result = await auth.api.setPassword({
      body: { newPassword: dto.newPassword },
      headers: fromNodeHeaders(headers),
    });

    if (!result) {
      throw new UnauthorizedException('Session not found. Please sign in first.');
    }

    return { message: 'Password saved.' };
  }

  // ---------------------------------------------------------------------------
  // Member management (kept for backward compatibility with existing tests)
  // ---------------------------------------------------------------------------

  async onboardMember(dto: OnboardMemberDTO, organizationId: string) {
    await Promise.all([
      dto.weeklyScheduleId ? this.assertScheduleInOrganization(dto.weeklyScheduleId, organizationId) : null,
      dto.teamId ? this.assertTeamInOrganization(dto.teamId, organizationId) : null,
      this.assertIdentifiersAvailable({ employeeCode: dto.employeeCode, biometricsId: dto.biometricsId }),
    ]);

    const { user } = await auth.api.signUpEmail({
      body: {
        name: dto.name,
        email: dto.email,
        password: dto.password,
      },
    });

    try {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          employeeCode: dto.employeeCode,
          ...(dto.biometricsId ? { biometricsId: dto.biometricsId } : {}),
        },
      });

      const member = await (auth.api as any).addMember({
        body: {
          userId: user.id,
          role: dto.role ?? 'member',
          organizationId,
          teamId: dto.teamId,
        },
      });

      if (dto.weeklyScheduleId) {
        await prisma.employeeScheduleAssignment.create({
          data: {
            organizationId,
            userId: user.id,
            weeklyScheduleId: dto.weeklyScheduleId,
          },
        });
      }

      return {
        user: {
          ...user,
          employeeCode: dto.employeeCode,
          biometricsId: dto.biometricsId || null,
        },
        member,
      };
    } catch (error) {
      await prisma.user.delete({ where: { id: user.id } }).catch((cleanupError) => {
        this.logger.error(
          `Failed to roll back user ${user.id} after addMember failed`,
          cleanupError instanceof Error ? cleanupError.stack : String(cleanupError),
        );
      });
      throw error;
    }
  }

  async getMember(memberId: string, organizationId: string) {
    const member = await prisma.member.findFirst({
      where: { id: memberId, organizationId },
      select: {
        id: true,
        organizationId: true,
        userId: true,
        role: true,
        jobTitle: true,
        bio: true,
        onboardingRequired: true,
        onboardingCompletedAt: true,
        onboardingDismissedAt: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
            employeeCode: true,
            biometricsId: true,
          },
        },
      },
    });

    if (!member) {
      throw new NotFoundException('Organization member not found');
    }

    const [teamMember, scheduleAssignment] = await Promise.all([
      prisma.teamMember.findFirst({
        where: {
          userId: member.userId,
          team: { organizationId },
        },
        orderBy: { createdAt: 'asc' },
        select: { teamId: true, isLead: true, team: { select: { id: true, name: true } } },
      }),
      prisma.employeeScheduleAssignment.findUnique({
        where: { organizationId_userId: { organizationId, userId: member.userId } },
        select: { weeklyScheduleId: true },
      }),
    ]);

    return {
      ...member,
      teamId: teamMember?.teamId ?? null,
      team: teamMember?.team ?? null,
      isLead: teamMember?.isLead ?? false,
      weeklyScheduleId: scheduleAssignment?.weeklyScheduleId ?? null,
    };
  }

  async updateMember(
    memberId: string,
    dto: UpdateMemberDTO,
    organizationId: string,
    callerId: string,
  ) {
    const member = await prisma.member.findFirst({
      where: { id: memberId, organizationId },
      select: {
        id: true,
        userId: true,
        role: true,
        user: { select: { email: true } },
      },
    });

    if (!member) {
      throw new NotFoundException('Organization member not found');
    }

    if (dto.role !== undefined) {
      if (member.userId === callerId) {
        throw new ForbiddenException('You cannot change your own role');
      }
      if (member.role === 'owner') {
        throw new ForbiddenException('The owner role cannot be changed');
      }
    }

    const name = dto.name?.trim();
    if (dto.name !== undefined && !name) {
      throw new BadRequestException('Enter a name.');
    }

    await Promise.all([
      dto.teamId ? this.assertTeamInOrganization(dto.teamId, organizationId) : null,
      dto.weeklyScheduleId ? this.assertScheduleInOrganization(dto.weeklyScheduleId, organizationId) : null,
      this.assertIdentifiersAvailable(
        { employeeCode: dto.employeeCode, biometricsId: this.normalizeOptionalValue(dto.biometricsId) },
        member.userId,
      ),
    ]);

    const userData: Prisma.UserUpdateInput = {
      ...(dto.name !== undefined ? { name } : {}),
      ...(dto.email !== undefined
        ? {
            email: dto.email.trim().toLowerCase(),
            ...(dto.email.trim().toLowerCase() !== member.user.email.toLowerCase()
              ? { emailVerified: false }
              : {}),
          }
        : {}),
      ...(dto.employeeCode !== undefined ? { employeeCode: dto.employeeCode } : {}),
      ...(dto.biometricsId !== undefined
        ? { biometricsId: this.normalizeOptionalValue(dto.biometricsId) }
        : {}),
      ...(dto.image !== undefined
        ? { image: this.normalizeOptionalValue(dto.image) }
        : {}),
    };

    const memberData: Prisma.MemberUpdateInput = {
      ...(dto.role !== undefined ? { role: dto.role } : {}),
      ...(dto.jobTitle !== undefined
        ? { jobTitle: this.normalizeOptionalValue(dto.jobTitle) }
        : {}),
      ...(dto.resetOnboarding === true
        ? {
            onboardingRequired: true,
            onboardingCompletedAt: null,
            onboardingDismissedAt: null,
          }
        : {}),
    };

    const prevRole = member.role;

    await prisma.$transaction(async (transaction) => {
      if (Object.keys(userData).length > 0) {
        await transaction.user.update({
          where: { id: member.userId },
          data: userData,
        });
      }

      if (dto.teamId !== undefined) {
        await transaction.teamMember.deleteMany({
          where: {
            userId: member.userId,
            team: { organizationId },
          },
        });

        if (dto.teamId) {
          await transaction.teamMember.create({
            data: {
              userId: member.userId,
              teamId: dto.teamId,
              isLead: dto.isLead ?? false,
            },
          });
        }
      } else if (typeof dto.isLead === 'boolean') {
        const existingTeamMember = await transaction.teamMember.findFirst({
          where: {
            userId: member.userId,
            team: { organizationId },
          },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        if (existingTeamMember) {
          await transaction.teamMember.update({
            where: { id: existingTeamMember.id },
            data: { isLead: dto.isLead },
          });
        }
      }

      if (dto.weeklyScheduleId !== undefined) {
        if (dto.weeklyScheduleId === null) {
          await transaction.employeeScheduleAssignment.deleteMany({
            where: { organizationId, userId: member.userId },
          });
        } else {
          await transaction.employeeScheduleAssignment.upsert({
            where: { organizationId_userId: { organizationId, userId: member.userId } },
            create: {
              organizationId,
              userId: member.userId,
              weeklyScheduleId: dto.weeklyScheduleId,
            },
            update: { weeklyScheduleId: dto.weeklyScheduleId },
          });
        }
      }

      if (Object.keys(memberData).length > 0) {
        await transaction.member.update({
          where: { id: memberId },
          data: memberData,
        });
      }
    });

    if (dto.role && dto.role !== prevRole) {
      await this.logUsersAndRoles(organizationId, callerId, AuditAction.ROLE_CHANGED, `Role changed: ${prevRole} → ${dto.role}`, {
        changes: { role: { from: prevRole, to: dto.role } },
        entityId: member.userId,
      });
    }

    return this.getMember(memberId, organizationId);
  }

  async deactivateMember(memberId: string, organizationId: string, callerId: string) {
    const member = await prisma.member.findFirst({
      where: { id: memberId, organizationId },
      select: {
        id: true,
        userId: true,
        role: true,
        user: { select: { name: true } },
      },
    });

    if (!member) throw new NotFoundException('Organization member not found');
    if (member.role === 'owner') throw new ForbiddenException('The owner cannot be deactivated.');
    if (member.userId === callerId) throw new ForbiddenException('You cannot deactivate your own account.');

    await prisma.$transaction(async (tx) => {
      await tx.teamMember.deleteMany({
        where: { userId: member.userId, team: { organizationId } },
      });
      await tx.member.delete({ where: { id: memberId } });
      await tx.session.deleteMany({
        where: { userId: member.userId, activeOrganizationId: organizationId },
      });
    });

    await this.logUsersAndRoles(
      organizationId,
      callerId,
      AuditAction.USER_DEACTIVATED,
      `Account deactivated: ${member.user.name ?? member.userId}`,
      { entityId: member.userId },
    );
  }

  async uploadMemberPhoto(
    memberId: string,
    file: Express.Multer.File,
    organizationId: string,
  ): Promise<{ url: string }> {
    const member = await prisma.member.findFirst({
      where: { id: memberId, organizationId },
      select: { id: true },
    });
    if (!member) {
      throw new NotFoundException('Member not found.');
    }

    const result = await this.cloudinary.uploadImage(
      file,
      `meedo-v3/avatars/${organizationId}`,
    );
    return { url: result.secure_url };
  }

  private async assertScheduleInOrganization(
    weeklyScheduleId: string,
    organizationId: string,
  ): Promise<void> {
    const schedule = await prisma.weeklySchedule.findFirst({
      where: { id: weeklyScheduleId, organizationId },
      select: { id: true },
    });
    if (!schedule) {
      throw new BadRequestException('Weekly schedule does not belong to the active organization');
    }
  }

  private async assertTeamInOrganization(teamId: string, organizationId: string): Promise<void> {
    const team = await prisma.team.findFirst({
      where: { id: teamId, organizationId },
      select: { id: true },
    });
    if (!team) {
      throw new BadRequestException('Team does not belong to the active organization');
    }
  }

  private async assertIdentifiersAvailable(
    fields: { employeeCode?: string | null; biometricsId?: string | null },
    exceptUserId?: string,
  ): Promise<void> {
    const notSelf = exceptUserId ? { id: { not: exceptUserId } } : {};
    const [codeOwner, biometricsOwner] = await Promise.all([
      fields.employeeCode
        ? prisma.user.findFirst({ where: { employeeCode: fields.employeeCode, ...notSelf }, select: { id: true } })
        : null,
      fields.biometricsId
        ? prisma.user.findFirst({ where: { biometricsId: fields.biometricsId, ...notSelf }, select: { id: true } })
        : null,
    ]);
    if (codeOwner) {
      throw new ConflictException(`Employee code ${fields.employeeCode} is already assigned to another user.`);
    }
    if (biometricsOwner) {
      throw new ConflictException(`Biometrics ID ${fields.biometricsId} is already assigned to another user.`);
    }
  }

  private normalizeOptionalValue(value: string | null | undefined): string | null {
    return value?.trim() || null;
  }

  private async logUsersAndRoles(
    organizationId: string,
    actorUserId: string,
    action: AuditAction,
    description: string,
    extra?: { changes?: Record<string, unknown>; entityId?: string },
  ): Promise<void> {
    const actor = await prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId: actorUserId } },
      select: { id: true },
    });
    await prisma.auditLog.create({
      data: {
        organizationId,
        module: AuditModule.USERS_AND_ROLES,
        action,
        description,
        actorMemberId: actor?.id ?? null,
        entityType: extra?.entityId ? 'user' : null,
        entityId: extra?.entityId ?? null,
        changes: extra?.changes ? (extra.changes as any) : undefined,
      },
    });
  }
}
