import { CanActivate, ExecutionContext, Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';

/** Header the on-premise biometric agent sends with every ingest request. */
export const BIOMETRIC_KEY_HEADER = 'x-biometric-key';

/** DI token for the expected key; AttendanceModule binds it to env.BIOMETRIC_INGEST_KEY. */
export const BIOMETRIC_INGEST_KEY = Symbol('BIOMETRIC_INGEST_KEY');

const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest();

/**
 * Compares in constant time. Hashing both sides first gives equal-length
 * buffers, so neither the content nor the length of the key leaks through timing.
 */
export function isBiometricKeyValid(provided: unknown, expected: string | undefined): boolean {
  if (typeof provided !== 'string' || typeof expected !== 'string' || provided.length === 0 || expected.length === 0) {
    return false;
  }
  return timingSafeEqual(sha256(provided), sha256(expected));
}

/** Lets a request through only when `x-biometric-key` matches BIOMETRIC_INGEST_KEY; otherwise 401. */
@Injectable()
export class BiometricKeyGuard implements CanActivate {
  constructor(@Optional() @Inject(BIOMETRIC_INGEST_KEY) private readonly expectedKey?: string) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, unknown> }>();
    if (!isBiometricKeyValid(request.headers[BIOMETRIC_KEY_HEADER], this.expectedKey)) {
      throw new UnauthorizedException(`Missing or invalid ${BIOMETRIC_KEY_HEADER} header.`);
    }
    return true;
  }
}
