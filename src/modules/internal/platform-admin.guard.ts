import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';

import { PrismaService } from '../../core/database/prisma.service';
import { PLATFORM_ADMIN_REQUIRED_MESSAGE, PLATFORM_ADMIN_ROLE } from './platform.constants';

/**
 * Lets only users with users.platform_role = 'platform_admin' through; 403 for
 * everyone else. Runs after the global better-auth AuthGuard, which already
 * answers 401 when there is no session. The role is read from the database on
 * every request, so removing it takes effect at once.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const userId = context.switchToHttp().getRequest<{ user?: { id?: string } | null }>().user?.id;
    const user = userId
      ? await this.prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true } })
      : null;
    if (user?.platformRole !== PLATFORM_ADMIN_ROLE) {
      throw new ForbiddenException(PLATFORM_ADMIN_REQUIRED_MESSAGE);
    }
    return true;
  }
}
