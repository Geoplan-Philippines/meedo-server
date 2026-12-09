import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { prisma } from '../../../core/database/prisma.client';
import { CloudinaryService } from '../../../shared/cloudinary/cloudinary.service';
import { UpdateOrganizationDTO } from './dto/update-organization.dto';

@Injectable()
export class OrganizationSettingsService {
  constructor(private readonly cloudinary: CloudinaryService) {}

  async getOrganization(organizationId: string) {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, name: true, slug: true, logo: true },
    });
    if (!org) throw new NotFoundException('Organization not found');
    return org;
  }

  async updateOrganization(organizationId: string, dto: UpdateOrganizationDTO) {
    const data: { name?: string; logo?: string | null } = {};

    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) throw new BadRequestException('Name cannot be empty');
      data.name = name;
    }

    if (dto.logo !== undefined) {
      data.logo = dto.logo;
    }

    return prisma.organization.update({
      where: { id: organizationId },
      data,
      select: { id: true, name: true, slug: true, logo: true },
    });
  }

  async uploadLogo(file: Express.Multer.File, organizationId: string) {
    const result = await this.cloudinary.uploadImage(
      file,
      `meedo-v3/org-logos/${organizationId}`,
    );
    return { url: result.secure_url };
  }
}
