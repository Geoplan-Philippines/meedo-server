import { Injectable } from '@nestjs/common';
import { AttendancePolicy } from '@prisma/client';

import { PrismaService } from '../../../../core/database/prisma.service';
import { resolveAdminActor } from '../../../../common/utils/org-admin';
import { ATTENDANCE_SETTINGS_ADMIN_MESSAGE } from '../shared/attendance-settings.util';
import { UpdateAttendancePolicyDTO } from './dto/update-attendance-policy.dto';

@Injectable()
export class AttendancePolicyService {
  constructor(private prisma: PrismaService) {}

  /**
   * The org's single policy row, created with schema defaults on first access
   * (self-heal, like the system-statuses seed) so callers always get a policy.
   */
  async getPolicy(organizationId: string): Promise<AttendancePolicy> {
    return this.prisma.attendancePolicy.upsert({
      where: { organizationId },
      update: {},
      create: { organizationId },
    });
  }

  async updatePolicy(
    organizationId: string,
    data: UpdateAttendancePolicyDTO,
    actorUserId: string | undefined,
  ): Promise<AttendancePolicy> {
    await resolveAdminActor(this.prisma, organizationId, actorUserId, ATTENDANCE_SETTINGS_ADMIN_MESSAGE);
    // Upsert so an update before the first GET still works; `data` only carries
    // the whitelisted fields the caller actually sent.
    return this.prisma.attendancePolicy.upsert({
      where: { organizationId },
      update: data,
      create: { organizationId, ...data },
    });
  }
}
