import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { User } from 'firebase/auth'
import { Camera, FileText, Heart, MessageCircle, Paperclip, Plus, Reply, Send, Smile, X } from 'lucide-react'
import { siWhatsapp } from 'simple-icons'
import { supabase } from '../lib/supabase'
import { errMsg } from '../lib/hub'
import './Cit.css'

export type CitReply = { user_id: string; user_name: string; body: string; created_at: string; reply_to?: number }
type PollOption = { text: string; image_path?: string; image_url?: string }
export type CitMsg = { id: number; room: string; user_id: string; user_name: string; is_staff: boolean; body: string; kind?: string; attachment_url?: string; attachment_name?: string; poll?: { options: PollOption[]; votes: Record<string, number> }; likes?: string[]; replies?: CitReply[]; visibility?: 'public' | 'personal'; recipient_user_id?: string | null; view_once?: boolean; created_at: string }
type Props = { room: string; user: User | null; onSignIn: () => void; isAdmin?: boolean; title?: string; sub?: string; placeholder?: string; displayName?: string }

const when = (s: string) => new Date(s).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })
async function withSignedAttachments(items: CitMsg[]) {
  const client = supabase
  if (!client) return items
  return Promise.all(items.map(async (item) => {
    if (!item.attachment_url || item.view_once || /^https?:\/\//i.test(item.attachment_url)) return item
    const { data, error } = await client.storage.from('cit-chat-uploads').createSignedUrl(item.attachment_url, 60 * 60)
    return error || !data ? item : { ...item, attachment_url: data.signedUrl, poll: item.poll ? { ...item.poll, options: await Promise.all(item.poll.options.map(async (option) => { if (!option.image_path) return option; const signed = await client.storage.from('cit-chat-uploads').createSignedUrl(option.image_path, 60 * 60); return signed.data ? { ...option, image_url: signed.data.signedUrl } : option })) } : undefined }
  }))
}

/** One realtime chat room. Used for the live chat, the discussion under a class, and the private student-to-admin thread. */
export function ChatRoom({ room, user, onSignIn, isAdmin = false, title = 'Chat', sub, placeholder = 'Write a message…', displayName }: Props) {
  const [msgs, setMsgs] = useState<CitMsg[]>([])
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [replyTo, setReplyTo] = useState<CitMsg | null>(null)
  const [replyDraft, setReplyDraft] = useState('')
  const [replyParent, setReplyParent] = useState<number | undefined>()
  const [showStickers, setShowStickers] = useState(false)
  const [composeFile, setComposeFile] = useState<File | null>(null)
  const [pollOpen, setPollOpen] = useState(false)
  const [pollQuestion, setPollQuestion] = useState('')
  const [pollOptions, setPollOptions] = useState(['', ''])
  const [pollImages, setPollImages] = useState<(File | null)[]>([null, null])
  const [viewPollImage, setViewPollImage] = useState<{ url: string; label: string } | null>(null)
  const [personalTarget, setPersonalTarget] = useState<CitMsg | null>(null)
  const [personalMenuMessage, setPersonalMenuMessage] = useState<number | null>(null)
  const [viewOnceSeen, setViewOnceSeen] = useState<number[]>([])
  const [viewOnceImage, setViewOnceImage] = useState<{ url: string; kind: string } | null>(null)
  const [viewOnceBusy, setViewOnceBusy] = useState<number | null>(null)
  const [viewOnceDraft, setViewOnceDraft] = useState(false)
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [openReplies, setOpenReplies] = useState<number[]>([])
  const box = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const uid = user?.uid ?? ''

  // load the latest messages, then listen for new and deleted ones
  useEffect(() => {
    if (!supabase || !user) return
    let alive = true
    setMsgs([])
    void supabase.from('cit_messages').select('*').eq('room', room).order('id', { ascending: false }).limit(60).then(async ({ data, error }) => {
      if (!alive) return
      if (error) setErr(error.message)
      else setMsgs(await withSignedAttachments(((data ?? []) as CitMsg[]).reverse()))
    })
    const ch = supabase.channel(`cit:${room}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'cit_messages', filter: `room=eq.${room}` }, (p) => {
        const m = p.new as CitMsg
        void withSignedAttachments([m]).then(([signed]) => setMsgs((cur) => (cur.some((x) => x.id === signed.id) ? cur : [...cur, signed].slice(-200))))
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'cit_messages' }, (p) => {
        const id = (p.old as { id?: number }).id
        if (id) setMsgs((cur) => cur.filter((x) => x.id !== id))
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'cit_messages', filter: `room=eq.${room}` }, (p) => {
        const message = p.new as CitMsg
        setMsgs((cur) => cur.map((x) => x.id === message.id ? message : x))
      })
      .subscribe()
    return () => { alive = false; void supabase?.removeChannel(ch) }
  }, [room, user])

  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }) }, [msgs])

  async function send(e: FormEvent) {
    e.preventDefault()
    const body = text.trim()
    if ((!body && !composeFile) || !supabase || !user) return
    setBusy(true); setErr('')
    let attachment_url: string | null = null, attachment_name: string | null = null, kind = 'text'
    if (composeFile) {
      const path = `${uid}/${crypto.randomUUID()}-${composeFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
      const { error: uploadError } = await supabase.storage.from('cit-chat-uploads').upload(path, composeFile, { contentType: composeFile.type })
      if (uploadError) { setBusy(false); setErr(uploadError.message); return }
      attachment_url = path; attachment_name = composeFile.name
      kind = composeFile.type.startsWith('image/') ? 'image' : composeFile.type.startsWith('video/') ? 'video' : 'file'
    }
    const { data, error } = await supabase.from('cit_messages').insert({ room, body, user_id: uid, user_name: displayName ?? user.displayName ?? '', kind, attachment_url, attachment_name, visibility: personalTarget ? 'personal' : 'public', recipient_user_id: personalTarget?.user_id ?? null, view_once: !personalTarget && viewOnceDraft && (kind === 'image' || kind === 'video') }).select().single()
    setBusy(false)
    if (error) { setErr(error.message); return }
    setText(''); setReplyTo(null); setComposeFile(null); setPersonalTarget(null); setViewOnceDraft(false)
    const [m] = await withSignedAttachments([data as CitMsg])
    setMsgs((cur) => (cur.some((x) => x.id === m.id) ? cur : [...cur, m]))
  }
  async function sendPoll(event: FormEvent) {
    event.preventDefault()
    const options = pollOptions.map((x, i) => ({ text: x.trim(), image: pollImages[i] })).filter((x) => x.text || x.image)
    if (!supabase || !user || !pollQuestion.trim() || options.length < 2) return
    const storedOptions: PollOption[] = []
    for (let i = 0; i < options.length; i++) {
      const option = options[i]
      let image_path: string | undefined
      if (option.image) {
        image_path = `${uid}/${crypto.randomUUID()}-${option.image.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
        const { error: imageError } = await supabase.storage.from('cit-chat-uploads').upload(image_path, option.image, { contentType: option.image.type })
        if (imageError) { setErr(imageError.message); return }
      }
      storedOptions.push({ text: option.text, ...(image_path ? { image_path } : {}) })
    }
    const { data, error } = await supabase.from('cit_messages').insert({ room, body: pollQuestion.trim(), user_id: uid, user_name: displayName ?? user.displayName ?? '', kind: 'poll', poll: { options: storedOptions, votes: {} } }).select().single()
    if (error) setErr(error.message); else setMsgs((cur) => [...cur, data as CitMsg])
    setPollOpen(false); setPollQuestion(''); setPollOptions(['','']); setPollImages([null,null])
  }
  async function vote(m: CitMsg, option: number) {
    if (!supabase || !user || !m.poll) return
    const votes = { ...m.poll.votes, [uid]: option }
    const poll = { ...m.poll, votes }
    setMsgs((cur) => cur.map((x) => x.id === m.id ? { ...x, poll } : x))
    const { error } = await supabase.from('cit_messages').update({ poll }).eq('id', m.id)
    if (error) setErr(error.message)
  }
  async function sendSticker(value: string) {
    if (!supabase || !user) return
    setBusy(true); setErr('')
    const { data, error } = await supabase.from('cit_messages').insert({ room, body: value, user_id: uid, user_name: displayName ?? user.displayName ?? '', kind: 'sticker' }).select().single()
    setBusy(false); setShowStickers(false)
    if (error) setErr(error.message); else setMsgs((cur) => [...cur, data as CitMsg])
  }
  async function react(m: CitMsg) {
    if (!supabase || !user) return
    const likes = m.likes ?? []
    const next = likes.includes(uid) ? likes.filter((id) => id !== uid) : [...likes, uid]
    setMsgs((cur) => cur.map((x) => x.id === m.id ? { ...x, likes: next } : x))
    const { error } = await supabase.from('cit_messages').update({ likes: next }).eq('id', m.id)
    if (error) setErr(error.message)
  }
  async function reply(event: FormEvent) {
    event.preventDefault()
    if (!replyTo || !supabase || !user) return
    const body = replyDraft.trim(); if (!body) return
    const replies = [...(replyTo.replies ?? []), { user_id: uid, user_name: displayName ?? user.displayName ?? '', body, created_at: new Date().toISOString(), ...(replyParent === undefined ? {} : { reply_to: replyParent }) }]
    const { error } = await supabase.from('cit_messages').update({ replies }).eq('id', replyTo.id)
    if (error) setErr(error.message)
    else setMsgs((cur) => cur.map((m) => m.id === replyTo.id ? { ...m, replies } : m))
    setReplyDraft(''); setReplyTo(null); setReplyParent(undefined)
  }
  async function share(m: CitMsg) {
    const content = m.body || m.attachment_url || ''
    const url = `https://wa.me/?text=${encodeURIComponent(`Chuka Chat · ${m.user_name}: ${content}`)}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }
  async function remove(id: number) {
    if (!supabase) return
    const { error } = await supabase.from('cit_messages').delete().eq('id', id)
    if (error) setErr(error.message); else setMsgs((cur) => cur.filter((x) => x.id !== id))
  }
  async function openViewOnce(message: CitMsg) {
    if (!supabase || !message.attachment_url || viewOnceBusy) return
    setViewOnceBusy(message.id)
    const { data, error } = await supabase.functions.invoke('open-cit-view-once', { body: { messageId: message.id } })
    setViewOnceBusy(null)
    if (error || !data?.url) { setErr(error?.message || data?.error || 'Could not open this media.'); if (error?.context?.status === 409) setViewOnceSeen((current) => [...new Set([...current, message.id])]); return }
    setViewOnceSeen((current) => [...current, message.id])
    setViewOnceImage({ url: data.url, kind: data.kind || message.kind || 'image' })
  }
  function openPersonal(message: CitMsg) {
    if (message.user_id === uid || message.visibility === 'personal') return
    setPersonalMenuMessage(null)
    setPersonalTarget(message)
    setText('')
    document.querySelector<HTMLTextAreaElement>('.cit-send-rich textarea')?.focus()
  }
  async function mute(m: CitMsg) {
    if (!supabase || !window.confirm(`Mute ${m.user_name || 'this person'}? They will not be able to post.`)) return
    const { error } = await supabase.rpc('cit_mute', { target: m.user_id, why: 'Muted from chat' })
    setErr(error ? error.message : `${m.user_name || 'User'} is muted.`)
  }

  return (
    <div className="cit-chat">
      <div className="cit-chat-head"><strong><MessageCircle size={15} style={{ verticalAlign: -2 }} /> {title}</strong>{sub && <small>{sub}</small>}</div>
      {!supabase ? <p className="cit-note">Chat is not connected yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env and run the chat SQL.</p>
        : !user ? <>
          <div className="cit-msgs"><div className="cit-empty">Sign in to view the campus conversation.</div></div>
          <div className="cit-send cit-send-rich"><textarea rows={1} placeholder="Sign in to write a message…" aria-label="Message" disabled /><button type="button" className="sl-primary small" onClick={onSignIn}>Sign in</button></div>
        </>
        : (
          <>
            <div className="cit-msgs" ref={box}>
              {msgs.length === 0 && <div className="cit-empty">No messages yet. Say hello 👋</div>}
              {msgs.map((m) => (
                <div key={m.id} className={`cit-msg ${m.user_id === uid ? 'mine' : ''} ${m.is_staff ? 'staff' : ''} ${m.visibility === 'personal' ? 'cit-personal' : ''}`} onContextMenu={(event) => { if (room === 'chuka-community-anonymous' && m.user_id !== uid && m.visibility !== 'personal') { event.preventDefault(); setPersonalMenuMessage(m.id) } }} onPointerDown={() => { if (room === 'chuka-community-anonymous' && m.user_id !== uid && m.visibility !== 'personal') longPressTimer.current = setTimeout(() => setPersonalMenuMessage(m.id), 550) }} onPointerUp={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current) }} onPointerLeave={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current) }}>
                  <b>{m.visibility === 'personal' ? (m.user_id === uid ? 'Personal · only to the original sender' : 'Personal message to you') : (m.user_id === uid ? 'You' : m.user_name || 'Student')}{m.is_staff && <span className="cit-badge">Admin</span>}
                    {(isAdmin || m.user_id === uid) && <span className="cit-tools"><button onClick={() => void remove(m.id)}>Delete</button>{isAdmin && !m.is_staff && <button onClick={() => void mute(m)}>Mute</button>}</span>}
                    {isAdmin && m.is_staff && <span className="cit-tools"><button onClick={() => void remove(m.id)}>Delete</button></span>}
                  </b>
                  {m.body && (m.kind === 'sticker' ? <span className="cit-sticker">{m.body}</span> : <span>{m.body}</span>)}
                  {personalMenuMessage === m.id && <div className="cit-personal-menu"><strong>Share something privately?</strong><button type="button" onClick={() => openPersonal(m)}>Personal · only to this sender</button><button type="button" onClick={() => setPersonalMenuMessage(null)}>Cancel</button></div>}
                  {m.attachment_url && m.view_once && m.user_id !== uid && <button className="cit-view-once-open" disabled={viewOnceSeen.includes(m.id) || viewOnceBusy === m.id} onClick={() => void openViewOnce(m)}>{viewOnceSeen.includes(m.id) ? 'Viewed once · media closed' : viewOnceBusy === m.id ? 'Opening…' : `Open ${m.kind === 'video' ? 'video' : 'photo'} once`}</button>}
                  {m.attachment_url && m.view_once && m.user_id === uid && <small className="cit-view-once-sent">◉ View-once {m.kind === 'video' ? 'video' : 'photo'} sent</small>}
                  {m.attachment_url && !m.view_once && (m.kind === 'image' ? <a href={m.attachment_url} target="_blank" rel="noreferrer"><img className="cit-attachment-image" src={m.attachment_url} alt={m.attachment_name || 'Shared image'} /></a> : m.kind === 'video' ? <video className="cit-attachment-video" src={m.attachment_url} controls /> : <a className="cit-file" href={m.attachment_url} target="_blank" rel="noreferrer"><FileText size={17} />{m.attachment_name || 'Download file'}</a>)}
                  {m.kind === 'poll' && m.poll && <div className="cit-poll"><strong>Poll</strong>{m.poll.options.map((option, index) => <button key={index} onClick={() => void vote(m,index)} className={m.poll?.votes[uid] === index ? 'voted' : ''}>{option.image_url && <img role="button" tabIndex={0} onClick={(event) => { event.stopPropagation(); setViewPollImage({ url: option.image_url!, label: option.text || 'Poll option image' }) }} onKeyDown={(event) => { if (event.key === 'Enter') { event.stopPropagation(); setViewPollImage({ url: option.image_url!, label: option.text || 'Poll option image' }) } }} src={option.image_url} alt={`View image for ${option.text || 'poll option'}`} title="Tap to view image"/>}<span>{option.text}</span><small>{Object.values(m.poll?.votes ?? {}).filter((v) => v === index).length} votes</small></button>)}</div>}
                  <small>{when(m.created_at)}</small>
                  {m.visibility !== 'personal' && <div className="cit-message-actions"><button onClick={() => void react(m)} aria-label="Like message"><Heart size={14} fill={(m.likes ?? []).includes(uid) ? 'currentColor' : 'none'} />Like{m.likes?.length ? ` · ${m.likes.length}` : ''}</button><button onClick={() => { setReplyTo((current) => current?.id === m.id ? null : m); setReplyDraft(''); setOpenReplies((cur) => cur.includes(m.id) ? cur : [...cur, m.id]) }} aria-label="Reply to message"><Reply size={14} />Reply</button><button onClick={() => void share(m)} aria-label="Share message"><svg width="16" height="16" viewBox="0 0 24 24" role="img" aria-label="WhatsApp"><path fill="currentColor" d={siWhatsapp.path}/></svg>Share</button></div>}
                  {(!!m.replies?.length || replyTo?.id === m.id) && <><button className="cit-replies-toggle" onClick={() => setOpenReplies((cur) => cur.includes(m.id) ? cur.filter((id) => id !== m.id) : [...cur, m.id])}>{openReplies.includes(m.id) ? 'Hide replies' : `View ${m.replies?.length ?? 0} ${m.replies?.length === 1 ? 'reply' : 'replies'}`}</button>{openReplies.includes(m.id) && <div className="cit-replies">{m.replies?.map((r, i) => <div className="cit-reply-item" key={`${m.id}-${i}`}><p><b>{r.user_name || 'Comrade'}:</b> {r.body}</p><button type="button" onClick={() => { setReplyTo(m); setReplyParent(i); setReplyDraft(''); setOpenReplies((cur) => cur.includes(m.id) ? cur : [...cur, m.id]) }}>Reply</button>{m.replies?.map((child, childIndex) => child.reply_to === i && <p className="cit-nested-reply" key={`${m.id}-${childIndex}`}><b>{child.user_name || 'Comrade'} replied:</b> {child.body}</p>)}</div>)}{replyTo?.id === m.id && <form className="cit-inline-reply" onSubmit={(event) => void reply(event)}><input value={replyDraft} onChange={(event) => setReplyDraft(event.target.value)} maxLength={500} placeholder={replyParent === undefined ? `Reply to ${m.user_name || 'Comrade'}…` : 'Reply to this reply…'} aria-label="Write a reply" autoFocus /><button type="submit" disabled={!replyDraft.trim()} aria-label="Send reply"><Send size={15} /></button></form>}</div>}</>}
                </div>
              ))}
            </div>
            {err && <p className="cit-note" style={{ color: '#b3261e', paddingTop: 0 }}>{err}</p>}
            {showStickers && <div className="cit-stickers">{['😀','😂','🥹','❤️','🔥','🎉','💚','👋','👍','🙏','✨','🫶','😎','🤝','📚','⚽'].map((s) => <button type="button" key={s} onClick={() => void sendSticker(s)}>{s}</button>)}</div>}
            {viewPollImage && <div className="cit-poll-image-viewer" role="dialog" aria-modal="true" aria-label={viewPollImage.label} onClick={() => setViewPollImage(null)}><button type="button" onClick={() => setViewPollImage(null)} aria-label="Close image">×</button><img src={viewPollImage.url} alt={viewPollImage.label} onClick={(event) => event.stopPropagation()}/><small>{viewPollImage.label}</small></div>}
            {viewOnceImage && <div className="cit-view-once-viewer" role="dialog" aria-modal="true" onClick={() => setViewOnceImage(null)}><p>View once · closing removes it from this view</p><button type="button" onClick={() => setViewOnceImage(null)} aria-label="Close">×</button>{viewOnceImage.kind === 'video' ? <video src={viewOnceImage.url} autoPlay controls onEnded={() => setViewOnceImage(null)} onClick={(event) => event.stopPropagation()} /> : <img src={viewOnceImage.url} alt="View-once media" onClick={(event) => event.stopPropagation()} />}</div>}
            {pollOpen && <form className="cit-poll-create" onSubmit={(event) => void sendPoll(event)}><button className="cit-poll-close" type="button" onClick={() => setPollOpen(false)}><X size={16}/></button><strong>Create a poll</strong><input value={pollQuestion} onChange={(e) => setPollQuestion(e.target.value)} placeholder="Ask a question" maxLength={240} required/>{pollOptions.map((option,index) => <div className="cit-poll-option-edit" key={index}><input value={option} onChange={(e) => setPollOptions((cur) => cur.map((x,i) => i===index?e.target.value:x))} placeholder={`Option ${index+1} (text or image)`} maxLength={100}/><label title="Add option image">🖼<input type="file" accept="image/*" onChange={(e) => setPollImages((cur) => cur.map((f,i) => i===index?(e.target.files?.[0] ?? null):f))}/></label></div>)}<button type="button" onClick={() => { setPollOptions((cur) => [...cur,'']); setPollImages((cur) => [...cur,null]) }}><Plus size={15}/> Add option</button><button type="submit">Post poll</button></form>}
            <form className="cit-send cit-send-rich" onSubmit={send}>
              {personalTarget && <div className="cit-personal-compose"><b>Personal message</b><span>Only the anonymous sender of the selected message can see this.</span><button type="button" onClick={() => setPersonalTarget(null)}>Cancel</button></div>}
              <button type="button" aria-label="Stickers" title="Stickers" onClick={() => setShowStickers((v) => !v)}><Smile size={19} /></button>
              <button type="button" aria-label="Attach file" title="Attach image, video or document" onClick={() => fileRef.current?.click()}><Paperclip size={19} /></button>
              <button type="button" aria-label="Take photo" title="Camera" onClick={() => cameraRef.current?.click()}><Camera size={19} /></button>
              <button type="button" aria-label="Create poll" title="Create poll" onClick={() => setPollOpen((v) => !v)}>Poll</button>
              <input ref={fileRef} type="file" accept="image/*,video/*,.pdf,.txt" hidden onChange={(e) => { setComposeFile(e.target.files?.[0] ?? null); e.target.value = '' }} />
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { setComposeFile(e.target.files?.[0] ?? null); e.target.value = '' }} />
              {composeFile && !personalTarget && (composeFile.type.startsWith('image/') || composeFile.type.startsWith('video/')) && <label className="cit-view-once-toggle"><input type="checkbox" checked={viewOnceDraft} onChange={(event) => setViewOnceDraft(event.target.checked)} /> View once</label>}
              <textarea rows={1} value={text} onChange={(e) => { setText(e.target.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = `${Math.min(e.currentTarget.scrollHeight, 120)}px` }} maxLength={2000} placeholder={personalTarget ? 'Share something personal…' : placeholder} aria-label="Message" />
              {composeFile && <button type="button" onClick={() => setComposeFile(null)} title={`Remove ${composeFile.name}`}>×</button>}
              <button className="cit-send-button" disabled={busy || (!text.trim() && !composeFile)} aria-label={personalTarget ? 'Send personal message' : 'Send'}><Send size={17} /></button>
            </form>
          </>
        )}
    </div>
  )
}

/** The student's private thread with the admin, with WhatsApp as a backup. */
export function StudentChat({ user, onSignIn, whatsapp }: { user: User | null; onSignIn: () => void; whatsapp: string }) {
  const wa = `https://wa.me/${whatsapp}?text=${encodeURIComponent('Hello CIT admin, ')}`
  return (
    <>
      <div className="sl-page-head"><div><span className="sl-kicker">ASK THE ADMIN</span><h1>Chat with the admin</h1></div></div>
      <p className="sl-sub" style={{ marginBottom: 12 }}>Ask about classes, payments or access. Only you and the admin can see this chat. Not getting a reply? <a className="sl-link" href={wa} target="_blank" rel="noreferrer noopener">Message on WhatsApp</a>.</p>
      <ChatRoom room={user ? `dm:${user.uid}` : 'live'} user={user} onSignIn={onSignIn} title="CIT admin" sub="Private" placeholder="Type your question…" />
    </>
  )
}

type InboxRow = { room: string; user_id: string; user_name: string; last_body: string; last_at: string; from_staff: boolean }

/** Admin view: every student thread, newest first, opening one shows the conversation. */
export function AdminInbox({ user, onSignIn }: { user: User | null; onSignIn: () => void }) {
  const [rows, setRows] = useState<InboxRow[] | null>(null)
  const [open, setOpen] = useState('')
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    if (!supabase) return
    const { data, error } = await supabase.rpc('cit_inbox')
    if (error) { setErr(errMsg(error)); setRows([]); return }
    setRows(((data ?? []) as InboxRow[]).sort((a, b) => (a.last_at < b.last_at ? 1 : -1)))
  }, [])
  useEffect(() => {
    void load()
    if (!supabase) return
    const ch = supabase.channel('cit:inbox')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'cit_messages' }, (p) => { if (String((p.new as CitMsg).room).startsWith('dm:')) void load() })
      .subscribe()
    return () => { void supabase?.removeChannel(ch) }
  }, [load])
  return (
    <>
      {err && <p className="sl-alert err">{err}</p>}
      {!rows ? <p className="sl-sub">Loading…</p> : rows.length === 0 ? <p className="sl-sub">No student messages yet.</p> : (
        <div className="cit-inbox">{rows.map((r) => (
          <button key={r.room} className={open === r.room ? 'on' : ''} onClick={() => setOpen(r.room)}>
            <b>{r.user_name}{!r.from_staff && ' · needs reply'}</b><span>{r.from_staff ? 'You: ' : ''}{r.last_body}</span>
          </button>))}
        </div>
      )}
      {open && <ChatRoom key={open} room={open} user={user} onSignIn={onSignIn} isAdmin title={rows?.find((r) => r.room === open)?.user_name ?? 'Student'} sub="Private" placeholder="Reply…" />}
    </>
  )
}
