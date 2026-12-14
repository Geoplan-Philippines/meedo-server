import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_URL: z.string().default('http://localhost:3000'),
  PORT: z.coerce.number().int().positive().default(3000),

  DATABASE_URL: z.string().startsWith('postgresql://').min(1),

  BETTER_AUTH_SECRET: z.string().min(32),

  CORS_ALLOWED_ORIGINS: z
    .string()
    .default('http://localhost:4200')
    .transform((s) => s.split(',').map((o) => o.trim()).filter(Boolean)),

  // Number of reverse-proxy hops in front of the API (e.g. 2 for Cloudflare -> reverse proxy -> API).
  // When unset, main.ts defaults to 2 in production and 0 otherwise.
  TRUST_PROXY_HOPS: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : v),
    z.coerce.number().int().min(0).optional(),
  ),

  PUBLIC_SUBMIT_DAILY_CAP: z.coerce.number().int().positive().default(1000),

  FACE_RECOGNITION_API_URL: z.string().default('http://localhost:5000'),
  FACE_RECOGNITION_API_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  APPTIVO_API_RESOURCE: z.string().url().default('https://api2.apptivo.com/app/dao/v6/workorders?a=getAllByAdvancedSearch'),
  APPTIVO_API_KEY: z.string().min(1),
  APPTIVO_API_ACCESS_KEY: z.string().min(1),
  APPTIVO_CUSTOMERS_API_RESOURCE: z.string().url().default('https://api2.apptivo.com/app/dao/v6/customers?a=getAll'),
  // Max 500-record pages per Apptivo list fetch. Reaching it with records left fails the sync.
  APPTIVO_SYNC_MAX_PAGES: z.coerce.number().int().positive().default(20),
  APPTIVO_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  APPTIVO_REQUEST_MAX_RETRIES: z.coerce.number().int().min(0).max(2).default(2),
  CLOUDINARY_API_KEY_SECRET: z.string().min(1),
  CLOUDINARY_API_KEY: z.string().min(1),
  CLOUDINARY_CLOUD_NAME: z.string().min(1),
  PRESET_NAME: z.string().min(1),
  CLOUDINARY_BASE_URL: z.string().min(1),

  // Hikvision access-control device (biometric attendance sync). Optional so the
  // app still boots where no device is configured; sync no-ops until all three
  // are set.
  HIKVISION_HOST: z.string().optional(),
  HIKVISION_USERNAME: z.string().optional(),
  HIKVISION_PASSWORD: z.string().optional(),

  // Shared secret the on-premise biometric agent sends as `x-biometric-key` to
  // POST /attendance/event and /attendance/events/biometric/batch.
  // Optional so the app boots when biometric ingest is unused; when unset,
  // ingest routes reject all requests (401).
  BIOMETRIC_INGEST_KEY: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : v),
    z.string().min(32, 'BIOMETRIC_INGEST_KEY must be at least 32 characters.').optional(),
  ),

  // Google OAuth2 for social sign-in. Optional; Google button is hidden when absent.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),

  // Client app origin used to build accept links in invitation emails.
  // If absent, invites are still created but no email is sent.
  CLIENT_URL: z.string().optional(),

  // Resend email provider. All three must be set to send invitation emails.
  RESEND_API_KEY: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  // When set, invites are sent via the hosted Resend template instead of inline HTML.
  RESEND_INVITE_TEMPLATE_ID: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment variables:', z.treeifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;
export type Env = z.infer<typeof schema>;
