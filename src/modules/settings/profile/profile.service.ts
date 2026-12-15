import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { IncomingHttpHeaders } from 'node:http';
import { fromNodeHeaders } from 'better-auth/node';

import { auth } from '../../../core/auth/auth';
import { PrismaService } from '../../../core/database/prisma.service';
import { CloudinaryService } from '../../../shared/cloudinary/cloudinary.service';
import { UpdateMyPasswordDTO, UpdateMyProfileDTO } from './dto/profile.dto';

export interface MyProfileTeamSummary {
  id: string;
  name: string;
  isLead: boolean;
}

export interface MyProfileResponse {
  userId: string;
  memberId: string;
  name: string;
  email: string;
  image: string | null;
  bio: string | null;
  role: string;
  jobTitle: string | null;
  employeeCode: string | null;
  onboardingCompletedAt: string | null;
  hasPassword: boolean;
  teams: MyProfileTeamSummary[];
}

const ORG_MEMBER_REQUIRED_MESSAGE = 'You are not a member of this organization.';

@Injectable()
export class ProfileSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  async getMyProfile(
    organizationId: string,
    userId: string | undefined,
  ): Promise<MyProfileResponse> {
    if (!userId) {
      throw new ForbiddenException(ORG_MEMBER_REQUIRED_MESSAGE);
    }

    const [member, teamMemberships, credentialAccount] = await Promise.all([
      this.prisma.member.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        select: {
          id: true,
          userId: true,
          role: true,
          jobTitle: true,
          bio: true,
          onboardingCompletedAt: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
              employeeCode: true,
            },
          },
        },
      }),
      this.prisma.teamMember.findMany({
        where: {
          userId,
          team: { organizationId },
        },
        select: {
          isLead: true,
          team: { select: { id: true, name: true, sortOrder: true } },
        },
        orderBy: [{ team: { sortOrder: 'asc' } }, { team: { name: 'asc' } }],
      }),
      this.prisma.account.findFirst({
        where: { userId, providerId: 'credential', password: { not: null } },
        select: { id: true },
      }),
    ]);

    if (!member) {
      throw new ForbiddenException(ORG_MEMBER_REQUIRED_MESSAGE);
    }

    return {
      userId: member.user.id,
      memberId: member.id,
      name: member.user.name?.trim() || member.user.email,
      email: member.user.email,
      image: member.user.image ?? null,
      bio: member.bio ?? null,
      role: member.role,
      jobTitle: member.jobTitle ?? null,
      employeeCode: member.user.employeeCode ?? null,
      onboardingCompletedAt: member.onboardingCompletedAt
        ? member.onboardingCompletedAt.toISOString()
        : null,
      hasPassword: Boolean(credentialAccount),
      teams: teamMemberships.map((tm) => ({
        id: tm.team.id,
        name: tm.team.name,
        isLead: tm.isLead,
      })),
    };
  }

  async updateMyProfile(
    organizationId: string,
    userId: string | undefined,
    dto: UpdateMyProfileDTO,
  ): Promise<MyProfileResponse> {
    const member = await this.requireCallerMember(organizationId, userId);

    const userData: { name?: string; image?: string | null } = {};
    const memberData: { bio?: string | null } = {};

    if (dto.name !== undefined) {
      const trimmed = dto.name.trim();
      if (!trimmed) {
        throw new BadRequestException('Name cannot be empty.');
      }
      userData.name = trimmed;
    }

    if (dto.image !== undefined) {
      const normalized = dto.image?.trim() ?? '';
      userData.image = normalized.length > 0 ? normalized : null;
    }

    if (dto.bio !== undefined) {
      const normalized = dto.bio?.trim() ?? '';
      memberData.bio = normalized.length > 0 ? normalized : null;
    }

    await this.prisma.$transaction(async (tx) => {
      if (Object.keys(userData).length > 0) {
        await tx.user.update({
          where: { id: member.userId },
          data: userData,
        });
      }
      if (Object.keys(memberData).length > 0) {
        await tx.member.update({
          where: { id: member.id },
          data: memberData,
        });
      }
    });

    return this.getMyProfile(organizationId, member.userId);
  }

  async uploadMyPhoto(
    organizationId: string,
    userId: string | undefined,
    file: Express.Multer.File,
  ): Promise<{ image: string }> {
    const member = await this.requireCallerMember(organizationId, userId);

    const result = await this.cloudinary.uploadImage(
      file,
      `meedo-v3/avatars/${organizationId}`,
    );

    const updated = await this.prisma.user.update({
      where: { id: member.userId },
      data: { image: result.secure_url },
      select: { image: true },
    });

    return { image: updated.image ?? result.secure_url };
  }

  async clearMyPhoto(
    organizationId: string,
    userId: string | undefined,
  ): Promise<{ image: null }> {
    const member = await this.requireCallerMember(organizationId, userId);

    await this.prisma.user.update({
      where: { id: member.userId },
      data: { image: null },
    });

    return { image: null };
  }

  async updateMyPassword(
    organizationId: string,
    userId: string | undefined,
    dto: UpdateMyPasswordDTO,
    headers: IncomingHttpHeaders,
  ): Promise<{ message: string; hasPassword: true }> {
    const member = await this.requireCallerMember(organizationId, userId);

    const credentialAccount = await this.prisma.account.findFirst({
      where: { userId: member.userId, providerId: 'credential', password: { not: null } },
      select: { id: true },
    });

    const nodeHeaders = fromNodeHeaders(headers);

    if (credentialAccount) {
      if (!dto.currentPassword) {
        throw new BadRequestException('Enter your current password.');
      }
      try {
        await auth.api.changePassword({
          body: {
            currentPassword: dto.currentPassword,
            newPassword: dto.newPassword,
            revokeOtherSessions: false,
          },
          headers: nodeHeaders,
        });
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Current password is incorrect.';
        throw new BadRequestException(msg);
      }
      return { message: 'Password updated.', hasPassword: true };
    }

    const result = await auth.api.setPassword({
      body: { newPassword: dto.newPassword },
      headers: nodeHeaders,
    });
    if (!result) {
      throw new UnauthorizedException('Session not found. Please sign in first.');
    }

    return { message: 'Password set.', hasPassword: true };
  }

  private async requireCallerMember(organizationId: string, userId: string | undefined) {
    if (!userId) {
      throw new ForbiddenException(ORG_MEMBER_REQUIRED_MESSAGE);
    }

    const member = await this.prisma.member.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { id: true, userId: true },
    });
    if (!member) {
      throw new ForbiddenException(ORG_MEMBER_REQUIRED_MESSAGE);
    }
    return member;
  }
}
