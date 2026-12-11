import { inviteMessage, inviteStatus, INVITE_TOKEN_RE, hashInvite } from '../../src/contacts/contacts.service';
import { INVITE_PAGE, INVITE_PAGE_CSP } from '../../src/contacts/invite-page';

describe('contact invites (pure parts)', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  it('status: NONE / SENT / EXPIRED / ACCEPTED', () => {
    expect(inviteStatus({}, now)).toBe('NONE');
    expect(inviteStatus({ invite_token_hash: 'h', invite_expires_at: '2026-12-12T12:00:00Z', invite_sent_at: '2026-12-11T11:00:00Z' }, now)).toBe('SENT');
    expect(inviteStatus({ invite_token_hash: 'h', invite_expires_at: '2026-12-11T11:00:00Z', invite_sent_at: '2026-12-08T11:00:00Z' }, now)).toBe('EXPIRED');
    expect(inviteStatus({ accepted_user_id: 'u1', invite_sent_at: '2026-12-08T11:00:00Z' }, now)).toBe('ACCEPTED');
  });
  it('SMS text is short and contains the link', () => {
    const m = inviteMessage('Nusrat', 'https://resq-api.onrender.com/i/' + 'a'.repeat(43));
    expect(m).toContain('Nusrat added you'); expect(m.length).toBeLessThanOrEqual(160);
  });
  it('token format and hashing', () => {
    expect(INVITE_TOKEN_RE.test('a'.repeat(43))).toBe(true); expect(INVITE_TOKEN_RE.test('a'.repeat(42))).toBe(false);
    expect(hashInvite('x')).toMatch(/^[0-9a-f]{64}$/);
  });
  it('page: no third-party code, token only via the URL path', () => {
    expect(INVITE_PAGE_CSP).toContain("default-src 'none'"); expect(INVITE_PAGE_CSP).not.toMatch(/https?:/);
    expect(INVITE_PAGE).not.toMatch(/<script[^>]+src=/);
  });
});
