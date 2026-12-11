import { contactInviteLabel, isInviteUrl, parseInviteLink, phoneVerifiedLabel } from '../src/services/inviteLogic';
import { fromApiContact, fromApiProfile } from '../src/services/mappers';

const T = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde';   // 43 base64url chars

describe('parseInviteLink', () => {
  it('reads the app link, the web link, the bare code and a forwarded SMS', () => {
    expect(T).toHaveLength(43);
    expect(parseInviteLink(`resq://invite/${T}`)).toBe(T);
    expect(parseInviteLink(`https://resq.example.com/i/${T}`)).toBe(T);
    expect(parseInviteLink(`http://192.168.0.5:3000/i/${T}?x=1`)).toBe(T);
    expect(parseInviteLink(`  ${T}\n`)).toBe(T);
    expect(parseInviteLink(`Asha added you as a trusted contact on ResQ, a safety app. Accept here: https://h/i/${T}`)).toBe(T);
  });
  it('rejects anything else', () => {
    expect(parseInviteLink(null)).toBeNull();
    expect(parseInviteLink('')).toBeNull();
    expect(parseInviteLink('resq://invite/short')).toBeNull();
    expect(parseInviteLink(`https://h/i/${T}X`)).toBeNull();            // 44 chars is not a token
    expect(parseInviteLink(`${T}!`)).toBeNull();
    expect(parseInviteLink('https://evil.example/login')).toBeNull();
  });
  it('only treats resq://invite links as invites', () => {
    expect(isInviteUrl(`resq://invite/${T}`)).toBe(true);
    expect(isInviteUrl(`https://h/i/${T}`)).toBe(false);
    expect(isInviteUrl('resq://expo-development-client/?url=x')).toBe(false);
    expect(isInviteUrl(null)).toBe(false);
  });
});

describe('contact invite status', () => {
  it('labels every state and offers the right button', () => {
    expect(contactInviteLabel({ invite: 'accepted' })).toMatchObject({ label: 'On ResQ ✓', canInvite: false });
    expect(contactInviteLabel({ invite: 'sent' })).toMatchObject({ label: 'Invite sent', canInvite: true, action: 'Resend' });
    expect(contactInviteLabel({ invite: 'expired' })).toMatchObject({ label: 'Invite expired', canInvite: true, action: 'Invite again' });
    expect(contactInviteLabel({ invite: 'none' })).toMatchObject({ label: 'Not invited', canInvite: true, action: 'Invite' });
    expect(contactInviteLabel({})).toMatchObject({ label: 'Not invited' });
  });
  it('maps the server fields', () => {
    const base = { id: 'c1', name: 'Asha', relation: 'Sister', phone: '+8801712345678', role: 'Primary', verified: false };
    expect(fromApiContact({ ...base, invite: 'SENT', inviteExpiresAt: '2026-12-14T00:00:00Z' })).toMatchObject({ invite: 'sent', inviteExpiresAt: '2026-12-14T00:00:00Z' });
    expect(fromApiContact({ ...base, invite: 'ACCEPTED' }).invite).toBe('accepted');
    expect(fromApiContact({ ...base, invite: 'EXPIRED' }).invite).toBe('expired');
    expect(fromApiContact(base)).toMatchObject({ invite: 'none', inviteExpiresAt: null });
  });
});

describe('profile phone label', () => {
  const p = { fullName: 'Rafi Khan', phone: '+8801812345678', phoneVerified: true, identityMode: 'FIRST_NAME' };
  it('says how the number was verified', () => {
    expect(phoneVerifiedLabel(fromApiProfile({ ...p, phoneVerifiedVia: 'INVITE_SMS' }))).toBe('verified (via invite)');
    expect(phoneVerifiedLabel(fromApiProfile({ ...p, phoneVerifiedVia: 'FIREBASE' }))).toBe('verified');
    expect(phoneVerifiedLabel(fromApiProfile({ ...p, phoneVerified: false, phoneVerifiedVia: null }))).toBe('not verified');
    expect(phoneVerifiedLabel(fromApiProfile({ ...p, phone: null }))).toBe('');
  });
});
