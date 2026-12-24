import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { signOut, type User } from 'firebase/auth'
import { Bell, CalendarDays, Clock3, Download, FileText, GraduationCap, LogOut, MapPin, Plus, RefreshCw, Send, ShieldCheck, Upload, Users } from 'lucide-react'
import { auth } from '../lib/firebase'
import { markSignedOut } from '../lib/session'
import { getStudentClass, type StudentClassProfile } from '../lib/profile'
import { createClassAnnouncement, createClassEvent, createScheduleItem, loadClassSpace, loadClassRoster, readClassAttachment, type ClassRosterMember, type ClassAnnouncement, type ClassAttachment, type ClassEvent, type ClassScheduleItem } from '../lib/classroom'
import './MyClass.css'
import StudentSideMenu from '../components/StudentSideMenu'

type Props = { user: User | null; onBack: () => void; onEditClass: () => void }
type SpaceData = { schedule: ClassScheduleItem[]; events: ClassEvent[]; announcements: ClassAnnouncement[] }
type EntryKind = 'announcement' | 'timetable' | 'assignment' | 'cat' | 'exam'
const emptySpace: SpaceData = { schedule: [], events: [], announcements: [] }
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function downloadClassRoster(members: ClassRosterMember[], course: string) {
  const cell = (value: string | null) => `"${(value ?? '').replaceAll('"', '""')}"`
  const rows = [['Student name', 'Registration number'], ...members.map((member) => [member.display_name, member.registration_number])]
  const csv = '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n')
  downloadRosterFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), course, 'csv')
}

function downloadRosterFile(file: Blob, course: string, extension: string) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = `${course.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'class'}-student-list.${extension}`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function downloadRosterDocument(members: ClassRosterMember[], profile: StudentClassProfile) {
  const escape = (value: string | null) => (value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  const rows = members.map((member, index) => `<tr><td>${index + 1}</td><td>${escape(member.display_name)}</td><td>${escape(member.registration_number)}</td></tr>`).join('')
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:Arial,sans-serif}table{border-collapse:collapse;width:100%}th,td{border:1px solid #888;padding:8px;text-align:left}th{background:#e8f2e9}</style></head><body><h1>Chuka Comrades · Class student list</h1><h2>${escape(profile.course)}</h2><p>${escape(profile.faculty)} · Year ${profile.year} · Semester ${profile.semester}</p><p>${members.length} students</p><table><thead><tr><th>No.</th><th>Student name</th><th>Registration number</th></tr></thead><tbody>${rows}</tbody></table></body></html>`
  downloadRosterFile(new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' }), profile.course, 'doc')
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('en-KE', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(value))
}
function formatTime(value: string) {
  const [hour, minute] = value.split(':').map(Number)
  return new Intl.DateTimeFormat('en-KE', { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, hour, minute))
}
function nextClass(schedule: ClassScheduleItem[]) {
  const now = new Date()
  return schedule.map((item) => {
    const dayOffset = (item.day_of_week - ((now.getDay() + 6) % 7 + 1) + 7) % 7
    const [hours, minutes] = item.start_time.split(':').map(Number)
    const date = new Date(now)
    date.setDate(now.getDate() + dayOffset)
    date.setHours(hours, minutes, 0, 0)
    if (date <= now) date.setDate(date.getDate() + 7)
    return { item, date }
  }).sort((a, b) => a.date.getTime() - b.date.getTime())[0] ?? null
}

export default function MyClass({ user, onEditClass }: Props) {
  const [profile, setProfile] = useState<StudentClassProfile | null>(null)
  const [data, setData] = useState<SpaceData>(emptySpace)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [entryKind, setEntryKind] = useState<EntryKind | null>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [roster, setRoster] = useState<ClassRosterMember[]>([])
  const [rosterLoading, setRosterLoading] = useState(false)
  const [rosterError, setRosterError] = useState('')

  async function handleSignOut() {
    if (!auth) return
    try {
      await signOut(auth)
      markSignedOut()
      window.location.hash = '#home'
    } catch {
      setError('Could not sign out. Please try again.')
    }
  }

  const load = useCallback(async (quiet = false) => {
    if (!user) { setProfile(null); setData(emptySpace); setLoading(false); return }
    if (quiet) setRefreshing(true); else setLoading(true)
    setError('')
    try {
      const result = await getStudentClass(user)
      if (result.error) throw new Error(result.error)
      if (!result.data) { setProfile(null); setData(emptySpace); return }
      setProfile(result.data)
      setData(await loadClassSpace(result.data))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your class space.')
    } finally { setLoading(false); setRefreshing(false) }
  }, [user])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    let cancelled = false
    setRoster([]); setRosterError('')
    if (!profile?.classRepVerified) { setRosterLoading(false); return }
    setRosterLoading(true)
    void loadClassRoster(profile).then((members) => {
      if (!cancelled) setRoster(members)
    }).catch((e: unknown) => {
      if (!cancelled) setRosterError(e instanceof Error ? e.message : 'Could not load the class list.')
    }).finally(() => { if (!cancelled) setRosterLoading(false) })
    return () => { cancelled = true }
  }, [profile])

  const next = useMemo(() => nextClass(data.schedule), [data.schedule])
  const assignments = data.events.filter((item) => item.event_type === 'assignment')
  const cats = data.events.filter((item) => item.event_type === 'cat')
  const exams = data.events.filter((item) => item.event_type === 'exam')

  async function submitEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || !profile || !entryKind) return
    const form = new FormData(event.currentTarget)
    const title = String(form.get('title') ?? '').trim()
    const details = String(form.get('details') ?? '').trim()
    const unitCode = String(form.get('unit_code') ?? '').trim() || null
    setSaving(true); setNotice(''); setError('')
    try {
      const file = form.get('attachment')
      const attachment = await readClassAttachment(file instanceof File ? file : null)
      if (entryKind === 'announcement') {
        await createClassAnnouncement(profile, user.uid, title, details, attachment)
      } else if (entryKind === 'timetable') {
        await createScheduleItem(profile, user.uid, {
          title, details: details || null, unit_code: unitCode,
          unit_name: String(form.get('unit_name') ?? '').trim() || null,
          day_of_week: Number(form.get('day_of_week')),
          start_time: String(form.get('start_time')), end_time: String(form.get('end_time')),
          venue: String(form.get('venue') ?? '').trim() || null,
        })
      } else {
        const eventAt = new Date(String(form.get('event_at')))
        await createClassEvent(profile, user.uid, {
          event_type: entryKind, title, unit_code: unitCode, event_at: eventAt.toISOString(),
          venue: String(form.get('venue') ?? '').trim() || null, details: details || null, attachment,
        })
      }
      setEntryKind(null); setNotice('Class information added.'); await load(true)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save this class item.') }
    finally { setSaving(false) }
  }

  return <div className="class-space">
    <header className="class-space-nav">
      <div className="class-space-brand"><img src={`${import.meta.env.BASE_URL}chukalogo.png`} alt="Chuka University crest" /><span>Chuka Comrades <small>Student dashboard</small></span></div>
      {user && <button type="button" className="class-space-back" onClick={() => void handleSignOut()}><LogOut size={16} /> Sign out</button>}
    </header>

    <div className="student-layout">
      <StudentSideMenu active="home" />
      <div className="student-layout-content">
    {!user ? <section className="class-space-empty"><GraduationCap size={32} /><h1>Sign in to open your class</h1><p>Your timetable, class announcements and assessments are available after signing in.</p><button onClick={() => { window.location.hash = '#home' }}>Back to Chuka Comrades</button></section>
      : loading ? <div className="student-loading-panel" role="status" aria-label="Loading class space"><span /><span /><span /></div>
      : !profile ? <section className="class-space-empty"><GraduationCap size={32} /><h1>Set up your class first</h1><p>Choose your faculty, course, year and semester to see the right timetable and class updates.</p><button onClick={onEditClass}>Set up My class</button></section>
      : <>
        <section className="class-space-hero">
          <div><span className="class-space-eyebrow">YOUR CLASS SPACE</span><h1>{profile.course}</h1><p>{profile.faculty} · Year {profile.year} · Semester {profile.semester}</p></div>
          <div className="class-space-actions"><button type="button" className="class-space-refresh" onClick={() => void load(true)} disabled={refreshing}><RefreshCw size={15} className={refreshing ? 'spin' : ''} /> Refresh</button><button type="button" className="class-space-edit" onClick={onEditClass}>Edit class details</button></div>
        </section>

        {error && <p className="class-space-error" role="alert">{error}</p>}
        {notice && <p className="class-space-notice" role="status">{notice}</p>}

        {profile.classRepVerified && <section className="class-rep-tools">
          <div><ShieldCheck size={17} /><span><strong>Class representative tools</strong><small>Post a class update for your course group.</small></span></div>
          <div className="class-rep-buttons">
            <button onClick={() => setEntryKind('timetable')}><Plus size={14} /> Timetable</button>
            <button onClick={() => setEntryKind('assignment')}><Plus size={14} /> Assignment</button>
            <button onClick={() => setEntryKind('cat')}><Plus size={14} /> CAT</button>
            <button onClick={() => setEntryKind('exam')}><Plus size={14} /> Exam</button>
            <button onClick={() => setEntryKind('announcement')}><Plus size={14} /> Announcement</button>
          </div>
        </section>}

        {entryKind && <form className="class-entry-form" onSubmit={(e) => void submitEntry(e)}>
          <div className="class-entry-title"><strong>Add {entryKind === 'timetable' ? 'a class to the timetable' : entryKind}</strong><button type="button" onClick={() => setEntryKind(null)}>Cancel</button></div>
          <label>Title<input name="title" required maxLength={120} placeholder={entryKind === 'announcement' ? 'e.g. Change of venue' : 'e.g. EENG 232 lecture'} /></label>
          {entryKind !== 'announcement' && <label>Unit code (optional)<input name="unit_code" maxLength={30} placeholder="EENG 232" /></label>}
          {entryKind === 'timetable' ? <div className="class-entry-grid">
            <label>Unit name (optional)<input name="unit_name" maxLength={120} placeholder="Electromagnetic Field Theory" /></label>
            <label>Day<select name="day_of_week" defaultValue="1">{weekdays.map((day, i) => <option value={i + 1} key={day}>{day}</option>)}</select></label>
            <label>Starts<input type="time" name="start_time" required /></label><label>Ends<input type="time" name="end_time" required /></label>
            <label>Venue<input name="venue" maxLength={100} placeholder="Lecture hall" /></label>
          </div> : entryKind !== 'announcement' && <div className="class-entry-grid"><label>Date and time<input type="datetime-local" name="event_at" required /></label><label>Venue (optional)<input name="venue" maxLength={100} /></label></div>}
          <label>{entryKind === 'announcement' ? 'Announcement' : 'Details (optional)'}<textarea name="details" rows={3} maxLength={1500} required={entryKind === 'announcement'} /></label>
          {(entryKind === 'assignment' || entryKind === 'announcement') && <label>Attach file (optional)<input type="file" name="attachment" /><small>Maximum 2 MB</small></label>}
          <button className="class-entry-submit" disabled={saving}>{saving ? 'Saving…' : <><Send size={15} /> Publish</>}</button>
        </form>}

        <section className="class-highlights" aria-label="Next class and assessments">
          <Highlight icon={<CalendarDays size={17} />} label="Next class" title={next ? next.item.title : 'No classes scheduled'} detail={next ? `${weekdays[next.item.day_of_week - 1]} · ${formatTime(next.item.start_time)}${next.item.venue ? ` · ${next.item.venue}` : ''}` : 'Your class rep can add the weekly timetable.'} />
          <Highlight icon={<Upload size={17} />} label="Next assignment" title={assignments[0]?.title ?? 'No upcoming assignment'} detail={assignments[0] ? formatDate(assignments[0].event_at) : 'Assignment deadlines will appear here.'} />
          <Highlight icon={<Clock3 size={17} />} label="Next CAT" title={cats[0]?.title ?? 'No CAT scheduled'} detail={cats[0] ? formatDate(cats[0].event_at) : 'CAT dates will appear here.'} />
          <Highlight icon={<GraduationCap size={17} />} label="Next exam" title={exams[0]?.title ?? 'No exam scheduled'} detail={exams[0] ? formatDate(exams[0].event_at) : 'Exam dates will appear here.'} />
        </section>

        <div className="class-space-columns">
          <section className="class-space-panel">
            <div className="class-space-panel-head"><div><span>YOUR WEEK</span><h2>Class timetable</h2></div><CalendarDays size={20} /></div>
            {data.schedule.length ? <div className="class-timetable-list">{weekdays.map((day, index) => {
              const items = data.schedule.filter((item) => item.day_of_week === index + 1)
              return items.length ? <div className="class-day" key={day}><h3>{day}</h3><div>{items.map((item) => <article className="class-schedule-item" key={item.id}><time>{formatTime(item.start_time)}–{formatTime(item.end_time)}</time><span><strong>{item.title}</strong>{item.unit_code && <small>{item.unit_code}{item.unit_name ? ` · ${item.unit_name}` : ''}</small>}{item.venue && <small><MapPin size={12} /> {item.venue}</small>}</span></article>)}</div></div> : null
            })}</div> : <EmptyState text="Your class timetable will appear here when the class representative adds it." />}
          </section>
          <section className="class-space-panel">
            <div className="class-space-panel-head"><div><span>FROM YOUR CLASS REP</span><h2>Announcements</h2></div><Bell size={20} /></div>
            {data.announcements.length ? <div className="class-announcements">{data.announcements.map((item) => <article key={item.id} className="class-announcement"><div><strong>{item.title}</strong>{item.is_pinned && <span>Pinned</span>}</div><p>{item.message}</p><AttachmentLink attachment={item.attachment} /><small>{formatDate(item.created_at)}</small></article>)}</div> : <EmptyState text="Class announcements from your representative will appear here." />}
          </section>
        </div>

        <section className="class-space-panel class-assessments">
          <div className="class-space-panel-head"><div><span>PLAN AHEAD</span><h2>Assignments &amp; assessments</h2></div><Clock3 size={20} /></div>
          {data.events.length ? <div className="class-event-list">{data.events.map((item) => <article className={`class-event ${item.event_type}`} key={item.id}><span>{item.event_type}</span><div><strong>{item.title}</strong>{item.unit_code && <small>{item.unit_code}</small>}{item.details && <p>{item.details}</p>}<AttachmentLink attachment={item.attachment} /></div><time>{formatDate(item.event_at)}</time></article>)}</div> : <EmptyState text="Assignment deadlines, CAT dates and exam dates will be posted here by your class representative." />}
        </section>

        {profile.classRepVerified && <section className="class-space-panel class-roster">
          <div className="class-space-panel-head"><div><span>CLASS REPRESENTATIVE</span><h2>Class student list</h2></div><Users size={20} /></div>
          <div className="class-roster-actions">
            <button type="button" className="class-roster-download" disabled={rosterLoading || !!rosterError || !roster.length} onClick={() => downloadClassRoster(roster, profile.course)}><Download size={16} /> Download CSV</button>
            <button type="button" className="class-roster-download" disabled={rosterLoading || !!rosterError || !roster.length} onClick={() => downloadRosterDocument(roster, profile)}><FileText size={16} /> Download Word document</button>
          </div>
          {rosterLoading ? <EmptyState text="Loading students…" /> : rosterError ? <p className="class-space-error" role="alert">Could not load the class list: {rosterError}</p> : roster.length ? <>
            <p className="class-roster-count">{roster.length} {roster.length === 1 ? 'student' : 'students'} in your class</p>
            <div className="class-roster-table"><table><thead><tr><th scope="col">Student name</th><th scope="col">Registration number</th></tr></thead>
              <tbody>{roster.map((member, index) => <tr key={`${member.registration_number}-${index}`}><td>{member.display_name || 'Name not added'}</td><td>{member.registration_number || 'Not added'}</td></tr>)}</tbody>
            </table></div>
          </> : <EmptyState text="No students with registration numbers were found for this class yet." />}
        </section>}

      </>}
      </div>
    </div>
  </div>
}

function Highlight({ icon, label, title, detail }: { icon: ReactNode; label: string; title: string; detail: string }) {
  return <article className="class-highlight"><span>{icon}</span><small>{label}</small><strong>{title}</strong><p>{detail}</p></article>
}
function EmptyState({ text }: { text: string }) { return <p className="class-space-empty-note">{text}</p> }
function AttachmentLink({ attachment }: { attachment?: ClassAttachment | null }) {
  return attachment ? <a className="class-file-link" href={attachment.data} download={attachment.name}><Upload size={14} /> {attachment.name}</a> : null
}
