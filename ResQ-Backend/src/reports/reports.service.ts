import { HttpException, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../database/database.service';
import { StorageService } from './storage.service';
import { FlagDto, MediaDto, PublicQuery, SubmitReportDto, UpdateReportDto } from './reports.dto';

@Injectable()
export class ReportsService {
  constructor(private readonly db: DatabaseService, private readonly storage: StorageService) {}

  categories(uid: string) {
    return this.db.withUser(uid, async (c) => (await c.query('SELECT code, name_en, name_bn, default_severity, is_location_based FROM incident_categories ORDER BY category_id')).rows
      .map((r) => ({ code: r.code, nameEn: r.name_en, nameBn: r.name_bn, defaultSeverity: r.default_severity, locationRequired: r.is_location_based })));
  }
  submit(uid: string, dto: SubmitReportDto) {
    return this.db.withUser(uid, async (c) => (await c.query('SELECT fn_submit_report($1::uuid,$2,$3::smallint,$4,$5,$6::timestamptz,$7::float8,$8::float8) AS r',
      [dto.clientReportId, dto.category, dto.severity ?? null, dto.description ?? null, dto.landmark ?? null, dto.occurredAt ?? null, dto.location?.lat ?? null, dto.location?.lng ?? null])).rows[0].r as { created: boolean; report: any });
  }
  mine(uid: string, limit = 30, offset = 0) {
    return this.db.withUser(uid, async (c) => (await c.query('SELECT fn_report_json(report_id) AS r FROM incident_reports ORDER BY created_at DESC LIMIT $1 OFFSET $2', [limit, offset])).rows.map((x) => x.r));
  }
  async one(uid: string, id: string) {
    const r = await this.db.withUser(uid, async (c) => {
      const rep = (await c.query('SELECT fn_report_json(report_id) AS r FROM incident_reports WHERE report_id = $1', [id])).rows[0]?.r;
      if (!rep) return null;
      const media = (await c.query('SELECT media_id, mime_type, size_bytes, uploaded_at FROM report_media WHERE report_id = $1 ORDER BY uploaded_at', [id])).rows
        .map((m) => ({ mediaId: m.media_id, mimeType: m.mime_type, sizeBytes: m.size_bytes, uploadedAt: m.uploaded_at }));
      return { ...rep, media };
    });
    if (!r) throw new HttpException({ code: 'NOT_FOUND', message: 'Report not found' }, 404);
    return r;
  }
  update(uid: string, id: string, dto: UpdateReportDto) {
    return this.db.withUser(uid, async (c) => {
      const r = await c.query(`UPDATE incident_reports SET description = COALESCE($2, description), landmark = COALESCE($3, landmark), severity = COALESCE($4, severity) WHERE report_id = $1`,
        [id, dto.description ?? null, dto.landmark ?? null, dto.severity ?? null]);
      if (!r.rowCount) {
        const exists = (await c.query('SELECT status FROM incident_reports WHERE report_id = $1', [id])).rows[0];
        throw exists ? new HttpException({ code: 'REPORT_LOCKED', message: 'A report under review can no longer be edited' }, 409) : new HttpException({ code: 'NOT_FOUND', message: 'Report not found' }, 404);
      }
      return (await c.query('SELECT fn_report_json(report_id) AS r FROM incident_reports WHERE report_id = $1', [id])).rows[0].r;
    });
  }
  /** Metadata only: the file itself belongs in private object storage (not part of this build, see docs). */
  async uploadUrl(uid: string, id: string, mimeType: string) {
    const ok = await this.db.withUser(uid, async (c) => (await c.query(`SELECT count(*)::int AS n, bool_and(status = 'SUBMITTED') AS open FROM incident_reports WHERE report_id = $1`, [id])).rows[0]);
    if (!ok.n) throw new HttpException({ code: 'NOT_FOUND', message: 'Report not found' }, 404);
    if (!ok.open) throw new HttpException({ code: 'REPORT_LOCKED', message: 'Photos can only be added before review starts' }, 409);
    const count = await this.db.withUser(uid, async (c) => (await c.query('SELECT count(*)::int AS n FROM report_media WHERE report_id = $1', [id])).rows[0].n);
    if (count >= 4) throw new HttpException({ code: 'TOO_MANY_PHOTOS', message: 'Up to 4 photos per report' }, 409);
    const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    const storageKey = `reports/${id}/${randomUUID()}.${ext}`;
    return { storageKey, uploadUrl: await this.storage.signedUpload(storageKey), method: 'PUT', headers: { 'Content-Type': mimeType } };
  }
  addMedia(uid: string, id: string, dto: MediaDto) {
    if (!dto.storageKey.startsWith(`reports/${id}/`)) throw new HttpException({ code: 'VALIDATION_FAILED', message: 'storageKey does not belong to this report' }, 400);
    return this.db.withUser(uid, async (c) => {
      const r = await c.query('INSERT INTO report_media (report_id, storage_key, mime_type, size_bytes, sha256) VALUES ($1,$2,$3,$4,$5) RETURNING media_id', [id, dto.storageKey, dto.mimeType, dto.sizeBytes, dto.sha256]);
      return { mediaId: r.rows[0].media_id };
    });
  }
  publicNearby(uid: string, q: PublicQuery) {
    return this.db.withUser(uid, async (c) => (await c.query(
      `SELECT * FROM v_public_reports WHERE ST_DWithin(fn_make_point(lat, lng), fn_make_point($1::float8, $2::float8), $3::int) ORDER BY occurred_at DESC LIMIT 50`, [q.lat, q.lng, q.radius ?? 3000])).rows
      .map((r) => ({ id: r.report_id, category: { code: r.category_code, name: r.category_name }, severity: r.severity, landmark: r.landmark, occurredAt: r.occurred_at, lat: r.lat, lng: r.lng })));
  }
  vote(uid: string, id: string, vote: string) { return this.db.withUser(uid, async (c) => { await c.query('SELECT fn_vote_report($1::uuid,$2)', [id, vote]); return { voted: vote }; }); }
  flag(uid: string, id: string, dto: FlagDto) {
    return this.db.withUser(uid, async (c) => ({ flagId: (await c.query('SELECT fn_flag_abuse($1::uuid,null,null,$2,$3) AS id', [id, dto.reason, dto.details ?? null])).rows[0].id }));
  }
}
