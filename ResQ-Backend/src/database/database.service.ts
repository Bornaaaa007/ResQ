import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool, PoolClient, types } from 'pg';
import { AppConfig } from '../config/configuration';
import { toHttpException } from './db-errors';

export const REQUIRED_MIGRATION = '106_row_level_security.sql';
/** PostGIS / pgcrypto live in the `extensions` schema on Supabase. */
const SET_SEARCH_PATH = 'SET LOCAL search_path = public, extensions';
types.setTypeParser(20, (v) => Number(v)); // bigint ids are far below 2^53 here

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Database');
  private pool!: Pool;
  private cfg: AppConfig['database'];

  constructor(config: ConfigService) { this.cfg = config.getOrThrow<AppConfig>('app').database; }

  async onModuleInit() {
    const ssl = !this.cfg.ssl ? false : this.cfg.sslCa ? { ca: this.cfg.sslCa, rejectUnauthorized: true } : { rejectUnauthorized: false };
    if (this.cfg.ssl && !this.cfg.sslCa) this.log.warn('DATABASE_SSL=true without DATABASE_SSL_CA: connection is encrypted but the server certificate is not verified.');
    // No `options: -c search_path=...` startup parameter: Supabase poolers may reject startup options.
    // search_path is set per transaction instead (SET LOCAL ... in withUser/withService), which works in every pooler mode.
    this.pool = new Pool({ connectionString: this.cfg.url, ssl, max: this.cfg.poolMax, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
    this.pool.on('error', (e) => this.log.error(`idle client error: ${e.message}`));
    try {
      await this.pool.query('SELECT 1');
      const r = await this.pool.query(`SELECT to_regclass('public.schema_migrations') AS t`);
      if (!r.rows[0].t) throw new Error('migrations have not been applied');
      const m = await this.pool.query('SELECT 1 FROM public.schema_migrations WHERE name = $1', [REQUIRED_MIGRATION]);
      if (!m.rowCount) throw new Error(`migration ${REQUIRED_MIGRATION} is missing`);
      this.log.log('PostgreSQL connected, schema is up to date');
    } catch (e: any) {
      throw new Error(`Database is not usable: ${e.message}. Check DATABASE_URL and run "npm run db:migrate" (see docs/MIGRATION_GUIDE.md).`);
    }
  }
  async onModuleDestroy() { await this.pool?.end(); }

  async ping(): Promise<boolean> { try { await this.pool.query('SELECT 1'); return true; } catch { return false; } }

  /**
   * USER-SCOPED access. One transaction in which Postgres sees the verified Firebase UID as the JWT `sub`
   * and runs as the `authenticated` role, so Row Level Security applies exactly as for the Supabase Data API.
   * The uid MUST come from a verified token (AuthUser.uid), never from request input.
   */
  async withUser<T>(uid: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    if (!uid) throw new Error('withUser requires a verified uid');
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(SET_SEARCH_PATH);
      await c.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role: 'authenticated' })]);
      await c.query('SET LOCAL ROLE authenticated');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw toHttpException(e); }
    finally { c.release(); }
  }

  /**
   * PRIVILEGED access (bypasses RLS). Only for: registration with a token-verified uid, jobs, the public
   * share-link viewer. Callers enforce authorisation themselves and pass uids from verified tokens only.
   */
  async withService<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try { await c.query('BEGIN'); await c.query(SET_SEARCH_PATH); const r = await fn(c); await c.query('COMMIT'); return r; }
    catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw toHttpException(e); }
    finally { c.release(); }
  }
}
