import { HttpException, HttpStatus } from '@nestjs/common';

/** `RAISE EXCEPTION 'RESQ_<CODE>: text'` in SQL -> HTTP. Everything else is mapped from SQLSTATE. */
const MAP: Record<string, number> = {
  UNAUTHENTICATED: 401, FORBIDDEN: 403, SELF_CONFIRMATION: 403, CONSENT_REQUIRED: 403,
  NOT_FOUND: 404,
  SOS_ALREADY_ACTIVE: 409, CLIENT_EVENT_CONFLICT: 409, SOS_INVALID_TRANSITION: 409, JOURNEY_INVALID_TRANSITION: 409,
  SOS_IMMUTABLE: 409, JOURNEY_IMMUTABLE: 409, REPORT_FINAL: 409, SHARING_NOT_ACTIVE: 409, PHONE_TAKEN: 409, PHONE_MISMATCH: 409, INVITE_ACCEPTED: 409, CONTACT_LIMIT: 409,
  INVALID_INPUT: 422, INVALID_COORDINATES: 422, LOCATION_REQUIRED: 422, CONFIG_MISSING: 503,
  RATE_LIMIT: 429,
};

export function toHttpException(e: any): Error {
  if (e instanceof HttpException) return e;
  const msg: string = String(e?.message ?? '');
  const m = /^RESQ_([A-Z_]+):\s*(.*)$/s.exec(msg);
  if (m) return new HttpException({ code: m[1], message: m[2].trim(), detail: e.detail ?? undefined }, MAP[m[1]] ?? 400);
  switch (e?.code) {
    case '42501': return new HttpException({ code: 'FORBIDDEN', message: 'You do not have access to this resource' }, HttpStatus.FORBIDDEN);
    case '23505': return new HttpException({ code: 'CONFLICT', message: uniqueMessage(e) }, HttpStatus.CONFLICT);
    case '23503': return new HttpException({ code: 'INVALID_REFERENCE', message: 'A referenced record does not exist or is still in use' }, HttpStatus.CONFLICT);
    case '23514': case '23502': case '22P02': case '22003': case '22007': case '22023': case '22001':
      return new HttpException({ code: 'INVALID_INPUT', message: 'The data violates a rule of the system' }, HttpStatus.UNPROCESSABLE_ENTITY);
    case '40001': case '40P01': return new HttpException({ code: 'RETRY', message: 'Please retry' }, HttpStatus.CONFLICT);
    default: return e instanceof Error ? e : new Error(msg);
  }
}
function uniqueMessage(e: any) {
  const c = String(e?.constraint ?? '');
  if (c.includes('ux_sos_one_open')) return 'An SOS is already open';
  if (c.includes('ux_journeys_one_live')) return 'A journey is already in progress';
  if (c.includes('ux_contacts_user_phone')) return 'This phone number is already in your circle';
  if (c.includes('ux_users_email')) return 'This email is already registered';
  return 'This record already exists';
}
