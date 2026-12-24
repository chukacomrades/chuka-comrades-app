import { useEffect, useState, type FormEvent } from 'react'
import type { User } from 'firebase/auth'
import { ArrowLeft, ArrowRight, AtSign, EyeOff, LoaderCircle, Menu, ShieldCheck, UserRound, X } from 'lucide-react'
import { ChatRoom } from '../components/CitChat'
import GoogleSignInButton from '../components/GoogleSignInButton'
import { supabase } from '../lib/supabase'
import { pesapalReturnUrls } from '../lib/pesapalFlow'
import './ChukaChat.css'

const BASE = import.meta.env.BASE_URL
type Props = { user: User | null; route: string; onSignIn: () => void; onBack: () => void; embedded?: boolean }
type Mode = 'choose' | 'username-setup' | 'named' | 'anonymous'
type AnonymousAccess = { trial_ends_at: string | null; paid_until: string | null; has_access: boolean; access_type: 'paid' | 'expired' }
type ChatMemberCounts = { named_count: number; anonymous_count: number }
const keyFor = (uid: string) => `chuka-chat-username:${uid}`

export default function ChukaChat({ user, route, onSignIn, onBack, embedded = false }: Props) {
  const [mode, setMode] = useState<Mode>('choose')
  const [username, setUsername] = useState('')
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)
  const [anonymousAccess, setAnonymousAccess] = useState<AnonymousAccess | null>(null)
  const [accessLoading, setAccessLoading] = useState(false)
  const [accessError, setAccessError] = useState('')
  const [paymentBusy, setPaymentBusy] = useState(false)
  const [billingPhone, setBillingPhone] = useState('')
  const [memberCounts, setMemberCounts] = useState<ChatMemberCounts>({ named_count: 0, anonymous_count: 0 })

  async function refreshMemberCounts() {
    if (!supabase) return
    const { data, error } = await supabase.rpc('cit_community_member_counts')
    if (error) return
    const row = (Array.isArray(data) ? data[0] : data) as ChatMemberCounts | null
    if (row) setMemberCounts({ named_count: Number(row.named_count) || 0, anonymous_count: Number(row.anonymous_count) || 0 })
  }

  async function refreshAnonymousAccess() {
    if (!supabase || !user) return
    setAccessLoading(true); setAccessError('')
    const { data, error } = await supabase.rpc('cit_anonymous_access_status')
    setAccessLoading(false)
    if (error) { setAccessError(error.message); return }
    setAnonymousAccess((Array.isArray(data) ? data[0] : data) as AnonymousAccess)
  }

  useEffect(() => {
    let cancelled = false
    if (!user) { setUsername(''); setLoading(false); return }
    setLoading(true)
    const savedPhone = user.phoneNumber || ''
    setBillingPhone(savedPhone.replace(/^\+?254/, '0').replace(/[\s()-]/g, ''))
    const loadName = async () => {
      const { data } = supabase ? await supabase.from('profiles').select('display_name').eq('id', user.uid).maybeSingle() : { data: null }
      if (cancelled) return
      setUsername(data?.display_name?.trim() || user.displayName || 'Comrade')
      setMode(route.includes('/anonymous') ? 'anonymous' : 'named')
      setLoading(false)
    }
    void loadName().catch(() => {
      if (cancelled) return
      setUsername(user.displayName || 'Comrade')
      setMode(route.includes('/anonymous') ? 'anonymous' : 'named')
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [user, route])

  useEffect(() => {
    if (user && mode === 'anonymous') void refreshAnonymousAccess()
    else setAnonymousAccess(null)
  }, [user, mode])

  useEffect(() => { void refreshMemberCounts() }, [])

  useEffect(() => {
    if (!supabase || !user) return
    if (mode === 'named') {
      void supabase.rpc('cit_join_community_room', { p_room: 'chuka-community-named' }).then(() => { void refreshMemberCounts() })
    } else if (mode === 'anonymous' && anonymousAccess?.has_access) {
      void supabase.rpc('cit_join_community_room', { p_room: 'chuka-community-anonymous' }).then(() => { void refreshMemberCounts() })
    }
  }, [user, mode, anonymousAccess?.has_access])

  function saveUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user) return
    const clean = draft.trim().replace(/\s+/g, ' ')
    if (clean.length < 2 || clean.length > 24) return
    localStorage.setItem(keyFor(user.uid), clean)
    setUsername(clean)
    setMode('named')
    if (!embedded) window.location.hash = '#/chat/named'
  }

  function choose(next: 'named' | 'anonymous') {
    if (next === 'named' && !username) { setMode('username-setup'); return }
    setMode(next)
    if (!embedded) window.location.hash = next === 'named' ? '#/chat/named' : '#/chat/anonymous'
  }

  async function startAnonymousPayment() {
    if (!supabase) { setAccessError('Payment service is not connected.'); return }
    const phone = billingPhone.trim().replace(/[\s()-]/g, '').replace(/^\+?254/, '0')
    if (!/^0[17]\d{8}$/.test(phone)) { setAccessError('Enter a valid Kenyan phone number, for example 0712345678, for Pesapal checkout.'); return }
    setPaymentBusy(true); setAccessError('')
    const { data, error } = await supabase.functions.invoke('start-anonymous-chat-payment', { body: { ...pesapalReturnUrls('student_subscription'), billingPhone: phone } })
    setPaymentBusy(false)
    if (error || !data?.authorizationUrl) {
      let detail = typeof data?.error === 'string' ? data.error : ''
      const context = error && 'context' in error ? (error as { context?: unknown }).context : null
      if (!detail && context instanceof Response) {
        try { const payload = await context.clone().json() as { error?: string }; detail = payload.error || '' } catch { /* Keep the SDK message below. */ }
      }
      setAccessError(detail || error?.message || 'Could not open Pesapal checkout.'); return
    }
    window.location.assign(data.authorizationUrl)
  }

  if (embedded) return <div className="chat-page chat-community-page chat-embedded">
    <section className="chat-community-room">
      <div className="chat-community-room-head"><img className="chat-embedded-logo" src={`${BASE}chuka-chat.jpeg`} alt="" /><div><span className="chat-section-kicker">YOUR CAMPUS COMMUNITY</span><h1>Chuka Chat</h1><p>Campus conversation</p></div></div>
      <div className="chat-community-room-body"><ChatRoom room="chuka-community-named" user={user} onSignIn={onSignIn} title="Campus conversation" sub="Username chat" placeholder="Type a message…" displayName={username || user?.displayName || 'Comrade'} /></div>
    </section>
    <a className="chat-embedded-more" href="#/chat">Open chat options</a>
  </div>

  return <div className="chat-page chat-community-page">
    {!embedded && <header className="chat-topbar">
      <button className="chat-back" onClick={onBack}><ArrowLeft size={17} /> Chuka Comrades</button>
      <a className="chat-brand" href="#/chat"><img src={`${BASE}chuka-chat.jpeg`} alt="" /><span><strong>Chuka Chat</strong><small>Community conversations</small></span></a>
      <span className="chat-lock"><ShieldCheck size={14} /> Campus chat</span>
      <div className="chat-app-menu"><button type="button" aria-label={menuOpen ? 'Close menu' : 'Open menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? <X size={19}/> : <Menu size={19}/>}<span>{menuOpen ? 'Close' : 'Menu'}</span></button>{menuOpen && <nav aria-label="Chuka Comrades sections"><a href="#/soko">Chuka Soko</a><a href="#/cpl">Premier League</a><a href="#community">Events &amp; Clubs</a></nav>}</div>
    </header>}

    {!user ? <section className="chat-signin"><img src={`${BASE}chuka-chat.jpeg`} alt="Chuka Chat" /><h1>Join the conversation</h1><p>Sign in to Chuka Comrades to use your username and anonymous identities.</p><GoogleSignInButton onClick={onSignIn} label="Sign in with Google" /></section>
      : loading ? <div className="chat-loading"><LoaderCircle className="chat-spin" size={24} /> Opening Chuka Chat…</div>
      : mode === 'choose' ? <section className="chat-community-entry">
        <div className="chat-community-intro"><img src={`${BASE}chuka-chat.jpeg`} alt="" /><span className="chat-section-kicker">YOUR CAMPUS COMMUNITY</span><h1>How would you like to join?</h1><p>You have two chat identities connected to your Comrades account. Pick the one you want to use for this visit.</p></div>
        <div className="chat-identity-grid">
          <button className="chat-identity-card named" onClick={() => choose('named')}><span className="chat-identity-icon"><AtSign size={23} /></span><strong>Use my username</strong><small className="chat-member-count">{memberCounts.named_count.toLocaleString()} joined members</small><small>{username ? `Continue as ${username}` : 'Choose a username the first time you join.'}</small><b>{username ? 'Enter named chat' : 'Set username'} <ArrowRight size={16} /></b></button>
          <button className="chat-identity-card anonymous" onClick={() => choose('anonymous')}><span className="chat-identity-icon"><EyeOff size={23} /></span><strong>Chuka Unfiltered Confessions</strong><small className="chat-member-count">{memberCounts.anonymous_count.toLocaleString()} joined members</small><small>Your account name and saved username won’t be shown in this chat.</small><b>Enter anonymous chat <ArrowRight size={16} /></b></button>
        </div>
        <p className="chat-identity-note"><ShieldCheck size={15} /> Both identities belong to your signed-in account. Your account details stay private to other chat members.</p>
      </section>
      : mode === 'username-setup' ? <section className="chat-setup chat-username-setup"><div className="chat-setup-brand"><img src={`${BASE}chuka-chat.jpeg`} alt="" /><span><small>SET UP YOUR CHAT IDENTITY</small><h1>Choose your username</h1><p>This is the name other people will see when you join with your username identity.</p></span></div><form onSubmit={saveUsername}><label className="chat-field">Username<span>@</span><input value={draft} onChange={(event) => setDraft(event.target.value.slice(0, 24))} placeholder="e.g. njeri.m" autoComplete="nickname" minLength={2} maxLength={24} required /></label><p className="chat-privacy-copy"><ShieldCheck size={15} /> You can also join anonymously any time. Your Comrades account remains linked for access and moderation.</p><button className="chat-primary" type="submit">Save username &amp; continue</button></form></section>
      : mode === 'anonymous' && accessLoading ? <div className="chat-loading"><LoaderCircle className="chat-spin" size={24} /> Starting your anonymous access…</div>
      : mode === 'anonymous' && !anonymousAccess?.has_access ? <section className="chat-access-gate"><span className="chat-identity-icon anonymous"><EyeOff size={22}/></span><span className="chat-section-kicker">ANONYMOUS COMMUNITY</span><h1>{anonymousAccess ? 'Activate anonymous access' : 'Set up anonymous access'}</h1><p>Anonymous confessions, requests and connections are available for KSh 30 per week. Pay securely through Pesapal to activate your access.</p><label className="chat-pay-phone">Pesapal phone number<input type="tel" value={billingPhone} onChange={(event) => setBillingPhone(event.target.value)} placeholder="0712345678" autoComplete="tel" /></label>{accessError && <p className="chat-access-error">{accessError}</p>}<button className="chat-primary" disabled={paymentBusy} onClick={() => void startAnonymousPayment()}>{paymentBusy ? 'Opening Pesapal…' : 'Pay KSh 30 for 7 days'}</button><button className="chat-access-refresh" onClick={() => void refreshAnonymousAccess()}>Check access status</button><small>Weekly renewal is manual. Your access begins when Pesapal confirms payment.</small></section>
      : <section className="chat-community-room"><div className="chat-community-room-head"><span className={`chat-identity-icon ${mode}`} >{mode === 'named' ? <UserRound size={21} /> : <EyeOff size={21} />}</span><div><span className="chat-section-kicker">{mode === 'named' ? 'USERNAME CHAT' : 'ANONYMOUS CHAT'}</span><h1>{mode === 'named' ? username : 'Anonymous'}</h1><p>{mode === 'named' ? 'Signed in to the campus conversation.' : anonymousAccess?.paid_until ? `Access active until ${new Date(anonymousAccess.paid_until).toLocaleDateString('en-KE')}.` : 'Your username and account name are hidden from other members.'}</p></div><button className="chat-primary chat-switch-identity" aria-label={mode === 'named' ? 'Chuka Unfiltered Confessions' : 'Return to username chat'} title={mode === 'named' ? 'Chuka Unfiltered Confessions' : 'Return to username chat'} onClick={() => choose(mode === 'named' ? 'anonymous' : 'named')}>{mode === 'named' ? <img className="chat-confession-logo" src={`${BASE}chuka-unfiltered-confession.jfif`} alt="Chuka Unfiltered Confessions" /> : 'Return to username chat'}</button></div>
        <div className="chat-community-room-body"><ChatRoom room={mode === 'named' ? 'chuka-community-named' : 'chuka-community-anonymous'} user={user} onSignIn={onSignIn} title={mode === 'named' ? 'Chuka Chat' : 'Chuka Unfiltered Confessions'} sub={mode === 'named' ? 'Campus conversation' : 'Anonymous conversation'} placeholder="Type a message…" displayName={mode === 'named' ? username : 'Anonymous Comrade'} /></div>
      </section>}
    {!embedded && <footer className="chat-footer"><span>Chuka Chat</span><span>·</span><span>Connect with your campus community</span></footer>}
  </div>
}
