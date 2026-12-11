import * as Joi from 'joi';

// Hosting convenience: Render exposes the service URL as RENDER_EXTERNAL_URL. Use it when PUBLIC_BASE_URL is not set,
// so the first deploy does not need to know its own address in advance. Runs before ConfigModule validates the env.
if (!process.env.PUBLIC_BASE_URL && process.env.RENDER_EXTERNAL_URL) process.env.PUBLIC_BASE_URL = process.env.RENDER_EXTERNAL_URL;

/** Hosting dashboards often keep the quotes you paste around a multi-line value; strip one wrapping pair of quotes. */
const unquote = (s: string) => s.trim().replace(/^(["'])([\s\S]*)\1$/, '$2');

/** Every variable the backend needs, validated at startup. The process refuses to start on invalid config
 *  and never falls back to mock behaviour. See docs/ENVIRONMENT_VARIABLES.md. */
export const envSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(3000),
  API_PREFIX: Joi.string().default('api'),
  CORS_ORIGINS: Joi.string().allow('').default(''),
  PUBLIC_BASE_URL: Joi.string().uri({ scheme: ['http', 'https'] }).required(),
  SWAGGER_ENABLED: Joi.boolean().default(true),
  ENABLE_SCHEDULER: Joi.boolean().default(true),
  THROTTLE_LIMIT: Joi.number().integer().min(1).default(120),
  REQUIRE_CONTACT_CONSENT_FOR_LINKS: Joi.boolean().default(false),

  FIREBASE_PROJECT_ID: Joi.string().required(),
  FIREBASE_CLIENT_EMAIL: Joi.string().email().required(),
  FIREBASE_PRIVATE_KEY: Joi.string().required(),
  FIREBASE_CHECK_REVOKED: Joi.boolean().default(true),

  DATABASE_URL: Joi.string().uri({ scheme: ['postgres', 'postgresql'] }).required(),
  DATABASE_SSL: Joi.boolean().default(true),
  DATABASE_SSL_CA: Joi.string().allow('').default(''),
  DB_POOL_MAX: Joi.number().integer().min(1).max(50).default(10),
}).unknown(true);

export interface AppConfig {
  nodeEnv: string; port: number; apiPrefix: string; corsOrigins: string[]; publicBaseUrl: string;
  swaggerEnabled: boolean; enableScheduler: boolean; throttleLimit: number; requireContactConsent: boolean;
  firebase: { projectId: string; clientEmail: string; privateKey: string; checkRevoked: boolean };
  database: { url: string; ssl: boolean; sslCa: string; poolMax: number };
}

export const configuration = (): { app: AppConfig } => {
  const e = process.env;
  return { app: {
    nodeEnv: e.NODE_ENV ?? 'development', port: Number(e.PORT ?? 3000), apiPrefix: e.API_PREFIX ?? 'api',
    corsOrigins: (e.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    publicBaseUrl: (e.PUBLIC_BASE_URL ?? '').replace(/\/+$/, ''),
    swaggerEnabled: (e.SWAGGER_ENABLED ?? 'true') === 'true', enableScheduler: (e.ENABLE_SCHEDULER ?? 'true') === 'true',
    throttleLimit: Number(e.THROTTLE_LIMIT ?? 120), requireContactConsent: (e.REQUIRE_CONTACT_CONSENT_FOR_LINKS ?? 'false') === 'true',
    firebase: { projectId: e.FIREBASE_PROJECT_ID ?? '', clientEmail: e.FIREBASE_CLIENT_EMAIL ?? '',
                privateKey: unquote(e.FIREBASE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'), checkRevoked: (e.FIREBASE_CHECK_REVOKED ?? 'true') === 'true' },
    database: { url: e.DATABASE_URL ?? '', ssl: (e.DATABASE_SSL ?? 'true') === 'true', sslCa: (e.DATABASE_SSL_CA ?? '').replace(/\\n/g, '\n'), poolMax: Number(e.DB_POOL_MAX ?? 10) },
  } };
};
