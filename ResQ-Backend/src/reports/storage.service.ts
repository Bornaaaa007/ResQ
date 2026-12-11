import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';

/**
 * Supabase Storage (free tier, 1 GB) for report photos. The bucket is PRIVATE: the app gets a one-time signed upload URL,
 * moderators get short-lived signed download URLs. The service-role key never leaves the server.
 */
@Injectable()
export class StorageService {
  private readonly cfg: AppConfig['storage'];
  constructor(config: ConfigService) { this.cfg = config.getOrThrow<AppConfig>('app').storage; }
  get configured() { return !!(this.cfg.supabaseUrl && this.cfg.serviceRoleKey); }

  private need() {
    if (!this.configured) throw new HttpException({ code: 'STORAGE_NOT_CONFIGURED', message: 'Photo upload is not set up on this server (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).' }, 503);
  }
  private headers() { return { Authorization: `Bearer ${this.cfg.serviceRoleKey}`, apikey: this.cfg.serviceRoleKey, 'Content-Type': 'application/json' }; }
  private enc(key: string) { return key.split('/').map(encodeURIComponent).join('/'); }

  async signedUpload(storageKey: string) {
    this.need();
    const res = await fetch(`${this.cfg.supabaseUrl}/storage/v1/object/upload/sign/${this.cfg.bucket}/${this.enc(storageKey)}`, { method: 'POST', headers: this.headers(), body: '{}', signal: AbortSignal.timeout(8000) });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j.url) throw new HttpException({ code: 'STORAGE_ERROR', message: `Could not prepare the upload (${j.message ?? res.status}). Check that the "${this.cfg.bucket}" bucket exists.` }, 502);
    return `${this.cfg.supabaseUrl}/storage/v1${j.url}`;
  }
  async signedDownload(storageKey: string, seconds = 300) {
    this.need();
    const res = await fetch(`${this.cfg.supabaseUrl}/storage/v1/object/sign/${this.cfg.bucket}/${this.enc(storageKey)}`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ expiresIn: seconds }), signal: AbortSignal.timeout(8000) });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !(j.signedURL || j.signedUrl)) return null;
    return `${this.cfg.supabaseUrl}/storage/v1${j.signedURL ?? j.signedUrl}`;
  }
}
