import { Body, Controller, Delete, Get, HttpException, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBase64, IsDateString, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { CurrentUser } from '../common/decorators';
import { LatLngDto } from '../common/geo.dto';
import { AuthUser } from '../common/types';
import { DatabaseService } from '../database/database.service';

export class CreateEvidenceDto {
  @IsString() @Length(1, 150) title!: string;
  /** note encrypted ON THE DEVICE (AES-256-GCM), base64. The server never sees plaintext. */ @IsOptional() @IsBase64() noteCiphertext?: string;
  @IsOptional() @IsDateString() incidentAt?: string;
  @IsOptional() @ValidateNested() @Type(() => LatLngDto) location?: LatLngDto;
  @IsOptional() @IsUUID() reportId?: string;
}
export class EvidenceFileDto {
  @IsString() @Length(5, 255) storageKey!: string; @IsString() @Length(3, 50) mimeType!: string;
  @IsInt() @Min(1) @Max(52428800) sizeBytes!: number; @Matches(/^[0-9a-f]{64}$/) sha256!: string;
  @IsOptional() @IsString() @Length(1, 100) encryptionKeyRef?: string;
}
const meta = (r: any) => ({ id: r.evidence_id, referenceNo: r.reference_no, title: r.title, incidentAt: r.incident_at, reportId: r.report_id, hasNote: r.note_ciphertext !== undefined ? !!r.note_ciphertext : undefined, createdAt: r.created_at });

/** OWNER ONLY. No staff policy exists in the database, so no administrator can read these rows. */
@ApiTags('evidence') @ApiBearerAuth() @Controller({ path: 'evidence', version: '1' })
export class EvidenceController {
  constructor(private readonly db: DatabaseService) {}
  @Post() create(@CurrentUser() u: AuthUser, @Body() b: CreateEvidenceDto) {
    return this.db.withUser(u.uid, async (c) => meta((await c.query(
      `INSERT INTO evidence_items (user_id, title, note_ciphertext, incident_at, location, report_id) VALUES ($1,$2,$3,$4,fn_make_point($5::float8,$6::float8),$7) RETURNING *`,
      [u.uid, b.title, b.noteCiphertext ? Buffer.from(b.noteCiphertext, 'base64') : null, b.incidentAt ?? null, b.location?.lat ?? null, b.location?.lng ?? null, b.reportId ?? null])).rows[0]));
  }
  @Get() list(@CurrentUser() u: AuthUser) {
    return this.db.withUser(u.uid, async (c) => (await c.query('SELECT * FROM evidence_items WHERE deleted_at IS NULL ORDER BY created_at DESC')).rows.map(meta));
  }
  @Get(':id') one(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withUser(u.uid, async (c) => {
      const r = (await c.query('SELECT * FROM evidence_items WHERE evidence_id = $1 AND deleted_at IS NULL', [id])).rows[0];
      if (!r) throw new HttpException({ code: 'NOT_FOUND', message: 'Evidence not found' }, 404);
      const files = (await c.query('SELECT file_id, mime_type, size_bytes, sha256, uploaded_at FROM evidence_files WHERE evidence_id = $1', [id])).rows
        .map((f) => ({ fileId: f.file_id, mimeType: f.mime_type, sizeBytes: f.size_bytes, sha256: f.sha256, uploadedAt: f.uploaded_at }));
      return { ...meta(r), noteCiphertext: r.note_ciphertext ? r.note_ciphertext.toString('base64') : null, files };
    });
  }
  @Post(':id/files') file(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: EvidenceFileDto) {
    return this.db.withUser(u.uid, async (c) => ({ fileId: (await c.query('INSERT INTO evidence_files (evidence_id, storage_key, mime_type, size_bytes, sha256, encryption_key_ref) VALUES ($1,$2,$3,$4,$5,$6) RETURNING file_id',
      [id, b.storageKey, b.mimeType, b.sizeBytes, b.sha256, b.encryptionKeyRef ?? null])).rows[0].file_id }));
  }
  @Delete(':id') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.withUser(u.uid, async (c) => { const r = await c.query('DELETE FROM evidence_items WHERE evidence_id = $1', [id]);
      if (!r.rowCount) throw new HttpException({ code: 'NOT_FOUND', message: 'Evidence not found' }, 404); return { deleted: true }; });
  }
}
@Module({ controllers: [EvidenceController] })
export class EvidenceModule {}
