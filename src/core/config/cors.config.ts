import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

import { env } from './env.config';

interface CorsRequest {
  originalUrl?: string;
  url?: string;
  path?: string;
}

/** Open to any site without cookies: website forms (POST) and client support/tracking pages (GET + POST). */
const PUBLIC_API_CORS: CorsOptions = {
  origin: '*',
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'x-integration-key'],
  credentials: false,
};

const APP_API_CORS: CorsOptions = {
  origin: env.CORS_ALLOWED_ORIGINS,
  methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key', 'x-org-id'],
  exposedHeaders: ['Content-Disposition'],
  credentials: true,
};

export function corsOptionsFor(request: CorsRequest): CorsOptions {
  const pathname = (request.path ?? (request.originalUrl ?? request.url ?? '').split('?')[0]);
  return pathname.includes('/public/') ? PUBLIC_API_CORS : APP_API_CORS;
}
