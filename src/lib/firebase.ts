import { initializeApp, type FirebaseApp } from 'firebase/app'
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth'

export const googleWebClientId = (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined)?.trim() || ''

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
}

const requiredFirebaseFields = Object.entries(firebaseConfig)
export const missingFirebaseConfig = requiredFirebaseFields
  .filter(([, value]) => !value?.trim())
  .map(([key]) => key)

// Do not initialize Firebase with a partial configuration: it causes confusing
// popup failures later. The UI can now explain exactly which setting is missing.
export const firebaseReady = missingFirebaseConfig.length === 0

export function firebaseAuthErrorMessage(error: unknown): string {
  const value = error as { code?: string; message?: string }
  const code = value?.code || 'unknown'
  const messages: Record<string, string> = {
    'auth/unauthorized-domain': 'This website domain is not authorized in Firebase. In Firebase Console, open Authentication → Settings → Authorized domains and add chukacomrades.github.io.',
    'auth/operation-not-allowed': 'Google sign-in is disabled. In Firebase Console, open Authentication → Sign-in method and enable Google.',
    'auth/popup-blocked': 'Your browser blocked the Google sign-in popup. Allow popups for this website and try again.',
    'auth/popup-closed-by-user': 'The Google sign-in window was closed before sign-in finished. Try again and complete the Google prompt.',
    'auth/cancelled-popup-request': 'Another sign-in window is already open. Close it and try again.',
    'auth/network-request-failed': 'A network error interrupted Google sign-in. Check your connection and try again.',
    'auth/invalid-api-key': 'The Firebase API key is missing or invalid. Check the GitHub Actions Firebase secrets.',
    'auth/app-not-authorized': 'This app is not authorized to use the Firebase project. Check the Firebase web app configuration.',
  }
  return `${messages[code] || value?.message || 'Google sign-in failed. Please try again.'} (Firebase: ${code})`
}

let app: FirebaseApp | null = null
export let auth: Auth | null = null

if (firebaseReady) {
  app = initializeApp(firebaseConfig)
  // Keep people signed in: try IndexedDB first, then localStorage, then sessionStorage.
  // Firebase uses the first one the browser actually allows, so a phone that blocks
  // IndexedDB no longer ends up with a session that vanishes on every visit.
  auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
    popupRedirectResolver: browserPopupRedirectResolver, // needed for signInWithPopup
  })

  // Ask the browser not to evict this site's saved data (login included) when storage is low.
  try { void navigator.storage?.persist?.() } catch { /* not supported */ }
}

export const googleProvider = new GoogleAuthProvider()
// Always show the account chooser so people with several Google accounts pick the right one.
googleProvider.setCustomParameters({ prompt: 'select_account' })
