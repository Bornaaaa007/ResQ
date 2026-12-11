import { Request } from 'express';

export interface AuthUser {
  uid: string;                    // verified Firebase UID: the ONLY identity the backend trusts
  email?: string; emailVerified: boolean; phoneNumber?: string;
  claims: Record<string, unknown>; exp: number; iat: number;
}
export type AuthedRequest = Request & { user: AuthUser; requestId?: string };
