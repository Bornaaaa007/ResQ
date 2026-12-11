/** Gives EXISTING Firebase users the `role: "authenticated"` custom claim that Supabase's Firebase integration expects.
 *  New users get it automatically in PUT /v1/users/me/profile. Run once after enabling the integration:  npm run firebase:backfill-claims
 *  Users pick the claim up on their next token refresh (the app forces one after registration; others within an hour). */
import 'dotenv/config';
import * as admin from 'firebase-admin';

async function main() {
  const { FIREBASE_PROJECT_ID: projectId, FIREBASE_CLIENT_EMAIL: clientEmail } = process.env; const privateKey = (process.env.FIREBASE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) throw new Error('FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY are required');
  admin.initializeApp({ credential: admin.credential.cert({ projectId, clientEmail, privateKey }) });
  let token: string | undefined; let updated = 0; let skipped = 0;
  do {
    const page = await admin.auth().listUsers(1000, token);
    for (const u of page.users) {
      if (u.customClaims?.role === 'authenticated') { skipped++; continue; }
      await admin.auth().setCustomUserClaims(u.uid, { ...(u.customClaims ?? {}), role: 'authenticated' }); updated++;
    }
    token = page.pageToken;
  } while (token);
  console.log(`claims set: ${updated}, already set: ${skipped}`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
