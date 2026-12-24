/**
 * Firebase Auth user-created trigger for Supabase Third-Party Auth.
 * Merge this handler into the Firebase Functions project used by Chuka Comrades.
 * Existing Firebase users also need a one-time Admin SDK backfill (see README).
 */
import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { onUserCreated } from 'firebase-functions/v2/identity'

initializeApp()

export const addSupabaseAuthenticatedRole = onUserCreated(async (event) => {
  const user = event.data
  const existingClaims = user.customClaims ?? {}
  if (existingClaims.role === 'authenticated') return

  await getAuth().setCustomUserClaims(user.uid, {
    ...existingClaims,
    role: 'authenticated',
  })
})
