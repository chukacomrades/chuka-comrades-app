import { useCallback, useEffect, useRef } from 'react'
import type { User } from 'firebase/auth'
import GoogleSignInButton from '../components/GoogleSignInButton'
import './ChukaCity.css'

const GAME_URL = `${import.meta.env.BASE_URL}chuka-city/index.html`

type Props = { user: User | null; authChecked: boolean; onSignIn: () => void }

export default function ChukaCity({ user, authChecked, onSignIn }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null)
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

  if (!authChecked) return <main className="city-game-page" aria-live="polite">Loading your Chuka account…</main>
  if (!user) return (
    <main className="city-game-page city-signin-page">
      <section className="city-signin-card">
        <a className="city-signin-back" href="#home" aria-label="Back to Chuka Comrades home">
          <span aria-hidden="true">←</span> Back to Chuka Comrades
        </a>
        <div className="city-signin-emblem">
          <img src={`${import.meta.env.BASE_URL}chukalogo.png`} alt="Chuka University crest" />
        </div>
        <span className="city-signin-kicker">THE LIVING CAMPUS EXPERIENCE</span>
        <h1>CHUKA CITY <span>001</span></h1>
        <p>Sign in to your Chuka Comrades account to enter the living campus.</p>
        <GoogleSignInButton onClick={onSignIn} label="Continue with Google" />
        <small className="city-signin-footnote">ONE CAMPUS. ONE COMMUNITY. YOUR STORY.</small>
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
