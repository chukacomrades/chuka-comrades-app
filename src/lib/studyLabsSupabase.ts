import { createClient } from '@supabase/supabase-js'
import { auth } from './firebase'

const url = (import.meta.env.VITE_STUDY_LABS_SUPABASE_URL as string | undefined)?.trim()
const publishableKey = (import.meta.env.VITE_STUDY_LABS_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim()

/** True only when the dedicated Study Labs Supabase project is configured. */
export const studyLabsSupabaseReady = Boolean(url && publishableKey)

/**
 * Dedicated Chuka Study Labs Supabase client.
 *
 * Firebase remains the identity provider. Supabase Third-Party Auth validates
 * the Firebase ID token for every request. Do not use this client for other
 * Chuka Comrades modules, and never put a Supabase secret/service-role key here.
 */
export const studyLabsSupabase = url && publishableKey
  ? createClient(url, publishableKey, {
      accessToken: async () => {
        const user = auth?.currentUser
        return user ? user.getIdToken(false) : null
      },
    })
  : null
