/**
 * One-time Admin SDK backfill for existing Firebase users.
 * Run in a trusted environment only; never bundle this file into the browser app.
 * Requires: npm install firebase-admin
 * Auth: set GOOGLE_APPLICATION_CREDENTIALS to a Firebase service-account JSON path.
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'

initializeApp({ credential: applicationDefault() })
const adminAuth = getAuth()
let pageToken
let updated = 0

for (;;) {
  const page = await adminAuth.listUsers(1000, pageToken)
  for (const user of page.users) {
    if (user.customClaims?.role === 'authenticated') continue
    await adminAuth.setCustomUserClaims(user.uid, {
      ...(user.customClaims ?? {}),
      role: 'authenticated',
    })
    updated += 1
  }
  pageToken = page.pageToken
  if (!pageToken) break
}

console.log(`Study Labs Supabase role claim added to ${updated} existing Firebase user(s).`)
