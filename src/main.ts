import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import { json } from 'express';
import helmet from 'helmet';

import { AppModule } from './app.module';
import { corsOptionsFor } from './core/config/cors.config';
import { env } from './core/config/env.config';

/** Responses smaller than this are not worth compressing. */
const COMPRESSION_THRESHOLD_BYTES = 1024;
/** Default proxy hops in production (Cloudflare -> reverse proxy -> API). */
const DEFAULT_PRODUCTION_TRUST_PROXY_HOPS = 2;

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  const trustProxyHops =
    env.TRUST_PROXY_HOPS ?? (env.NODE_ENV === 'production' ? DEFAULT_PRODUCTION_TRUST_PROXY_HOPS : 0);
  if (trustProxyHops > 0) {
    app.set('trust proxy', trustProxyHops);
  }

  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  app.enableShutdownHooks();

  app.use(helmet());
  // Allow full Hikvision user directory snapshots (up to 3,000 users) without raising the global JSON body limit.
  app.use('/api/v1/attendance/biometrics/users', json({ limit: '1mb' }));
  // Gzip JSON responses (list pages, ticket detail). Small bodies are sent as is.
  app.use(compression({ threshold: COMPRESSION_THRESHOLD_BYTES }));

  app.enableCors((request, callback) => callback(null, corsOptionsFor(request)));

  if (env.NODE_ENV !== 'production') {
    const config = new DocumentBuilder()
      .setTitle('Meedo API')
      .setDescription('Meedo server API documentation')
      .setVersion('1.0')
      .addApiKey({ type: 'apiKey', in: 'header', name: 'x-org-id' }, 'x-org-id')
      .addCookieAuth('better-auth.session_token')
      .build();
 
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document);
  }

  // Explicitly bind to '0.0.0.0' to ensure accessibility in containerized (Docker) and cloud deployments
  await app.listen(env.PORT, '0.0.0.0');
}
bootstrap();
