import { useCallback, useEffect, useRef } from 'react'
import type { User } from 'firebase/auth'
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
    <main className="city-game-page" style={{ display: 'grid', placeItems: 'center', padding: 24, color: '#fff', background: '#101820', textAlign: 'center' }}>
      <section>
        <h1>CHUKA CITY 001</h1>
        <p>Sign in to your Chuka Comrades account to enter the living campus.</p>
        <button type="button" onClick={onSignIn}>Sign in with your Chuka account</button>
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
