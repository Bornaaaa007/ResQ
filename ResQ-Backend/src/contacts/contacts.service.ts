import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';
import { AppConfig } from '../config/configuration';
import { DatabaseService } from '../database/database.service';
import { CreateContactDto, UpdateContactDto } from './contacts.dto';

/** Free-text relation -> controlled lookup code. Original wording is kept in relation_label. */
export function mapRelation(label: string): string {
  const t = label.toLowerCase();
  if (/(father|mother|dad|mom|mum|parent|abbu|ammu|baba|maa)/.test(t)) return 'PARENT';
  if (/(sister|brother|sibling|apu|bhai|vai|bon)/.test(t)) return 'SIBLING';
  if (/(husband|wife|spouse|partner)/.test(t)) return 'SPOUSE';
  if (/(guardian)/.test(t)) return 'GUARDIAN';
  if (/(roommate|room mate|flatmate)/.test(t)) return 'ROOMMATE';
  if (/(friend|bestie|bandhobi|bondhu)/.test(t)) return 'FRIEND';
  if (/(uncle|aunt|cousin|relative|grand|nephew|niece|khala|chacha|mama|fupu)/.test(t)) return 'RELATIVE';
  return 'OTHER';
}
export const toContact = (r: any) => ({
  id: r.contact_id, name: r.contact_name, phone: r.phone, relation: r.relation_label || r.relation_name, role: r.circle_role, priority: r.priority,
  notifySms: r.notify_sms, canViewLiveLocation: r.can_view_live_location, consentStatus: r.consent_status, verified: r.consent_status === 'ACCEPTED', createdAt: r.created_at,
  invite: inviteStatus(r), inviteExpiresAt: r.invite_token_hash ? r.invite_expires_at : null,
});
/** NONE: never invited · SENT: a live invite is waiting · EXPIRED: sent but not opened in 72 h · ACCEPTED: they joined and their number is verified. */
export function inviteStatus(r: { accepted_user_id?: string | null; invite_token_hash?: string | null; invite_expires_at?: Date | string | null; invite_sent_at?: Date | string | null }, now = Date.now()) {
  if (r.accepted_user_id) return 'ACCEPTED';
  if (r.invite_token_hash && r.invite_expires_at && new Date(r.invite_expires_at).getTime() > now) return 'SENT';
  if (r.invite_sent_at) return 'EXPIRED';
  return 'NONE';
}
export const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const hashInvite = (t: string) => createHash('sha256').update(t).digest('hex');
/** The SMS the inviter's phone sends (kept short: one SMS part where possible). */
export const inviteMessage = (first: string, url: string) => `${first} added you as a trusted contact on ResQ, a safety app. Accept here: ${url}`;
const SELECT = `SELECT c.*, t.name_en AS relation_name FROM emergency_contacts c JOIN relationship_types t USING (relationship_type_id)`;

@Injectable()
export class ContactsService {
  private readonly cfg: AppConfig;
  constructor(private readonly db: DatabaseService, config: ConfigService) { this.cfg = config.getOrThrow<AppConfig>('app'); }

  /** New invite for one contact (replaces the previous one). The raw token exists only in the returned URL. */
  async invite(uid: string, id: string) {
    const token = randomBytes(32).toString('base64url');
    const r = await this.db.withUser(uid, async (c) => (await c.query('SELECT fn_create_contact_invite($1::uuid, $2) AS r', [id, hashInvite(token)])).rows[0].r);
    if (!this.cfg.publicBaseUrl) throw new HttpException({ code: 'CONFIG_MISSING', message: 'PUBLIC_BASE_URL is not set on the server' }, 503);
    const url = `${this.cfg.publicBaseUrl}/i/${token}`;
    return { url, token, message: inviteMessage(r.inviterFirstName, url), expiresAt: r.expiresAt };
  }

  /** Public (invite page / accept screen): only the inviter's first name. Identical 404 for every bad token. */
  async viewInvite(token: string) {
    const bad = () => new HttpException({ code: 'INVITE_INVALID', message: 'This invite is not valid, was already used, or has expired' }, 404);
    if (!INVITE_TOKEN_RE.test(token)) throw bad();
    const v = await this.db.withService(async (c) => (await c.query('SELECT fn_view_contact_invite($1) AS v', [hashInvite(token)])).rows[0].v);
    if (!v) throw bad();
    return v;
  }

  /** The signed-in invitee accepts: verifies their number (they received the SMS) and joins the circle. */
  acceptInvite(uid: string, token: string) {
    return this.db.withUser(uid, async (c) => (await c.query('SELECT fn_accept_contact_invite($1) AS r', [hashInvite(token)])).rows[0].r);
  }

  list(uid: string) {
    return this.db.withUser(uid, async (c) => (await c.query(`${SELECT} WHERE c.deleted_at IS NULL ORDER BY c.priority, c.created_at`)).rows.map(toContact));
  }

  create(uid: string, dto: CreateContactDto) {
    return this.db.withUser(uid, async (c) => {
      const role = dto.role ?? 'Co-responder';
      const prio = dto.priority ?? (role === 'Primary' ? 1 : (await c.query('SELECT LEAST(COALESCE(MAX(priority), 0) + 1, 20) AS p FROM emergency_contacts WHERE deleted_at IS NULL')).rows[0].p);
      const r = await c.query(
        `INSERT INTO emergency_contacts (user_id, contact_name, phone, relationship_type_id, relation_label, circle_role, priority, notify_sms, can_view_live_location)
         VALUES ($1,$2,$3,(SELECT relationship_type_id FROM relationship_types WHERE code = $4),$5,$6,$7,$8,$9) RETURNING contact_id`,
        [uid, dto.name.trim(), dto.phone, mapRelation(dto.relation), dto.relation.trim(), role, prio, dto.notifySms ?? true, dto.canViewLiveLocation ?? true]);
      return toContact((await c.query(`${SELECT} WHERE c.contact_id = $1`, [r.rows[0].contact_id])).rows[0]);
    });
  }

  update(uid: string, id: string, dto: UpdateContactDto) {
    return this.db.withUser(uid, async (c) => {
      const cur = (await c.query('SELECT phone FROM emergency_contacts WHERE contact_id = $1 AND deleted_at IS NULL', [id])).rows[0];
      if (!cur) throw new HttpException({ code: 'NOT_FOUND', message: 'Contact not found' }, 404);
      const phoneChanged = dto.phone !== undefined && dto.phone !== cur.phone;
      await c.query(
        `UPDATE emergency_contacts SET contact_name = COALESCE($2, contact_name), phone = COALESCE($3, phone),
                relationship_type_id = COALESCE((SELECT relationship_type_id FROM relationship_types WHERE code = $4), relationship_type_id),
                relation_label = COALESCE($5, relation_label), circle_role = COALESCE($6, circle_role),
                notify_sms = COALESCE($7, notify_sms), can_view_live_location = COALESCE($8, can_view_live_location),
                consent_status = CASE WHEN $9 THEN 'PENDING' ELSE consent_status END
          WHERE contact_id = $1`,
        [id, dto.name?.trim() ?? null, dto.phone ?? null, dto.relation !== undefined ? mapRelation(dto.relation) : null, dto.relation?.trim() ?? null,
         dto.role ?? null, dto.notifySms ?? null, dto.canViewLiveLocation ?? null, phoneChanged]);   // a new number must consent again
      return toContact((await c.query(`${SELECT} WHERE c.contact_id = $1`, [id])).rows[0]);
    });
  }

  setPriority(uid: string, id: string, priority: number) {
    return this.db.withUser(uid, async (c) => {
      const r = await c.query('UPDATE emergency_contacts SET priority = $2 WHERE contact_id = $1 AND deleted_at IS NULL', [id, priority]);
      if (!r.rowCount) throw new HttpException({ code: 'NOT_FOUND', message: 'Contact not found' }, 404);
      return toContact((await c.query(`${SELECT} WHERE c.contact_id = $1`, [id])).rows[0]);
    });
  }

  remove(uid: string, id: string) {
    return this.db.withUser(uid, async (c) => {
      const r = await c.query('DELETE FROM emergency_contacts WHERE contact_id = $1', [id]);   // hard delete: the number is erased
      if (!r.rowCount) throw new HttpException({ code: 'NOT_FOUND', message: 'Contact not found' }, 404);
      return { deleted: true };
    });
  }
}
