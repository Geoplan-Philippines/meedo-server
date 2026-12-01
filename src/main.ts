import { NestFactory } from '@nestjs/core';
import { VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import helmet from 'helmet';

import { AppModule } from './app.module';
import { env } from './core/config/env.config';

/** Responses smaller than this are not worth compressing. */
const COMPRESSION_THRESHOLD_BYTES = 1024;

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });
  app.enableShutdownHooks();

  app.use(helmet());
  // Gzip JSON responses (list pages, ticket detail). Small bodies are sent as is.
  app.use(compression({ threshold: COMPRESSION_THRESHOLD_BYTES }));

  app.enableCors((request, callback) => {
    const path = `${request.originalUrl ?? ''} ${request.url ?? ''} ${request.path ?? ''}`;
    const isPublicApi = path.includes('/public/');
    if (isPublicApi) {
      callback(null, {
        origin: '*',
        methods: ['POST', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'x-integration-key'],
        credentials: false,
      });
      return;
    }
    callback(null, {
      origin: env.CORS_ALLOWED_ORIGINS,
      methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key', 'x-org-id'],
      exposedHeaders: ['Content-Disposition'],
      credentials: true,
    });
  });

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
