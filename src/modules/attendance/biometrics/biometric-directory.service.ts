import { Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../../../core/database/prisma.service';
import {
  BiometricDirectorySnapshot,
  BiometricDirectorySyncResult,
  BiometricDirectoryUser,
} from './biometrics.constants';

/**
 * Stores and serves the enrolled Hikvision device user directory pushed by the
 * on-premise sync agent, so the cloud API never calls into the office LAN.
 */
@Injectable()
export class BiometricDirectoryService {
  private readonly logger = new Logger(BiometricDirectoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Return all cached device users sorted numerically by employeeNo, plus the latest sync instant. */
  async listDeviceUsers(): Promise<BiometricDirectorySnapshot> {
    const rows = await this.prisma.biometricDeviceUser.findMany({
      select: {
        employeeNo: true,
        name: true,
        userType: true,
        enabled: true,
        syncedAt: true,
      },
    });

    let latestSyncMs: number | null = null;
    for (const row of rows) {
      const ms = row.syncedAt.getTime();
      if (latestSyncMs === null || ms > latestSyncMs) {
        latestSyncMs = ms;
      }
    }

    const users: BiometricDirectoryUser[] = rows
      .map(({ employeeNo, name, userType, enabled }) => ({
        employeeNo,
        name,
        userType,
        enabled,
      }))
      .sort((a, b) => a.employeeNo.localeCompare(b.employeeNo, undefined, { numeric: true }));

    return {
      users,
      lastSyncedAt: latestSyncMs === null ? null : new Date(latestSyncMs).toISOString(),
    };
  }

  /**
   * Atomically reconcile the cached directory against a complete snapshot from
   * the on-premise sync agent. Missing employee numbers are removed; unchanged
   * rows keep their `createdAt` while advancing `syncedAt`.
   */
  async replaceDirectory(
    incoming: BiometricDirectoryUser[],
    now: Date = new Date(),
  ): Promise<BiometricDirectorySyncResult> {
    const dedupedByNo = new Map<string, BiometricDirectoryUser>();
    for (const raw of incoming) {
      const employeeNo = raw.employeeNo.trim();
      if (!employeeNo) continue;
      dedupedByNo.set(employeeNo, {
        employeeNo,
        name: raw.name.trim(),
        userType: raw.userType.trim() || 'normal',
        enabled: raw.enabled,
      });
    }
    const desired = [...dedupedByNo.values()];

    const counts = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.biometricDeviceUser.findMany({
        select: {
          employeeNo: true,
          name: true,
          userType: true,
          enabled: true,
        },
      });
      const existingByNo = new Map(existing.map((row) => [row.employeeNo, row]));

      const removedIds = existing
        .filter((row) => !dedupedByNo.has(row.employeeNo))
        .map((row) => row.employeeNo);

      const toCreate: BiometricDirectoryUser[] = [];
      const toUpdate: BiometricDirectoryUser[] = [];
      const unchangedIds: string[] = [];

      for (const user of desired) {
        const current = existingByNo.get(user.employeeNo);
        if (!current) {
          toCreate.push(user);
        } else if (
          current.name !== user.name ||
          current.userType !== user.userType ||
          current.enabled !== user.enabled
        ) {
          toUpdate.push(user);
        } else {
          unchangedIds.push(user.employeeNo);
        }
      }

      if (removedIds.length > 0) {
        await tx.biometricDeviceUser.deleteMany({
          where: { employeeNo: { in: removedIds } },
        });
      }

      if (toCreate.length > 0) {
        await tx.biometricDeviceUser.createMany({
          data: toCreate.map((user) => ({
            employeeNo: user.employeeNo,
            name: user.name,
            userType: user.userType,
            enabled: user.enabled,
            syncedAt: now,
          })),
        });
      }

      for (const user of toUpdate) {
        await tx.biometricDeviceUser.update({
          where: { employeeNo: user.employeeNo },
          data: {
            name: user.name,
            userType: user.userType,
            enabled: user.enabled,
            syncedAt: now,
          },
        });
      }

      if (unchangedIds.length > 0) {
        await tx.biometricDeviceUser.updateMany({
          where: { employeeNo: { in: unchangedIds } },
          data: { syncedAt: now },
        });
      }

      return {
        created: toCreate.length,
        updated: toUpdate.length,
        removed: removedIds.length,
      };
    });

    this.logger.log(
      `Synced biometric device directory: total=${desired.length}, created=${counts.created}, updated=${counts.updated}, removed=${counts.removed}.`,
    );

    return {
      total: desired.length,
      ...counts,
      syncedAt: now.toISOString(),
    };
  }
}
