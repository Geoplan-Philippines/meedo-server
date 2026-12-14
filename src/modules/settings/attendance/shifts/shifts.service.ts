import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Shift } from '@prisma/client';

import { PrismaService } from '../../../../core/database/prisma.service';
import { resolveAdminActor } from '../../../../common/utils/org-admin';
import { ATTENDANCE_SETTINGS_ADMIN_MESSAGE } from '../shared/attendance-settings.util';
import { PaginatedResponse } from '../../../../common/responses/paginated-api.response';
import { containsInsensitive, pageArgs, toPage } from '../../../../common/utils/pagination.util';
import { GetShiftsQueryDTO } from './dto/get-shifts-query.dto';
import { CreateShiftDTO } from './dto/create-shift.dto';
import { UpdateShiftDTO } from './dto/update-shift.dto';

@Injectable()
export class ShiftsService {
  constructor(private prisma: PrismaService) {}

  /** Active shifts first, then archived; ordered by start time then name unless another sort is asked for. */
  async getShifts(
    query: GetShiftsQueryDTO,
    organizationId: string,
  ): Promise<PaginatedResponse<Shift> & { meta: { archivedCount: number } }> {
    const where: Prisma.ShiftWhereInput = {
      organizationId,
      ...(query.includeArchived === false ? { isArchived: false } : {}),
      ...(query.search ? { name: containsInsensitive(query.search) } : {}),
    };
    const field = query.sortField ?? 'startTime';
    const order = query.sortOrder ?? 'asc';
    const [shifts, total, archivedCount] = await Promise.all([
      this.prisma.shift.findMany({
        where,
        orderBy: [{ isArchived: 'asc' }, { [field]: order }, { name: 'asc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.shift.count({ where }),
      // Lets the screen offer "Show archived (n)" without loading archived rows.
      this.prisma.shift.count({ where: { organizationId, isArchived: true } }),
    ]);
    const page = toPage(shifts, total, query);
    return { ...page, meta: { ...page.meta, archivedCount } };
  }

  async createShift(data: CreateShiftDTO, organizationId: string, actorUserId: string | undefined): Promise<Shift> {
    await resolveAdminActor(this.prisma, organizationId, actorUserId, ATTENDANCE_SETTINGS_ADMIN_MESSAGE);
    const name = data.name.trim();
    await this.assertNameAvailable(organizationId, name);

    return this.prisma.shift.create({
      data: {
        name,
        startTime: data.startTime,
        endTime: data.endTime,
        breakMinutes: data.breakMinutes ?? 60,
        graceMinutes: data.graceMinutes ?? null,
        crossesMidnight: data.crossesMidnight ?? false,
        isFlexible: data.isFlexible ?? false,
        ...(data.color !== undefined ? { color: data.color } : {}),
        organization: { connect: { id: organizationId } },
      },
    });
  }

  async updateShift(
    id: string,
    data: UpdateShiftDTO,
    organizationId: string,
    actorUserId: string | undefined,
  ): Promise<Shift> {
    await resolveAdminActor(this.prisma, organizationId, actorUserId, ATTENDANCE_SETTINGS_ADMIN_MESSAGE);
    await this.getOwnedShift(id, organizationId);

    const name = data.name?.trim();
    if (name) {
      await this.assertNameAvailable(organizationId, name, id);
    }

    return this.prisma.shift.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(data.startTime !== undefined ? { startTime: data.startTime } : {}),
        ...(data.endTime !== undefined ? { endTime: data.endTime } : {}),
        ...(data.breakMinutes !== undefined ? { breakMinutes: data.breakMinutes } : {}),
        ...(data.graceMinutes !== undefined ? { graceMinutes: data.graceMinutes } : {}),
        ...(data.crossesMidnight !== undefined ? { crossesMidnight: data.crossesMidnight } : {}),
        ...(data.isFlexible !== undefined ? { isFlexible: data.isFlexible } : {}),
        ...(data.color !== undefined ? { color: data.color } : {}),
      },
    });
  }

  /** Archived shifts are hidden from pickers but preserved so schedules keep their reference. */
  async archiveShift(id: string, organizationId: string, actorUserId: string | undefined): Promise<Shift> {
    await resolveAdminActor(this.prisma, organizationId, actorUserId, ATTENDANCE_SETTINGS_ADMIN_MESSAGE);
    await this.getOwnedShift(id, organizationId);
    return this.prisma.shift.update({
      where: { id },
      data: { isArchived: true, isActive: false },
    });
  }

  async restoreShift(id: string, organizationId: string, actorUserId: string | undefined): Promise<Shift> {
    await resolveAdminActor(this.prisma, organizationId, actorUserId, ATTENDANCE_SETTINGS_ADMIN_MESSAGE);
    await this.getOwnedShift(id, organizationId);
    return this.prisma.shift.update({
      where: { id },
      data: { isArchived: false, isActive: true },
    });
  }

  private async getOwnedShift(id: string, organizationId: string): Promise<Shift> {
    const shift = await this.prisma.shift.findFirst({ where: { id, organizationId } });
    if (!shift) {
      throw new NotFoundException('Shift not found in this organization.');
    }
    return shift;
  }

  private async assertNameAvailable(
    organizationId: string,
    name: string,
    excludeId?: string,
  ): Promise<void> {
    const existing = await this.prisma.shift.findFirst({
      where: { organizationId, name, ...(excludeId ? { id: { not: excludeId } } : {}) },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException(`A shift named "${name}" already exists.`);
    }
  }
}
