import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/** Who performed a platform action and from where, for platform_audit_logs. */
export interface PlatformActor {
  userId: string;
  ipAddress: string | null;
}

/**
 * Client IP: CF-Connecting-IP (when behind Cloudflare), then the first
 * X-Forwarded-For entry (set by the reverse proxy), else the socket address.
 * Used for the audit trail only, never for access decisions.
 */
export function requestIpAddress(request: Pick<Request, 'headers' | 'ip' | 'socket'>): string | null {
  const cfConnectingIp = request.headers['cf-connecting-ip'];
  const cloudflareIp = (Array.isArray(cfConnectingIp) ? cfConnectingIp[0] : cfConnectingIp)?.trim();
  if (cloudflareIp) return cloudflareIp;

  const forwarded = request.headers['x-forwarded-for'];
  const firstForwarded = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
  return firstForwarded || request.ip || request.socket?.remoteAddress || null;
}

/** The signed-in platform admin; PlatformAdminGuard has already checked the role. */
export const CurrentPlatformActor = createParamDecorator((_data: unknown, ctx: ExecutionContext): PlatformActor => {
  const request = ctx.switchToHttp().getRequest<Request & { user?: { id?: string } | null }>();
  return { userId: request.user?.id ?? '', ipAddress: requestIpAddress(request) };
});
