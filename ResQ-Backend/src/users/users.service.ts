import { HttpException, Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { FirebaseGateway } from '../firebase/firebase-admin.service';
import { AuthUser } from '../common/types';
import { RegisterDeviceDto, RegisterProfileDto, UpdateProfileDto, UpdateSettingsDto } from './users.dto';

const SETTINGS_COLUMNS: Record<keyof UpdateSettingsDto, string> = {
  shakeEnabled: 'shake_enabled', shakeSensitivity: 'shake_sensitivity', shakeCountRequired: 'shake_count_required',
  sosCountdownSeconds: 'sos_countdown_seconds', notifyPush: 'notify_push', notifySms: 'notify_sms', defaultShareMinutes: 'default_share_minutes',
  autoLowPowerPct: 'auto_low_power_pct', highContrast: 'high_contrast', voiceGuidance: 'voice_guidance', discreetMode: 'discreet_mode',
  shareLocationOnJourney: 'share_location_on_journey',
};
export const toSettings = (r: any) => ({
  shakeEnabled: r.shake_enabled, shakeSensitivity: r.shake_sensitivity, shakeCountRequired: r.shake_count_required, sosCountdownSeconds: r.sos_countdown_seconds,
  notifyPush: r.notify_push, notifySms: r.notify_sms, defaultShareMinutes: r.default_share_minutes, autoLowPowerPct: r.auto_low_power_pct,
  highContrast: r.high_contrast, voiceGuidance: r.voice_guidance, discreetMode: r.discreet_mode, shareLocationOnJourney: r.share_location_on_journey,
});
const toProfile = (r: any) => ({
  uid: r.user_id, fullName: r.full_name, email: r.email, phone: r.phone, phoneVerified: !!r.phone_verified_at, phoneVerifiedVia: r.phone_verified_via ?? null, preferredLanguage: r.preferred_language,
  identityMode: r.identity_mode, anonymousLabel: r.anonymous_label, onboardingCompleted: !!r.onboarding_completed_at, accountStatus: r.account_status, createdAt: r.created_at,
});

@Injectable()
export class UsersService {
  private readonly log = new Logger('Users');
  constructor(private readonly db: DatabaseService, private readonly firebase: FirebaseGateway) {}

  /** Who am I? `registered:false` means a Firebase account exists but the ResQ profile has not been created yet. */
  async me(u: AuthUser) {
    await this.syncPhone(u);
    return this.db.withUser(u.uid, async (c) => {
      const p = await c.query('SELECT * FROM users WHERE user_id = $1', [u.uid]);
      const firebase = { uid: u.uid, email: u.email ?? null, emailVerified: u.emailVerified, phoneNumber: u.phoneNumber ?? null };
      if (!p.rowCount) return { registered: false, firebase };
      const [s, roles, perms] = await Promise.all([
        c.query('SELECT * FROM user_settings WHERE user_id = $1', [u.uid]),
        c.query('SELECT r.code FROM user_roles ur JOIN roles r USING (role_id) WHERE ur.user_id = $1 ORDER BY r.code', [u.uid]),
        c.query(`SELECT DISTINCT p.code FROM user_roles ur JOIN role_permissions rp USING (role_id) JOIN permissions p USING (permission_id) WHERE ur.user_id = $1 ORDER BY p.code`, [u.uid]),
      ]);
      return { registered: true, firebase, profile: toProfile(p.rows[0]), settings: s.rowCount ? toSettings(s.rows[0]) : null,
               roles: roles.rows.map((r) => r.code), permissions: perms.rows.map((r) => r.code) };
    });
  }

  /** Phone verification is whatever FIREBASE verified (phone_number claim). The client can never assert it. */
  async syncPhone(u: AuthUser): Promise<boolean> {
    if (!u.phoneNumber) return false;
    return this.db.withService(async (c) => {
      const row = await c.query('SELECT phone, phone_verified_at FROM users WHERE user_id = $1 AND account_status <> $2', [u.uid, 'DELETED']);
      if (!row.rowCount) return false;
      if (row.rows[0].phone === u.phoneNumber && row.rows[0].phone_verified_at) return false;
      await c.query('SELECT fn_mark_phone_verified($1, $2)', [u.uid, u.phoneNumber]);
      return true;
    });
  }

  /** Idempotent create/complete. uid + email come from the verified token, never from the body. */
  async register(u: AuthUser, dto: RegisterProfileDto) {
    const phoneVerified = !!dto.phone && dto.phone === u.phoneNumber;
    const created = await this.db.withService(async (c) =>
      (await c.query('SELECT fn_register_user($1,$2,$3,$4,$5,$6) AS created', [u.uid, dto.fullName, dto.phone ?? null, u.email ?? null, dto.preferredLanguage ?? 'bn', phoneVerified])).rows[0].created as boolean);
    let claimsUpdated = false;
    if (u.claims['role'] !== 'authenticated') {
      try { await this.firebase.setAuthenticatedRoleClaim(u.uid); claimsUpdated = true; }
      catch (e: any) { this.log.warn(`could not set role claim for ${u.uid}: ${e.message}`); }
    }
    return { created, claimsUpdated, ...(await this.me(u)) };
  }

  async updateProfile(u: AuthUser, dto: UpdateProfileDto) {
    await this.db.withUser(u.uid, async (c) => {
      const r = await c.query(
        `UPDATE users SET full_name = COALESCE($2, full_name), preferred_language = COALESCE($3, preferred_language),
                identity_mode = COALESCE($4, identity_mode),
                onboarding_completed_at = CASE WHEN $5::boolean IS TRUE THEN COALESCE(onboarding_completed_at, now()) ELSE onboarding_completed_at END
          WHERE user_id = $1`, [u.uid, dto.fullName ?? null, dto.preferredLanguage ?? null, dto.identityMode ?? null, dto.onboardingCompleted ?? null]);
      if (!r.rowCount) throw new HttpException({ code: 'PROFILE_REQUIRED', message: 'Create your profile first' }, 409);
    });
    return this.me(u);
  }

  async getSettings(u: AuthUser) {
    return this.db.withUser(u.uid, async (c) => {
      const r = await c.query('SELECT * FROM user_settings WHERE user_id = $1', [u.uid]);
      if (!r.rowCount) throw new HttpException({ code: 'PROFILE_REQUIRED', message: 'Create your profile first' }, 409);
      return toSettings(r.rows[0]);
    });
  }
  async updateSettings(u: AuthUser, dto: UpdateSettingsDto) {
    const sets: string[] = []; const vals: unknown[] = [u.uid];
    for (const [k, col] of Object.entries(SETTINGS_COLUMNS)) { const v = (dto as any)[k]; if (v !== undefined) { vals.push(v); sets.push(`${col} = $${vals.length}`); } }
    if (!sets.length) return this.getSettings(u);
    return this.db.withUser(u.uid, async (c) => {
      const r = await c.query(`UPDATE user_settings SET ${sets.join(', ')} WHERE user_id = $1 RETURNING *`, vals);
      if (!r.rowCount) throw new HttpException({ code: 'PROFILE_REQUIRED', message: 'Create your profile first' }, 409);
      return toSettings(r.rows[0]);
    });
  }

  async registerDevice(u: AuthUser, dto: RegisterDeviceDto) {
    // a push token identifies one physical device: it moves to whoever authenticates on it now
    return this.db.withService(async (c) => {
      if (!(await c.query('SELECT 1 FROM users WHERE user_id = $1', [u.uid])).rowCount) throw new HttpException({ code: 'PROFILE_REQUIRED', message: 'Create your profile first' }, 409);
      const r = await c.query(
        `INSERT INTO devices (user_id, platform, push_token, app_version, last_seen_at) VALUES ($1,$2,$3,$4, now())
         ON CONFLICT (push_token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, app_version = EXCLUDED.app_version, last_seen_at = now(), revoked_at = NULL
         RETURNING device_id`, [u.uid, dto.platform, dto.pushToken, dto.appVersion ?? null]);
      return { deviceId: r.rows[0].device_id };
    });
  }
  async revokeDevice(u: AuthUser, id: string) {
    const n = await this.db.withUser(u.uid, async (c) => (await c.query('UPDATE devices SET revoked_at = now() WHERE device_id = $1 AND revoked_at IS NULL', [id])).rowCount);
    if (!n) throw new HttpException({ code: 'NOT_FOUND', message: 'Device not found' }, 404);
    return { revoked: true };
  }

  /** Account deletion (blueprint 10.4): anonymise in the database, then remove the Firebase account. */
  async deleteAccount(u: AuthUser) {
    await this.db.withUser(u.uid, (c) => c.query('SELECT fn_anonymise_user($1)', [u.uid]));
    let firebaseDeleted = true;
    try { await this.firebase.deleteUser(u.uid); } catch (e: any) { firebaseDeleted = false; this.log.error(`Firebase deleteUser failed for ${u.uid}: ${e.message}`); }
    return { deleted: true, firebaseDeleted };
  }
}
