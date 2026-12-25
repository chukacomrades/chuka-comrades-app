import { useCallback, useEffect, useState } from 'react'
import { onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth'
import { auth, firebaseReady, firebaseAuthErrorMessage, googleProvider } from './lib/firebase'
import { syncProfile } from './lib/profile'
import { markSignedIn, markSignedOut, wasSignedIn } from './lib/session'
import SessionNotice from './components/SessionNotice'
import Preloader from './components/Preloader'
import InstallPopup from './components/InstallPopup'
import Landing from './pages/Landing'
import Cpl from './pages/Cpl'
import Hostel from './pages/Hostel'
import Media from './pages/Media'
import Efootball from './pages/Efootball'
import Ozone from './pages/Ozone'
import Cyber from './pages/Cyber'
import Soko from './pages/Soko'
import StudyLabs from './pages/StudyLabs'
import MyClass from './pages/MyClass'
import Attachment from './pages/Attachment'
import ChukaChat from './pages/ChukaChat'
import ChukaCity from './pages/ChukaCity'
import Gigs from './pages/Gigs'
import Skills from './pages/Skills'
import Journey from './pages/Journey'
import { supabase } from './lib/supabase'

function useHash() {
  const [hash, setHash] = useState(window.location.hash)
  useEffect(() => {
    const on = () => setHash(window.location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash
}

export default function App() {
  const [showPreloader, setShowPreloader] = useState(true)
  const [authChecked, setAuthChecked] = useState(!firebaseReady)
  const [user, setUser] = useState<User | null>(null)
  const [lostSession, setLostSession] = useState(false)
  const [hostelRole, setHostelRole] = useState<'student' | 'landlord' | null>(null)
  const hash = useHash()
  const inCpl = hash.startsWith('#/cpl')
  const inHostel = hash.startsWith('#/hostel')
  const inMedia = hash.startsWith('#/music')
  const inEf = hash.startsWith('#/efootball')
  const inOz = hash.startsWith('#/ozone')
  const inCy = hash.startsWith('#/cyber')
  const inSoko = hash.startsWith('#/soko')
  const inLabs = hash.startsWith('#/labs')
  const inMyClass = hash.startsWith('#/my-class')
  const inChat = hash.startsWith('#/chat')
  const inGigs = hash.startsWith('#/gigs')
  const inSkills = hash.startsWith('#/skills')
  const inJourney = hash.startsWith('#/journey')
  const isAccommodationManager = user?.email?.toLowerCase() === 'barasasido@gmail.com'

  // Firebase = who is signed in.
  useEffect(() => {
    if (!auth) return
    return onAuthStateChanged(auth, (u) => {
      setUser(u)
      setAuthChecked(true)
      if (u) { markSignedIn(); setLostSession(false) }
      else if (wasSignedIn()) setLostSession(true) // signed in before, but the browser lost the session
    })
  }, [])

  const refreshHostelRole = useCallback(async () => {
    if (!user || !supabase) { setHostelRole(null); return }
    const { data } = await supabase.from('hostel_account_roles').select('account_role').eq('user_id', user.uid).maybeSingle()
    setHostelRole(data?.account_role === 'landlord' ? 'landlord' : data?.account_role === 'student' ? 'student' : null)
  }, [user])
  useEffect(() => { void refreshHostelRole() }, [refreshHostelRole])
  useEffect(() => {
    window.addEventListener('hostel-role-updated', refreshHostelRole)
    return () => window.removeEventListener('hostel-role-updated', refreshHostelRole)
  }, [refreshHostelRole])

  // Supabase = where data lives. Save/refresh the profile after sign-in.
  useEffect(() => {
    if (!user) return
    syncProfile(user).then((r) => {
      if (!r.ok) console.warn('Profile sync failed:', r.error)
    })
  }, [user])

  // Landing remounts when leaving CPL, so scroll to the target section ourselves (e.g. #services).
  useEffect(() => {
    if (inCpl || inHostel || inMedia || inEf || inOz || inCy || inSoko || inLabs || inMyClass || inChat || inGigs || inSkills || inJourney) { window.scrollTo(0, 0); return }
    const id = hash.slice(1)
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView())
  }, [hash, inCpl, inHostel, inMedia, inEf, inOz, inCy, inSoko, inLabs, inMyClass, inChat, inGigs, inSkills, inJourney])

  const signIn = useCallback(() => {
    if (!auth || !firebaseReady) {
      window.alert('Google sign-in is not configured. Check the Firebase settings in GitHub Actions repository secrets, then redeploy.')
      return
    }
    void signInWithPopup(auth, googleProvider).catch((error: unknown) => {
      window.alert(firebaseAuthErrorMessage(error))
    })
  }, [])
  const leaveSoko = useCallback(() => { window.location.hash = '#services' }, [])
  const done = useCallback(() => setShowPreloader(false), [])

  if (hash.startsWith('#/chuka-city')) return <ChukaCity user={user} authChecked={authChecked} onSignIn={signIn} />
  if (hash.startsWith('#/hostel/landlord') && authChecked) return <Hostel user={user} landlordOnly />
  if (hash.startsWith('#/attachment') && authChecked) return <Attachment user={user} />

  return (
    <>
      {isAccommodationManager ? <Hostel user={user} managerMode /> : hostelRole === 'landlord' ? <Hostel user={user} landlordOnly /> : inJourney ? <Journey user={user} route={hash} onSignIn={signIn} onBack={leaveSoko} /> : inCy ? <Cyber user={user} route={hash} /> : inGigs ? <Gigs user={user} onSignIn={signIn} onBack={leaveSoko} /> : inSkills ? <Skills user={user} onSignIn={signIn} onBack={leaveSoko} /> : inLabs ? <StudyLabs user={user} onSignIn={signIn} onBack={leaveSoko} /> : inMyClass ? <MyClass user={user} onBack={leaveSoko} onEditClass={() => { window.location.hash = '#campus-edit-profile' }} /> : inChat ? <ChukaChat user={user} route={hash} onSignIn={signIn} onBack={leaveSoko} /> : inSoko ? <Soko user={user} onSignIn={signIn} onBack={leaveSoko} /> : inCpl ? <Cpl user={user} route={hash} /> : inOz ? <Ozone user={user} route={hash} /> : inEf ? <Efootball user={user} route={hash} /> : inHostel ? <Hostel user={user} /> : inMedia ? <Media /> : <Landing user={user} />}
      {!showPreloader && <SessionNotice lostSession={lostSession && !user} onSignIn={signIn} onDismissLost={() => { markSignedOut(); setLostSession(false) }} />}
      {!showPreloader && <InstallPopup />}
      {showPreloader && <Preloader ready={authChecked} onDone={done} />}
    </>
  )
}
