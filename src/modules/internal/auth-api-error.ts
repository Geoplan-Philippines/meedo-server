import { HttpException, HttpStatus } from '@nestjs/common';

/** The parts of better-auth's APIError we read. Matched by shape so this file does not load better-auth. */
interface AuthApiErrorLike {
  statusCode: number;
  body?: { message?: string; code?: string };
}

export function isAuthApiError(error: unknown): error is AuthApiErrorLike {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { statusCode?: unknown }).statusCode === 'number' &&
    'body' in error
  );
}

/** better-auth error code, e.g. ORGANIZATION_ALREADY_EXISTS; undefined for other errors. */
export function authApiErrorCode(error: unknown): string | undefined {
  return isAuthApiError(error) ? error.body?.code : undefined;
}

/**
 * Turns a better-auth APIError into an HttpException with the same status and
 * message, so the exception filter answers 4xx instead of 500. Other errors
 * are returned unchanged.
 */
export function toHttpException(error: unknown): unknown {
  if (!isAuthApiError(error)) return error;
  const status = error.statusCode >= 400 ? error.statusCode : HttpStatus.BAD_REQUEST;
  return new HttpException(error.body?.message ?? 'The request was rejected.', status);
}
