import { HttpException, Injectable } from '@nestjs/common';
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
});
const SELECT = `SELECT c.*, t.name_en AS relation_name FROM emergency_contacts c JOIN relationship_types t USING (relationship_type_id)`;

@Injectable()
export class ContactsService {
  constructor(private readonly db: DatabaseService) {}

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
