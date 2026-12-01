import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { auth } from '../../core/auth/auth';
import { prisma } from '../../core/database/prisma.client';
import { OnboardMemberDTO } from './dto/onboard-member.dto';
import { UpdateMemberDTO } from './dto/update-member.dto';

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  async onboardMember(dto: OnboardMemberDTO, organizationId: string) {
    // Check everything that can be checked before the account exists, so a bad
    // request fails fast with a clear message instead of creating a user and
    // rolling it back.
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
      // better-auth's sign-up only accepts name/email/password, so persist the
      // employee code and biometrics ID separately. A unique-constraint clash
      // (a concurrent onboarding took the code) rolls back the user below.
      await prisma.user.update({
        where: { id: user.id },
        data: {
          employeeCode: dto.employeeCode,
          ...(dto.biometricsId ? { biometricsId: dto.biometricsId } : {}),
        },
      });

      const member = await auth.api.addMember({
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
      // Roll back the orphaned user, but never let a cleanup failure mask the
      // original addMember error the caller actually needs to see.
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
        createdAt: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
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
        select: { teamId: true, team: { select: { id: true, name: true } } },
      }),
      prisma.employeeScheduleAssignment.findUnique({
        where: { organizationId_userId: { organizationId, userId: member.userId } },
        select: { weeklyScheduleId: true },
      }),
    ]);

    return {
      ...member,
      teamId: teamMember?.teamId ?? null,
      // Lets the edit form show the team without loading every team.
      team: teamMember?.team ?? null,
      weeklyScheduleId: scheduleAssignment?.weeklyScheduleId ?? null,
    };
  }

  async updateMember(
    memberId: string,
    dto: UpdateMemberDTO,
    organizationId: string,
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

    const name = dto.name?.trim();
    if (dto.name !== undefined && !name) {
      throw new BadRequestException('Name cannot be empty');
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
    };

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
            },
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
    });

    return this.getMember(memberId, organizationId);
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

  /**
   * Employee codes and biometrics IDs are unique per user. Checking first turns
   * a database unique-constraint error into a message the admin can act on.
   * `exceptUserId` skips the member being edited.
   */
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
}
