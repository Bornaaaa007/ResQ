/** Pure helpers for the free contact verification by invite text (unit-tested; no React Native imports). */
import { InviteStatus } from '../types';

/** Invite tokens are 32 random bytes in base64url: exactly 43 characters. */
export const INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Finds the invite token in whatever the person has: the app link (resq://invite/<token>), the web link from the
 * text (https://<server>/i/<token>), the code on the invite page, or the whole forwarded SMS. Null if none.
 */
export function parseInviteLink(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim();
  if (INVITE_TOKEN_RE.test(s)) return s;
  const m = s.match(/(?:resq:\/\/+invite\/|\/i\/|\/invites?\/)([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/);
  return m ? m[1] : null;
}

/** True for a link the app should treat as an invite (so other links are left alone). */
export const isInviteUrl = (url: string | null | undefined) => !!url && /^resq:\/\/+invite\//i.test(url.trim()) && !!parseInviteLink(url);

export type InviteLabel = { label: string; tone: 'safe' | 'horizon' | 'ivory' | 'warn'; canInvite: boolean; action?: string };

/** What a contact row shows about the invite, and whether an Invite button makes sense. */
export function contactInviteLabel(c: { invite?: InviteStatus; verified?: boolean }): InviteLabel {
  switch (c.invite) {
    case 'accepted': return { label: 'On ResQ ✓', tone: 'safe', canInvite: false };
    case 'sent': return { label: 'Invite sent', tone: 'horizon', canInvite: true, action: 'Resend' };
    case 'expired': return { label: 'Invite expired', tone: 'warn', canInvite: true, action: 'Invite again' };
    default: return { label: 'Not invited', tone: 'ivory', canInvite: true, action: 'Invite' };
  }
}

/** Profile line: how the user's own number was verified. */
export const phoneVerifiedLabel = (p: { phone?: string; phoneVerified: boolean; phoneVerifiedVia?: 'firebase' | 'invite' | null }) =>
  !p.phone ? '' : !p.phoneVerified ? 'not verified' : p.phoneVerifiedVia === 'invite' ? 'verified (via invite)' : 'verified';
