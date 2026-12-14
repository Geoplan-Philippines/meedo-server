import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import type { IncomingHttpHeaders } from 'node:http';

import { auth } from '../auth/auth';
import { ALLOW_SUSPENDED_ORGANIZATION } from './allow-suspended-organization.decorator';
import { ORGANIZATION_SUSPENDED_MESSAGE, OrganizationStatusService } from './organization-status.service';

type SessionLike = { session?: { activeOrganizationId?: string | null } } | null;

interface SessionRequest {
  headers: IncomingHttpHeaders;
  /** Set by the global better-auth AuthGuard: the session, or null when signed out. */
  session?: SessionLike;
}

/**
 * Global guard: any HTTP request whose session's active organization is
 * suspended gets 403 "This organization is suspended". Requests with no
 * session (sign-in, public forms, biometric ingest) pass through.
 *
 * OrganizationStatusModule is imported right after AuthModule so this runs
 * after better-auth's AuthGuard has attached `request.session`. If it ever
 * runs first, it resolves the session itself rather than letting the request
 * through unchecked.
 */
@Injectable()
export class OrganizationStatusGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly organizationStatus: OrganizationStatusService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const isExempt = this.reflector.getAllAndOverride<boolean>(ALLOW_SUSPENDED_ORGANIZATION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isExempt) return true;

    const request = context.switchToHttp().getRequest<SessionRequest>();
    const session = request.session !== undefined ? request.session : await this.resolveSession(request);
    const organizationId = session?.session?.activeOrganizationId;
    if (organizationId && (await this.organizationStatus.isSuspended(organizationId))) {
      throw new ForbiddenException(ORGANIZATION_SUSPENDED_MESSAGE);
    }
    return true;
  }

  private async resolveSession(request: SessionRequest): Promise<SessionLike> {
    return auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
  }
}
