import 'reflect-metadata';
import { Logger, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'crypto';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AppConfig } from './config/configuration';

export function configureApp(app: import('@nestjs/common').INestApplication, cfg: AppConfig) {
  app.setGlobalPrefix(cfg.apiPrefix, { exclude: ['s/:token', 'i/:token', 'admin-console'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use((req: Request, res: Response, next: NextFunction) => { (req as any).requestId = (req.headers['x-request-id'] as string) || randomUUID(); res.setHeader('x-request-id', (req as any).requestId); next(); });
  app.enableCors({ origin: cfg.corsOrigins.length ? cfg.corsOrigins : false, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'], maxAge: 600 });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  app.set('trust proxy', 1);
  const cfg = app.get(ConfigService).getOrThrow<AppConfig>('app');
  configureApp(app, cfg);
  if (cfg.swaggerEnabled) {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('ResQ API').setVersion('1.0')
      .setDescription('Authenticate with a Firebase ID token: Authorization: Bearer <token>. The caller identity is the verified token UID; ids in bodies are never trusted.')
      .addBearerAuth().build());
    SwaggerModule.setup(`${cfg.apiPrefix}/docs`, app, doc);
  }
  app.enableShutdownHooks();
  await app.listen(cfg.port, '0.0.0.0');
  new Logger('Bootstrap').log(`ResQ API listening on :${cfg.port}  (${cfg.nodeEnv})  docs: /${cfg.apiPrefix}/docs`);
}
if (require.main === module) bootstrap().catch((e) => { console.error('\nStartup failed:', e.message); process.exit(1); });
