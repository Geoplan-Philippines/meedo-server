import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, AuditModule } from '@prisma/client';

import { prisma } from '../../../core/database/prisma.client';
import { CloudinaryService } from '../../../shared/cloudinary/cloudinary.service';
import { AuditLogLogger } from '../../audit-log/audit-log.logger';
import { UpdateOrganizationDTO } from './dto/update-organization.dto';

@Injectable()
export class OrganizationSettingsService {
  constructor(
    private readonly cloudinary: CloudinaryService,
    private readonly auditLogger: AuditLogLogger,
  ) {}

  async getOrganization(organizationId: string) {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, slug: true, logo: true },
    });
    if (!org) throw new NotFoundException('Organization not found');
    return org;
  }

  async updateOrganization(organizationId: string, dto: UpdateOrganizationDTO, actorUserId?: string) {
    const data: { name?: string; logo?: string | null } = {};

    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('Enter a name.');
      data.name = name;
    }

    if (dto.logo !== undefined) {
      data.logo = dto.logo;
    }

    const result = await prisma.organization.update({
      where: { id: organizationId },
      data,
      select: { id: true, name: true, slug: true, logo: true },
    });

    if (actorUserId) {
      const actor = await prisma.member.findUnique({
        where: { organizationId_userId: { organizationId, userId: actorUserId } },
        select: { id: true },
      });
      await this.auditLogger.log({
        organizationId, module: AuditModule.SETTINGS, action: AuditAction.ORGANIZATION_UPDATED,
        description: `Organization settings updated`, actorMemberId: actor?.id ?? null,
        entityType: 'organization', entityId: organizationId,
      });
    }

    return result;
  }

  async uploadLogo(file: Express.Multer.File, organizationId: string) {
    const result = await this.cloudinary.uploadImage(
      file,
      `meedo-v3/org-logos/${organizationId}`,
    );
    return { url: result.secure_url };
  }
}
