import { useEffect, useState, type FormEvent } from 'react'
import type { User } from 'firebase/auth'
import { Briefcase, ClipboardList, FileText } from 'lucide-react'
import { supabase } from '../lib/supabase'
import './StudentAttachment.css'

type Log = { id: string; week: number; log_date: string; hours: number; work: string }
const parts = [
  ['introduction', 'Introduction and the organisation'],
  ['work', 'Work done'],
  ['skills', 'Skills learnt'],
  ['challenges', 'Challenges'],
  ['conclusion', 'Conclusion and recommendations'],
] as const
type Report = Record<typeof parts[number][0] | 'organisation' | 'logbook_url' | 'status', string>
const blank: Report = { organisation: '', introduction: '', work: '', skills: '', challenges: '', conclusion: '', logbook_url: '', status: 'Draft' }

export default function StudentAttachment({ user }: { user: User }) {
  const [logs, setLogs] = useState<Log[]>([])
  const [report, setReport] = useState<Report>(blank)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [studentIdentity, setStudentIdentity] = useState<{ fullName: string; registrationNumber: string }>({ fullName: user.displayName ?? '', registrationNumber: '' })
  const [identityLoading, setIdentityLoading] = useState(true)
  useEffect(() => {
    if (!supabase) { setIdentityLoading(false); setMessage('Student records are temporarily unavailable.'); return }
    let active = true
    void Promise.all([
      supabase.from('profiles').select('display_name,registration_number').eq('id', user.uid).maybeSingle(),
      supabase.from('student_profiles').select('full_name,registration_number').eq('user_id', user.uid).maybeSingle(),
    ]).then(([profileResult, studentResult]) => {
      if (!active) return
      const profile = profileResult.data
      const student = studentResult.data
      setStudentIdentity({
        fullName: student?.full_name || profile?.display_name || user.displayName || '',
        registrationNumber: student?.registration_number || profile?.registration_number || '',
      })
      if (profileResult.error && studentResult.error) setMessage('We could not load your student identity. Please refresh or contact support.')
    }).catch(() => {
      if (active) setMessage('We could not load your student identity. Please refresh the page.')
    }).finally(() => { if (active) setIdentityLoading(false) })
    return () => { active = false }
  }, [user])

  useEffect(() => {
    if (!supabase) return
    let active = true
    void Promise.all([
      supabase.from('student_attachment_logs').select('id,week,log_date,hours,work').eq('student_id', user.uid).order('log_date', { ascending: false }),
      supabase.from('student_attachment_reports').select('*').eq('student_id', user.uid).maybeSingle(),
    ]).then(([logResult, reportResult]) => {
      if (!active) return
      if (logResult.error || reportResult.error) { setMessage(logResult.error?.message || reportResult.error?.message || 'Could not load attachment details.'); return }
      setLogs((logResult.data ?? []) as Log[])
      if (reportResult.data) setReport(reportResult.data as Report)
    })
    return () => { active = false }
  }, [user])

  async function addLog(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true); setMessage('')
    const { data, error } = await supabase.from('student_attachment_logs').insert({
      student_id: user.uid, week: Number(values.get('week')), log_date: values.get('date'),
      hours: Number(values.get('hours')), work: String(values.get('work')).trim(),
    }).select('id,week,log_date,hours,work').single()
    if (error) setMessage(error.message)
    else { setLogs((current) => [data as Log, ...current]); form.reset(); setMessage('Logbook entry saved.') }
    setBusy(false)
  }

  async function saveReport(status: 'Draft' | 'Submitted') {
    if (!supabase) return
    if (status === 'Submitted' && (!report.organisation.trim() || parts.some(([key]) => !report[key].trim()))) {
      setMessage('Complete the organisation and all report sections before submitting.'); return
    }
    setBusy(true); setMessage('')
    const { error } = await supabase.from('student_attachment_reports').upsert({
      student_id: user.uid, ...report, status, updated_at: new Date().toISOString(),
    }, { onConflict: 'student_id' })
    if (error) setMessage(error.message)
    else { setReport((current) => ({ ...current, status })); setMessage(status === 'Draft' ? 'Attachment draft saved.' : 'Report submitted.') }
    setBusy(false)
  }

  return <div className="attachment-space">
    <section className="attachment-identity" aria-label="Your student details">
      <div><span className="attachment-identity-label">ATTACHMENT PROFILE</span><h2>Your student details</h2><p>These details are loaded from your Chuka Comrades account.</p></div>
      {identityLoading ? <p role="status">Loading your student details…</p> : <dl>
        <div><dt>Full name</dt><dd>{studentIdentity.fullName || 'Name not available'}</dd></div>
        <div><dt>Registration number</dt><dd>{studentIdentity.registrationNumber || 'Not found in your student profile'}</dd></div>
      </dl>}
      {!identityLoading && (!studentIdentity.fullName || !studentIdentity.registrationNumber) && <p className="attachment-identity-note">Your attachment workspace is ready, but one or more student details are missing from your account profile. Update your student profile so the correct details can appear here automatically.</p>}
    </section>
    <nav className="attachment-nav" aria-label="Student dashboard sections">
      {([['attachment-openings', 'Attachment openings'], ['attachment-logbook', 'Weekly logbook'], ['attachment-report', 'Attachment report']] as const).map(([id, label]) =>
        <button type="button" key={id} onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })}>{label}</button>)}
    </nav>
    {message && <p className="attachment-message" role="status">{message}</p>}
    <section className="attachment-panel" id="attachment-openings">
      <h2><Briefcase size={20} /> Attachment openings</h2>
      <p>Explore campus opportunities and attachment listings.</p>
      <a href="#/gigs">Browse opportunities</a>
    </section>
    <section className="attachment-panel" id="attachment-logbook">
      <h2><ClipboardList size={20} /> Weekly logbook</h2>
      <form className="attachment-form" onSubmit={(event) => void addLog(event)}>
        <div className="attachment-row">
          <label>Week number<input name="week" type="number" min="1" max="52" required /></label>
          <label>Date<input name="date" type="date" required /></label>
          <label>Hours worked<input name="hours" type="number" min="0" max="80" step="0.5" required /></label>
        </div>
        <label>Work done<textarea name="work" rows={3} required /></label>
        <button disabled={busy}>Save entry</button>
      </form>
      {logs.map((log) => <article className="attachment-entry" key={log.id}><strong>Week {log.week} · {log.log_date}</strong><small>{log.hours} hours</small><p>{log.work}</p></article>)}
    </section>
    <section className="attachment-panel" id="attachment-report">
      <h2><FileText size={20} /> Attachment report</h2>
      <p>Report status · {report.status}</p>
      <div className="attachment-form">
        <label>Organisation<input value={report.organisation} onChange={(e) => setReport({ ...report, organisation: e.target.value })} /></label>
        <label>Google Docs logbook link<input type="url" placeholder="https://docs.google.com/..." value={report.logbook_url} onChange={(e) => setReport({ ...report, logbook_url: e.target.value })} /></label>
        {parts.map(([key, label]) => <label key={key}>{label}<textarea rows={4} value={report[key]} onChange={(e) => setReport({ ...report, [key]: e.target.value })} /></label>)}
        <div className="attachment-row"><button type="button" disabled={busy} onClick={() => void saveReport('Draft')}>Save draft</button><button type="button" disabled={busy} onClick={() => void saveReport('Submitted')}>Submit report</button></div>
      </div>
    </section>
  </div>
}
