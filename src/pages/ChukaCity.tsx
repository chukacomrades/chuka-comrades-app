import { useCallback, useEffect, useRef } from 'react'
import { GoogleAuthProvider, signInWithCredential, type User } from 'firebase/auth'
import { auth, firebaseAuthErrorMessage, firebaseReady, googleWebClientId } from '../lib/firebase'
import './ChukaCity.css'

const GAME_URL = `${import.meta.env.BASE_URL}chuka-city/index.html`

type GoogleCredentialResponse = { credential?: string }
type GoogleButtonOptions = { type: string; theme: string; size: string; text: string; shape: string; logo_alignment: string; width: number }

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: { client_id: string; callback: (response: GoogleCredentialResponse) => void }) => void
          renderButton: (element: HTMLElement, options: GoogleButtonOptions) => void
        }
      }
    }
  }
}

type Props = { user: User | null; authChecked: boolean }

export default function ChukaCity({ user, authChecked, onSignIn }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const buttonRef = useRef<HTMLDivElement>(null)
  const sendIdentity = useCallback(() => {
    if (!user || !frameRef.current?.contentWindow) return
    const gameOrigin = new URL(GAME_URL, window.location.href).origin
    frameRef.current.contentWindow.postMessage({
      type: 'CHUKA_CITY_IDENTITY',
      uid: user.uid,
      accountName: user.displayName || user.email?.split('@')[0] || 'Student',
    }, gameOrigin)
  }, [user])

  useEffect(() => { sendIdentity() }, [sendIdentity])

  useEffect(() => {
    if (user || !authChecked || !auth || !firebaseReady || !googleWebClientId) return
    let cancelled = false
    const renderGoogleButton = () => {
      if (cancelled || !window.google || !buttonRef.current) return
      window.google.accounts.id.initialize({
        client_id: googleWebClientId,
        callback: async (response) => {
          if (!response.credential || !auth) return
          try {
            const credential = GoogleAuthProvider.credential(response.credential)
            await signInWithCredential(auth, credential)
          } catch (error) {
            window.alert(firebaseAuthErrorMessage(error))
          }
        },
      })
      buttonRef.current.replaceChildren()
      window.google.accounts.id.renderButton(buttonRef.current, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'rectangular',
        logo_alignment: 'left',
        width: 320,
      })
    }

    const buttonRefCurrent = buttonRef.current
    let script = document.querySelector<HTMLScriptElement>('script[data-google-identity-services]')
    if (window.google) {
      renderGoogleButton()
    } else if (script) {
      script.addEventListener('load', renderGoogleButton)
    } else {
      script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.defer = true
      script.dataset.googleIdentityServices = 'true'
      script.addEventListener('load', renderGoogleButton)
      document.head.appendChild(script)
    }

    return () => {
      cancelled = true
      script?.removeEventListener('load', renderGoogleButton)
      buttonRefCurrent?.replaceChildren()
    }
  }, [user, authChecked])

  if (!authChecked) return <main className="city-game-page" aria-live="polite">Loading your Chuka account…</main>
  if (!user) return (
    <main className="city-game-page" style={{ display: 'grid', placeItems: 'center', padding: 24, color: '#fff', background: '#101820', textAlign: 'center' }}>
      <section>
        <h1>CHUKA CITY 001</h1>
        <p>Sign in to your Chuka Comrades account to enter the living campus.</p>
        {firebaseReady && googleWebClientId ? (
          <div className="city-google-signin">
            <div ref={buttonRef} aria-label="Sign in with Google" />
          </div>
        ) : (
          <p className="city-google-config">
            Google sign-in is not fully configured. Add the VITE_GOOGLE_WEB_CLIENT_ID secret in GitHub Actions,
            using the Web OAuth client ID from the Firebase project's Google sign-in provider.
          </p>
        )}
      </section>
    </main>
  )

  return (
    <main className="city-game-page">
      <iframe
        ref={frameRef}
        className="city-game-frame"
        src={GAME_URL}
        title="Chuka City 001"
        onLoad={sendIdentity}
        allow="fullscreen; autoplay; gamepad"
        allowFullScreen
      />
    </main>
  )
}
