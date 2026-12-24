import { useCallback, useState, type FormEvent } from 'react'
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, signInWithPopup, signInWithRedirect, signOut, type User } from 'firebase/auth'
import {
  ChevronDown, Download, Eye, EyeOff, UserRound,
} from 'lucide-react'
import { auth, firebaseReady, firebaseAuthErrorMessage, googleProvider, missingFirebaseConfig } from '../lib/firebase'
import { markSignedOut } from '../lib/session'
import Avatar from '../components/Avatar'
import StudentProfileEditor from '../components/StudentProfileEditor'
import GoogleSignInButton from '../components/GoogleSignInButton'
import MyClassCard from '../components/MyClassCard'
import type { StudentClassProfile } from '../lib/profile'
import { useInstall } from '../lib/install'
import './Landing.css'

const BASE = import.meta.env.BASE_URL

export default function Landing({ user }: { user: User | null }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [authOpen, setAuthOpen] = useState(false)
  const [profileEditorOpen, setProfileEditorOpen] = useState(false)
  const [accountRole, setAccountRole] = useState<'Student' | 'Landlord' | 'Lecturer' | 'Accommodation officer'>('Student')
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [studentClass, setStudentClass] = useState<StudentClassProfile | null>(null)
  const updateStudentClass = useCallback((profile: StudentClassProfile | null) => {
    setStudentClass(profile)
    if (profile && !window.location.hash.includes('edit-profile')) window.location.hash = '#/my-class'
  }, [])
  const { installed, canInstall, install } = useInstall()

  async function handleSignIn() {
    if (!auth || !firebaseReady) {
      setError(`Google sign-in is not configured. Missing Firebase settings: ${missingFirebaseConfig.join(', ') || 'Firebase initialization'}. Add these as GitHub Actions repository secrets and redeploy.`)
      return
    }
    setBusy(true)
    setError('')
    try {
      await signInWithPopup(auth, googleProvider)
      setAuthOpen(false)
      setPassword('')
      setConfirmPassword('')
      window.location.hash = accountRole === 'Landlord' ? '#/hostel/landlord' : '#home'
    } catch (cause) {
      const code = (cause as { code?: string }).code
      if (code === 'auth/popup-blocked') {
        try {
          await signInWithRedirect(auth, googleProvider)
          return
        } catch (redirectCause) {
          setError(firebaseAuthErrorMessage(redirectCause))
        }
      } else {
        setError(firebaseAuthErrorMessage(cause))
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleEmailAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!auth) { setError('Firebase sign-in is not configured.'); return }
    if (authMode === 'signup' && password !== confirmPassword) { setError('Passwords do not match.'); return }
    setBusy(true)
    setError('')
    try {
      if (authMode === 'signup') await createUserWithEmailAndPassword(auth, email.trim(), password)
      else await signInWithEmailAndPassword(auth, email.trim(), password)
      setAuthOpen(false)
      setPassword('')
      setConfirmPassword('')
      if (accountRole === 'Landlord') window.location.hash = '#/hostel/landlord'
    } catch (cause) {
      const code = (cause as { code?: string }).code
      setError(code === 'auth/email-already-in-use' ? 'An account already uses this email. Sign in instead.' : code === 'auth/invalid-credential' ? 'Email or password is incorrect.' : code === 'auth/weak-password' ? 'Choose a password with at least 6 characters.' : (cause as Error).message || 'Could not complete sign-in.')
    } finally { setBusy(false) }
  }

  async function handleSignOut() {
    if (!auth) return
    setBusy(true)
    try {
      markSignedOut()
      await signOut(auth)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="landing" id="home">
      <header className="lp-header">
        <a className="lp-brand" href="#home" aria-label="Chuka Comrades home">
          <span className="lp-brand-crest"><img src={`${BASE}chukalogo.png`} alt="Chuka University crest" /></span>
          <span className="lp-brand-copy">
            <strong>Chuka Comrades</strong>
            <small>Student campus app</small>
          </span>
        </a>
        <nav className="lp-nav" aria-label="Main navigation">
          <a href="#campus">Student &amp; Library</a>
          <a href="#community">Community</a>
          <a href="#/soko">Chuka Soko</a>
          <a href="#community">Events &amp; Clubs</a>
          <a href="#/cpl">Chuka Premier League</a>
          <a className="lp-chat-nav" href="#/chat"><img src={`${BASE}chuka-chat.jpeg`} alt="" /> Chuka Chat</a>
        </nav>
        {user ? (
          <div className="lp-user-menu">
            <button className="lp-profile-avatar-trigger" type="button" onClick={() => setProfileEditorOpen(true)} aria-label="Edit your profile" title="Edit your profile"><Avatar src={user.photoURL} name={user.displayName} email={user.email} size={38} /></button>
            <button className="lp-btn lp-btn-soft" onClick={handleSignOut} disabled={busy}>Sign out</button>
          </div>
        ) : (
          <label className="lp-role-picker"><span className="lp-role-caption">Account type</span>
            <span className="lp-role-control"><UserRound size={16} aria-hidden="true" />
            <select aria-label="Choose account type" value={accountRole} onChange={(event) => setAccountRole(event.target.value as typeof accountRole)}>
              <option>Student</option><option>Landlord</option><option>Lecturer</option><option>Accommodation officer</option>
            </select>
            <ChevronDown size={15} aria-hidden="true" /></span>
          </label>
        )}
      </header>

      <main>
        <section id="community" className="landing-chat-logo" aria-label="Chuka community apps">
          <a href="#/chuka-city" aria-label="Open Chuka City game" title="Open Chuka City"><img src={`${BASE}chuka-city.jpeg`} alt="Chuka City" /></a>
        </section>

        <section className="student-section" id="campus">
          <div className="student-helper-card">
            <span className="student-helper-kicker">YOUR STUDENT SPACE</span>
            <h2>{user ? `Welcome, ${user.displayName || 'Comrade'}` : `Chuka Comrades ${accountRole}`}</h2>
            <p>{user ? studentClass ? 'Your student profile is ready.' : 'Complete your student details to set up your class space.' : `Sign in to set up your ${accountRole.toLowerCase()} space and get started.`}</p>
            {!user && <><GoogleSignInButton onClick={() => { setAuthMode('signin'); void handleSignIn() }} disabled={busy} label={`Continue as ${accountRole}`} /><button className="student-helper-signup" type="button" onClick={() => { setAuthMode('signup'); setError(''); setAuthOpen(true) }}>Sign up as {accountRole.toLowerCase()} today</button></>}
          </div>
          {user && <MyClassCard user={user} onSignIn={() => setAuthOpen(true)} onClassChange={updateStudentClass} onOpenClass={() => { window.location.hash = '#/my-class' }} />}
        </section>
      </main>

      <footer className="lp-footer">
        <img src={`${BASE}chukalogo.png`} alt="Chuka University crest" />
        <span>© {new Date().getFullYear()} Chuka Comrades · Made for student life.</span>
        {!installed && <button className="lp-install-link" onClick={() => canInstall ? void install() : alert('Open your browser menu and choose “Install app” or “Add to Home Screen”.')}><Download size={15} /> Install app</button>}
      </footer>
      {profileEditorOpen && user && <StudentProfileEditor user={user} onClose={() => setProfileEditorOpen(false)} />}
      {authOpen && <div className="auth-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAuthOpen(false) }}>
        <section className="auth-dialog" role="dialog" aria-modal="true" aria-labelledby="auth-title">
          <button className="auth-close" type="button" onClick={() => setAuthOpen(false)} aria-label="Close sign-in">×</button>
          <img className="auth-brand-logo" src={`${BASE}chukalogo.png`} alt="Chuka Comrades" />
          <h2 id="auth-title">{authMode === 'signin' ? 'Welcome back' : 'Create your account'}</h2>
          <p>Sign in to Chuka Comrades with your Google account or email.</p>
          <GoogleSignInButton onClick={handleSignIn} disabled={busy} label="Continue with Google" />
          <div className="auth-divider"><span>or use email</span></div>
          <form className="auth-form" onSubmit={handleEmailAuth}>
            <label>Email address<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            <label>Password<span className="auth-password-wrap"><input type={showPassword ? 'text' : 'password'} autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'} minLength={6} required value={password} onChange={(event) => setPassword(event.target.value)} /><button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>
            {authMode === 'signup' && <label>Confirm password<span className="auth-password-wrap"><input type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" minLength={6} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /><button type="button" onClick={() => setShowConfirmPassword((value) => !value)} aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}>{showConfirmPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>}
            <button className="lp-btn auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : authMode === 'signin' ? 'Sign in' : 'Create account'}</button>
          </form>
          {error && <p className="lp-error" role="alert">{error}</p>}
          <button className="auth-mode-toggle" type="button" onClick={() => { setAuthMode(authMode === 'signin' ? 'signup' : 'signin'); setError('') }}>{authMode === 'signin' ? 'New to Chuka Comrades? Create an account' : 'Already registered? Sign in'}</button>
        </section>
      </div>}
    </div>
  )
}
