import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { User } from 'firebase/auth'
import StudentSideMenu from '../components/StudentSideMenu'
import { studentUnits } from '../lib/studentUnits'
import { getStudentClass, getStudentIdentity, type StudentClassProfile, type StudentIdentityProfile } from '../lib/profile'
import {
  ArrowLeft, BookOpen, Camera, CheckCircle2, ChevronRight, Download, ExternalLink, Eye, FileText, Flag, FolderOpen, Inbox,
  GraduationCap, LoaderCircle, Plus, Search, Share2, ShieldCheck, Trash2, Upload, X,
} from 'lucide-react'
import {
  labsApi, labsReady, TYPE_LABELS, EXAM_TYPES, STUDY_IMAGE_MAX_PX, STUDY_IMAGE_QUALITY, yearLabel, semesterLabel, currentAcademicYear,
  shareUrl, resourceIdFromHash, PAYWALL_EVENT, MAX_UNITS_PER_DAY, UNIT_NO_NAME, codeKey,
  type AccessInfo, type AccessUser, type AdminUnit, type Countdown, type PaymentInfo,
  type AdminQueue, type ExamType, type LabsConfig, type Programme, type ReportItem, type Resource, type ResourceType, type Suggestion, type Unit, type UnitCodes,
} from '../lib/labs'
import { fileToB64, shrinkImage } from '../lib/files'
import { AdminCalendarTab } from './StudyLabsCalendar'
import LiveCamera from './StudyLabsCamera'
import StudyLabsYoutube from './StudyLabsYoutube'
import './StudyLabs.css'

type Props = { user: User | null; onSignIn: () => void; onBack: () => void }
type View =
  | { name: 'home' }
  | { name: 'programme'; programme: Programme }
  | { name: 'unit'; unit: Unit; programme?: Programme }
  | { name: 'mine' }
  | { name: 'admin' }
  | { name: 'resource'; id: string }
type Note = { type: 'ok' | 'err'; text: string } | null

const TYPES = Object.keys(TYPE_LABELS) as ResourceType[]
const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.')

function Msg({ msg }: { msg: Note }) {
  if (!msg) return null
  return <p className={`sl-alert ${msg.type === 'ok' ? 'ok' : 'err'}`}>{msg.type === 'ok' && <CheckCircle2 size={16} />}{msg.text}</p>
}
function Loading({ text = 'Loading…' }: { text?: string }) {
  return <div className="sl-empty"><LoaderCircle className="sl-spin" size={22} /><span>{text}</span></div>
}
function Empty({ icon, title, text }: { icon?: ReactNode; title: string; text?: string }) {
  return <div className="sl-empty">{icon ?? <FolderOpen size={26} />}<h3>{title}</h3>{text && <p>{text}</p>}</div>
}
function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="sl-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`sl-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="sl-modal-head"><h2>{title}</h2><button className="sl-icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        {children}
      </div>
    </div>
  )
}

/** Direct link to one learning resource: copy, WhatsApp or the phone's share sheet. */
function ShareModal({ resource, onClose }: { resource: Resource; onClose: () => void }) {
  const url = shareUrl(resource.id)
  const [copied, setCopied] = useState(false)
  const text = `${resource.title} · ${resource.unitCode} ${TYPE_LABELS[resource.type]} on Chuka Study Labs`
  const canNative = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  async function copy() {
    try { await navigator.clipboard.writeText(url) } catch { window.prompt('Copy this link', url) }
    setCopied(true); setTimeout(() => setCopied(false), 2000)
  }
  return (
    <Modal title="Share this" onClose={onClose}>
      <div className="sl-form">
        <p className="sl-sub"><strong>{resource.title}</strong><br />{resource.unitCode} · {resource.unitName}</p>
        <div className="sl-share-box">
          <input readOnly value={url} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
          <button className="sl-primary small" onClick={copy}>{copied ? 'Copied!' : 'Copy link'}</button>
        </div>
        <div className="sl-decide">
          <a className="sl-mini big" href={`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`} target="_blank" rel="noreferrer noopener">Share on WhatsApp</a>
          {canNative && <button className="sl-mini ghost big" onClick={() => { void navigator.share({ title: resource.title, text, url }).catch(() => {}) }}>More options…</button>}
        </div>
        <small className="sl-sub">Anyone with this link can open it. It always points to the latest approved version, and stops working if the item is removed.</small>
      </div>
    </Modal>
  )
}

/** Opens a private (pending / own) file. The window is opened first so popup blockers allow it. */
async function openPreview(fileId: string) {
  const w = window.open('', '_blank')
  try {
    const r = await labsApi.preview(fileId)
    if (w) { w.location.href = r.url } else { const a = document.createElement('a'); a.href = r.url; a.download = r.name; a.click() }
    setTimeout(() => URL.revokeObjectURL(r.url), 120000)
  } catch (e) { w?.close(); throw e }
}

function StatusBadge({ s }: { s: Resource['status'] }) {
  return <span className={`sl-badge ${s}`}>{s === 'pending' ? 'Pending review' : s === 'approved' ? 'Approved' : 'Rejected'}</span>
}

/* ------------------------------------------------------------------ */
/* Resource card                                                       */
/* ------------------------------------------------------------------ */
function ResourceCard({ r, showUnit, canReport, onReport, onDelete, onError, admin, children }: {
  r: Resource; showUnit?: boolean; canReport?: boolean; onReport?: (r: Resource) => void; onDelete?: (r: Resource) => void
  onError: (m: string) => void; admin?: boolean; children?: ReactNode
}) {
  const [busyFile, setBusyFile] = useState('')
  const [sharing, setSharing] = useState(false)
  const preview = async (id: string) => {
    setBusyFile(id)
    try { await openPreview(id) } catch (e) { onError(errMsg(e)) } finally { setBusyFile('') }
  }
  return (
    <article className="sl-resource">
      <div className="sl-resource-top">
        <span className={`sl-type t-${r.type}`}>{TYPE_LABELS[r.type]}</span>
        {r.examType && <span className="sl-chip">{r.examType}</span>}
        {r.academicYear && <span className="sl-chip">{r.academicYear}</span>}
        {r.status !== 'approved' && <StatusBadge s={r.status} />}
      </div>
      <h3>{r.title}</h3>
      {showUnit && <small className="sl-unitline">{r.unitCode} · {r.unitName} · {r.programmeName}</small>}
      {r.description && <p>{r.description}</p>}
      {r.status === 'rejected' && r.rejectReason && <p className="sl-reject">Reason: {r.rejectReason}</p>}
      {r.link && <a className="sl-link" href={r.link} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} /> Open link</a>}
      {r.files.length > 0 && (
        <ul className="sl-files">
          {r.files.map((f) => (
            <li key={f.id}>
              {f.isImage && f.thumb ? <img src={f.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="sl-file-ico"><FileText size={18} /></span>}
              <span className="sl-file-name"><strong>{f.name}</strong><small>{f.sizeKB >= 1024 ? `${(f.sizeKB / 1024).toFixed(1)} MB` : `${f.sizeKB} KB`}</small></span>
              {f.view || f.download ? (
                <span className="sl-file-actions">
                  {f.view && <a href={f.view} target="_blank" rel="noreferrer noopener" title="View"><Eye size={15} /></a>}
                  {f.download && <a href={f.download} target="_blank" rel="noreferrer noopener" title="Download"><Download size={15} /></a>}
                </span>
              ) : (
                <button className="sl-mini" disabled={busyFile === f.id} onClick={() => preview(f.id)}>{busyFile === f.id ? '…' : 'Preview'}</button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="sl-resource-foot">
        <small>{r.uploaderName ? `By ${r.uploaderName}` : 'Anonymous'}{r.createdAt ? ` · ${new Date(r.createdAt).toLocaleDateString('en-KE')}` : ''}{admin && r.uploaderEmail ? ` · ${r.uploaderEmail}` : ''}</small>
        <span className="sl-foot-actions">
          {r.status === 'approved' && <button className="sl-mini" onClick={() => setSharing(true)}><Share2 size={13} /> Share</button>}
          {canReport && onReport && <button className="sl-mini ghost" onClick={() => onReport(r)}><Flag size={13} /> Report</button>}
          {onDelete && <button className="sl-mini danger" onClick={() => onDelete(r)}><Trash2 size={13} /> Delete</button>}
        </span>
      </div>
      {children}
      {sharing && <ShareModal resource={r} onClose={() => setSharing(false)} />}
    </article>
  )
}

/* ------------------------------------------------------------------ */
/* Modals: upload, suggest unit, report                                */
/* ------------------------------------------------------------------ */
function UploadModal({ unit, config, onClose, onDone }: { unit: Unit; config: LabsConfig | null; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState<ResourceType>('note')
  const [section, setSection] = useState('PDF notes')
  const [title, setTitle] = useState('')
  const [examType, setExamType] = useState<ExamType>('CAT')
  const [academicYear, setAcademicYear] = useState(currentAcademicYear())
  const [description, setDescription] = useState('')
  const [link, setLink] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Note>(null)
  const [done, setDone] = useState(false)
  const [camera, setCamera] = useState(false)
  const needsExam = type === 'cat' || type === 'paper'
  const maxFiles = config?.maxFiles ?? 5
  const maxFileMB = config?.maxFileMB ?? 10
  const maxTotalMB = config?.maxTotalMB ?? 25
  const allowed = useMemo(() => (config?.extensions ?? []).map((x) => x.replace('.', '').toLowerCase()), [config])

  function pick(list: FileList | null) {
    if (!list) return
    const next = [...files, ...Array.from(list)]
    if (next.length > maxFiles) return setMsg({ type: 'err', text: `You can attach up to ${maxFiles} files.` })
    for (const f of Array.from(list)) {
      const ext = f.name.split('.').pop()?.toLowerCase() ?? ''
      if (allowed.length && !allowed.includes(ext)) return setMsg({ type: 'err', text: `.${ext || '?'} files are not allowed. Allowed: ${allowed.join(', ')}.` })
      if (f.size > maxFileMB * 1024 * 1024 && !f.type.startsWith('image/')) return setMsg({ type: 'err', text: `${f.name} is over ${maxFileMB} MB.` })
    }
    setMsg(null); setFiles(next)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (title.trim().length < 3) return setMsg({ type: 'err', text: 'Give your upload a clear title.' })
    if (type === 'video' && !/^https:\/\/(www\.)?(youtube\.com\/(watch\?v=|shorts\/|embed\/)|youtu\.be\/)[A-Za-z0-9_-]{6,}/i.test(link.trim())) return setMsg({ type: 'err', text: 'Paste a valid YouTube video link.' })
    if (type !== 'video' && !files.length) return setMsg({ type: 'err', text: 'Attach at least one file.' })
    setBusy(true); setMsg(null)
    try {
      const out: { name: string; data: string }[] = []
      let total = 0
      for (const f of type === 'video' ? [] : files) {
        if (f.type.startsWith('image/')) {
          const url = await shrinkImage(f, STUDY_IMAGE_MAX_PX, STUDY_IMAGE_QUALITY)
          const data = url.split(',')[1] ?? ''
          total += data.length * 0.75
          out.push({ name: f.name.replace(/\.[^.]+$/, '') + '.jpg', data })
        } else {
          const data = await fileToB64(f)
          total += data.length * 0.75
          out.push({ name: f.name, data })
        }
      }
      if (total > maxTotalMB * 1024 * 1024) throw new Error(`Files are over ${maxTotalMB} MB in total. Remove some and try again.`)
      await labsApi.submit({
        unitId: unit.id, type, title: title.trim(), description: `${section} · ${description.trim() || 'Resource'}`,
        ...(needsExam ? { examType, academicYear: academicYear.trim() } : {}), ...(type === 'video' ? { link: link.trim() } : {}), files: out,
      })
      setDone(true); onDone()
    } catch (err) { setMsg({ type: 'err', text: errMsg(err) }) } finally { setBusy(false) }
  }

  if (done) {
    return (
      <Modal title="Thank you!" onClose={onClose}>
        <div className="sl-done"><CheckCircle2 size={34} /><p>Your upload was sent for review. It will appear for everyone once an admin approves it. You can track it under <strong>My uploads</strong>.</p><button className="sl-primary" onClick={onClose}>Done</button></div>
      </Modal>
    )
  }
  if (camera) {
    return (
      <Modal title="Take photos" onClose={() => setCamera(false)} wide>
        <LiveCamera count={files.length} max={maxFiles} onCapture={(f) => setFiles((cur) => [...cur, f].slice(0, maxFiles))} onClose={() => setCamera(false)} />
      </Modal>
    )
  }
  return (
    <Modal title={`Upload to ${unit.code}`} onClose={onClose}>
      <form className="sl-form" onSubmit={submit}>
        <p className="sl-sub">{unit.name} · {yearLabel(unit.year)}, {semesterLabel(unit.semester)}</p>
        <label>Resource section
          <select value={section} onChange={(e) => {
            const next = e.target.value
            const nextType: ResourceType = next === 'CATs' ? 'cat' : next === 'Exams' ? 'paper'
              : ['Topical videos', 'Video samples', 'Application videos'].includes(next) ? 'video' : 'note'
            setSection(next); setType(nextType)
            if (nextType === 'video') setFiles([])
          }}>
            {unitSections.map(group => <optgroup key={group.title} label={group.title}>{group.children.map(child => <option key={child} value={child}>{child}</option>)}</optgroup>)}
          </select>
        </label>
        <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Lecture 3 notes, Main exam 2024" maxLength={120} /></label>
        {type === 'video' && <label>YouTube video link<input type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://youtu.be/..." required /></label>}
        {needsExam && (
          <div className="sl-two">
            <label>Exam type<select value={examType} onChange={(e) => setExamType(e.target.value as ExamType)}>{EXAM_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
            <label>Academic year<input value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} placeholder="2025/2026" /></label>
          </div>
        )}
        <label>Description (optional)<textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} /></label>
        {type !== 'video' && <div className="sl-capture-row">
            <button type="button" className="sl-ghost" onClick={() => setCamera(true)} disabled={files.length >= maxFiles}><Camera size={15} /> Take photos</button>
            <label className="sl-drop"><Upload size={18} /> Choose from gallery or files
              <input type="file" multiple onChange={(e) => { pick(e.target.files); e.target.value = '' }} />
              <small>Up to {maxFiles} files, {maxFileMB} MB each. Photos are shrunk automatically. Use either one, or both.</small>
            </label>
        </div>}
        {files.length > 0 && (
          <ul className="sl-picked">{files.map((f, i) => (
            <li key={`${f.name}${i}`}><FileText size={14} /><span>{f.name}</span><button type="button" className="sl-icon-btn" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label="Remove"><X size={14} /></button></li>
          ))}</ul>
        )}
        <Msg msg={msg} />
        <button className="sl-primary" disabled={busy}>{busy ? 'Uploading…' : 'Submit for review'}</button>
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* v1.4: my course, add units, add buttons                             */
/* ------------------------------------------------------------------ */
type CourseInfo = { programmeId: string; programmeName: string; year: number; semester: number }

/** Pick or change your course, year and semester. Saved to your account. */
function CourseSetupModal({ programmes, current, onClose, onSaved }: { programmes: Programme[]; current: CourseInfo | null; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState('')
  const [progId, setProgId] = useState(current?.programmeId ?? '')
  const [year, setYear] = useState(current?.year ?? 1)
  const [semester, setSemester] = useState(current?.semester ?? 1)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Note>(null)
  const active = useMemo(() => programmes.filter((p) => p.active), [programmes])
  const chosen = active.find((p) => p.id === progId) ?? null
  const matches = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const list = words.length ? active.filter((p) => words.every((w) => `${p.name} ${p.level} ${p.department}`.toLowerCase().includes(w))) : active
    return list.slice(0, 40)
  }, [active, q])
  const years = Array.from({ length: chosen?.years || 4 }, (_, i) => i + 1)

  async function save() {
    if (!chosen) return setMsg({ type: 'err', text: 'Choose your course first.' })
    setBusy(true); setMsg(null)
    try {
      await labsApi.setMyCourse({ programmeId: chosen.id, year: Math.min(year, chosen.years || 4), semester })
      onSaved(); onClose()
    } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) } finally { setBusy(false) }
  }
  return (
    <Modal title={current ? 'Change my course' : 'Set my course'} onClose={onClose}>
      <div className="sl-form">
        <p className="sl-sub">Pick your course, year and semester once. Study Labs then shows only the units you need. You can change it any time, for example when a new semester starts.</p>
        <label>Your course
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: e.g. computer science, nursing, education…" autoComplete="off" />
        </label>
        {chosen && <p className="sl-chosen"><CheckCircle2 size={14} /> {chosen.name}</p>}
        <ul className="sl-pick-list">
          {matches.map((p) => (
            <li key={p.id}><button type="button" className={p.id === progId ? 'on' : ''} onClick={() => { setProgId(p.id); setYear((y) => Math.min(y, p.years || 4)) }}>
              <strong>{p.name}</strong><small>{[p.level, p.department].filter(Boolean).join(' · ')}</small>
            </button></li>
          ))}
          {matches.length === 0 && <li className="sl-sub">No course matches. Try fewer letters.</li>}
        </ul>
        <div className="sl-two">
          <label>Year<select value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{yearLabel(y)}</option>)}</select></label>
          <label>Semester<select value={semester} onChange={(e) => setSemester(Number(e.target.value))}>{[1, 2, 3].map((s) => <option key={s} value={s}>{semesterLabel(s)}</option>)}</select></label>
        </div>
        <Msg msg={msg} />
        <button className="sl-primary" disabled={busy || !chosen} onClick={() => void save()}>{busy ? 'Saving…' : 'Save my course'}</button>
      </div>
    </Modal>
  )
}

/**
 * Add units to the shared catalogue for one programme, year and semester.
 * Search the timetable code list (or type any code), tick the units, add an optional name.
 */
function AddUnitsModal({ programme, startYear, startSemester, onClose, onDone }: { programme: Programme; startYear?: number; startSemester?: number; onClose: () => void; onDone: () => void }) {
  const [year, setYear] = useState(startYear ?? 1)
  const [semester, setSemester] = useState(startSemester ?? 1)
  const [pool, setPool] = useState<UnitCodes | null>(null)
  const [have, setHave] = useState<Set<string>>(new Set())
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<{ code: string; name: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Note>(null)

  useEffect(() => {
    let live = true
    labsApi.unitCodes().then((p) => { if (live) setPool(p) }).catch(() => { if (live) setPool({ codes: [], names: {} }) })
    labsApi.units(programme.id).then((u) => { if (live) setHave(new Set(u.map((x) => codeKey(x.code)))) }).catch(() => {})
    return () => { live = false }
  }, [programme.id])

  const term = q.trim().toUpperCase().replace(/\s+/g, '')
  const pickedKeys = useMemo(() => new Set(picked.map((p) => codeKey(p.code))), [picked])
  const suggestions = useMemo(() => {
    if (!pool || !term) return []
    const nameMatch = q.trim().toLowerCase()
    const out = pool.codes.filter((c) => {
      const k = codeKey(c)
      return !pickedKeys.has(k) && (k.includes(term) || (pool.names[k] ?? '').toLowerCase().includes(nameMatch))
    })
    out.sort((a, b) => Number(codeKey(b).startsWith(term)) - Number(codeKey(a).startsWith(term)) || a.localeCompare(b))
    return out.slice(0, 8)
  }, [pool, term, q, pickedKeys])
  const typedLooksLikeCode = /^[A-Za-z]{3,6}\s?\d{3,6}$/.test(q.trim())
  const typedIsNew = typedLooksLikeCode && !suggestions.some((c) => codeKey(c) === term) && !pickedKeys.has(term)

  function pickCode(code: string) {
    const clean = code.toUpperCase().replace(/\s+/g, ' ').trim()
    const spaced = /\s/.test(clean) ? clean : clean.replace(/^([A-Z]+)(\d+)$/, '$1 $2')
    if (pickedKeys.has(codeKey(spaced))) return
    if (picked.length >= MAX_UNITS_PER_DAY) return setMsg({ type: 'err', text: `You can add up to ${MAX_UNITS_PER_DAY} new units a day.` })
    setPicked((cur) => [...cur, { code: spaced, name: pool?.names[codeKey(spaced)] ?? '' }])
    setQ(''); setMsg(null)
  }

  async function save() {
    setBusy(true); setMsg(null)
    try {
      const r = await labsApi.addUnits({ programmeId: programme.id, year, semester, items: picked.map((p) => ({ code: p.code, name: p.name.trim() || undefined })) })
      setMsg({ type: 'ok', text: `Added ${r.added}${r.skipped ? `, ${r.skipped} already there` : ''}. You can add ${r.remainingToday} more new unit${r.remainingToday === 1 ? '' : 's'} today.` })
      setHave((cur) => new Set([...cur, ...picked.map((p) => codeKey(p.code))]))
      setPicked([]); onDone()
    } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) } finally { setBusy(false) }
  }
  const years = Array.from({ length: programme.years || 4 }, (_, i) => i + 1)
  return (
    <Modal title="Add units" onClose={onClose}>
      <div className="sl-form">
        <p className="sl-sub">{programme.name}</p>
        <div className="sl-two">
          <label>Year<select value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{yearLabel(y)}</option>)}</select></label>
          <label>Semester<select value={semester} onChange={(e) => setSemester(Number(e.target.value))}>{[1, 2, 3].map((s) => <option key={s} value={s}>{semesterLabel(s)}</option>)}</select></label>
        </div>
        <label>Search a unit code or name
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. COSC 101" autoComplete="off"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (suggestions[0]) pickCode(suggestions[0]); else if (typedLooksLikeCode) pickCode(q) } }} />
        </label>
        {pool === null && term && <p className="sl-sub">Loading unit codes…</p>}
        {(suggestions.length > 0 || typedIsNew) && (
          <ul className="sl-pick-list">
            {suggestions.map((c) => (
              <li key={c}><button type="button" onClick={() => pickCode(c)}>
                <strong>{c}</strong><small>{pool?.names[codeKey(c)] ?? 'Name not added yet'}{have.has(codeKey(c)) ? ' · already in this course' : ''}</small>
              </button></li>
            ))}
            {typedIsNew && <li><button type="button" onClick={() => pickCode(q)}><strong>Add “{q.trim().toUpperCase()}”</strong><small>Not in the code list. You can still add it.</small></button></li>}
          </ul>
        )}
        {picked.length > 0 && (
          <ul className="sl-picked">
            {picked.map((p) => (
              <li key={p.code} className="sl-pick-row">
                <b>{p.code}</b>
                <input value={p.name} onChange={(e) => setPicked((cur) => cur.map((x) => (x.code === p.code ? { ...x, name: e.target.value } : x)))} placeholder="Unit name (optional)" maxLength={100} />
                <button type="button" className="sl-icon-btn" onClick={() => setPicked((cur) => cur.filter((x) => x.code !== p.code))} aria-label={`Remove ${p.code}`}><X size={14} /></button>
              </li>
            ))}
          </ul>
        )}
        <p className="sl-sub">You can add up to {MAX_UNITS_PER_DAY} new units a day. Units already in this course do not count.</p>
        <Msg msg={msg} />
        <button className="sl-primary" disabled={busy || picked.length === 0} onClick={() => void save()}>{busy ? 'Adding…' : `Add ${picked.length || ''} unit${picked.length === 1 ? '' : 's'} to ${yearLabel(year)}, ${semesterLabel(semester)}`}</button>
      </div>
    </Modal>
  )
}

/** Student identity/class comes from the existing Supabase profile; unit records come from the Sheet. */
function StudentClassLibrary({ user, profile, loading, error, onUnit, onSignIn }: {
  user: User | null; profile: StudentClassProfile | null; loading: boolean; error: string; onUnit: (u: Unit) => void; onSignIn: () => void
}) {
  const [identity, setIdentity] = useState<StudentIdentityProfile | null>(null)
  const [selection, setSelection] = useState<{ year: number; semester: number } | null>(null)
  const [units, setUnits] = useState<Unit[]>([])
  const [unitsLoading, setUnitsLoading] = useState(false)
  const [unitsError, setUnitsError] = useState('')
  const selectedYear = selection?.year ?? profile?.year ?? 1
  const selectedSemester = selection?.semester ?? profile?.semester ?? 1
  useEffect(() => {
    let active = true
    setIdentity(null)
    if (user) void getStudentIdentity(user).then(value => { if (active) setIdentity(value) })
    return () => { active = false }
  }, [user])
  useEffect(() => {
    if (!profile) { setSelection(null); setUnits([]); return }
    setSelection({ year: profile.year, semester: profile.semester })
  }, [profile?.course, profile?.faculty, profile?.year, profile?.semester])
  useEffect(() => {
    if (!profile) return
    if (!labsReady) { setUnitsLoading(false); return }
    let active = true
    setUnits([]); setUnitsError(''); setUnitsLoading(true)
    labsApi.classUnits({ course: profile.course, year: selectedYear, semester: selectedSemester })
      .then(list => { if (active) setUnits(list) })
      .catch(e => { if (active) setUnitsError(errMsg(e)) })
      .finally(() => { if (active) setUnitsLoading(false) })
    return () => { active = false }
  }, [profile?.course, selectedYear, selectedSemester])
  const referenceUnits = profile?.course === 'Bachelor of Science in Electrical and Electronics Engineering'
    ? studentUnits.filter(unit => unit.year === selectedYear && unit.semester === selectedSemester) : []
  return <section className="sl-student-space">
    {user ? <div className="sl-student-profile">
      <span className="sl-student-avatar">{user.photoURL ? <img src={user.photoURL} alt="" /> : <GraduationCap size={22} />}</span>
      <span className="sl-student-identity"><small>YOUR STUDENT SPACE</small><strong>{identity?.fullName || user.displayName || 'Chuka Comrade'}</strong><span>{identity?.registrationNumber ? `Registration number · ${identity.registrationNumber}` : user.email}</span></span>
    </div> : <div className="sl-student-profile guest">
      <span className="sl-student-avatar"><GraduationCap size={22} /></span>
      <span className="sl-student-identity"><small>YOUR STUDENT SPACE</small><strong>Sign in to see your class</strong><span>Units are grouped by your saved faculty, course, year and semester.</span></span>
      <button className="sl-primary inline" onClick={onSignIn}>Sign in</button>
    </div>}
    {user && loading ? <Loading text="Loading your class…" /> : user && error ? <Msg msg={{ type: 'err', text: error }} /> : user && !profile ? <div className="sl-class-summary">
      <strong>Your class profile is not set up yet</strong><p>Set your faculty, course, year and semester in <b>My class</b> to see the right units here.</p>
      <a className="sl-primary inline" href="#services">Set up My class <ChevronRight size={15} /></a>
    </div> : profile ? <>
      <div className="sl-class-summary">
        <small>MY CLASS</small><strong>{profile.course}</strong>
        <div className="sl-course-tags"><span>{profile.faculty}</span><span>Year {selectedYear}</span><span>Semester {selectedSemester}</span></div>
      </div>
      <div className="sl-class-selectors">
        <label>Year of study<select value={selectedYear} onChange={e => setSelection({ year: Number(e.target.value), semester: selectedSemester })}>{Array.from({ length: 6 }, (_, i) => i + 1).map(y => <option key={y} value={y}>Year {y}</option>)}</select></label>
        <div className="sl-semester-tabs" aria-label="Choose semester">{[1, 2, 3].map(s => <button key={s} type="button" className={selectedSemester === s ? 'on' : ''} onClick={() => setSelection({ year: selectedYear, semester: s })}>Semester {s}</button>)}</div>
      </div>
      <div className="sl-section-head"><h2>Units this semester</h2><span className="sl-sub">{unitsLoading ? 'Loading…' : `${units.length} units`}</span></div>
      {unitsLoading ? <Loading text="Loading semester units…" /> : units.length ? <div className="sl-mysem-grid">{units.map(u => <UnitRow key={u.id} u={u} onOpen={onUnit} />)}</div>
        : referenceUnits.length ? <div className="sl-unit-list">{referenceUnits.map(unit => <button type="button" className="sl-reference-unit" key={unit.code} onClick={() => onUnit({
          ...unit, id: `reference:${unit.code}`, programmeId: '', programmeName: profile?.course,
          counts: { note: 0, cat: 0, paper: 0, video: 0 },
        })}><b>{unit.code}</b><span>{unit.name}</span><ChevronRight size={16} /></button>)}</div>
        : <Empty title="No units listed for this semester yet" text="Unit codes and names can be added to the shared catalogue." />}
      {unitsError && !referenceUnits.length && <Msg msg={{ type: 'err', text: unitsError }} />}
    </> : null}
  </section>
}

function ReportModal({ resource, onClose }: { resource: Resource; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<Note>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (reason.trim().length < 5) return setMsg({ type: 'err', text: 'Tell us briefly what is wrong.' })
    setBusy(true); setMsg(null)
    try { await labsApi.report(resource.id, reason.trim()); setMsg({ type: 'ok', text: 'Report sent. Thank you for keeping Study Labs clean.' }) }
    catch (err) { setMsg({ type: 'err', text: errMsg(err) }) } finally { setBusy(false) }
  }
  return (
    <Modal title="Report this upload" onClose={onClose}>
      <form className="sl-form" onSubmit={submit}>
        <p className="sl-sub">{resource.title}</p>
        <label>What is wrong?<textarea rows={4} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Wrong unit, unreadable, inappropriate, copied…" maxLength={400} /></label>
        <Msg msg={msg} />
        <button className="sl-primary" disabled={busy}>{busy ? 'Sending…' : 'Send report'}</button>
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* Pages                                                               */
/* ------------------------------------------------------------------ */
function UnitRow({ u, onOpen }: { u: Unit; onOpen: (u: Unit) => void }) {
  const total = TYPES.reduce((n, t) => n + (u.counts?.[t] ?? 0), 0)
  return (
    <button className="sl-unit" onClick={() => onOpen(u)}>
      <span className="sl-unit-code">{u.code}</span>
      <span className="sl-unit-name"><strong>{u.name}</strong>{u.programmeName && <small>{u.programmeName}</small>}</span>
      <span className="sl-unit-counts">{total > 0 ? TYPES.filter((t) => u.counts?.[t]).map((t) => `${u.counts[t]} ${TYPE_LABELS[t].toLowerCase()}`).join(' · ') : 'No uploads yet'}</span>
      <ChevronRight size={16} />
    </button>
  )
}

function Home({ programmes, loading, onProgramme, onUnit, onResourceError, user, onReport, isAdmin, onSignIn }: {
  programmes: Programme[]; loading: boolean; onProgramme: (p: Programme) => void; onUnit: (u: Unit) => void
  onResourceError: (m: string) => void; user: User | null; onReport: (r: Resource) => void; isAdmin: boolean; onSignIn: () => void
}) {
  const [q, setQ] = useState('')
  const [level, setLevel] = useState('All')
  const [results, setResults] = useState<{ units: Unit[]; resources: Resource[] } | null>(null)
  const [searching, setSearching] = useState(false)
  const [err, setErr] = useState<Note>(null)
  const [classLoading, setClassLoading] = useState(false)
  const [classProfile, setClassProfile] = useState<StudentClassProfile | null>(null)
  const [classError, setClassError] = useState('')
  const [showAll, setShowAll] = useState(false)
  const levels = useMemo(() => ['All', ...Array.from(new Set(programmes.map((p) => p.level).filter(Boolean)))], [programmes])
  const filtered = programmes.filter((p) => p.active && (level === 'All' || p.level === level))
  const term = q.trim().toLowerCase()

  const loadMy = useCallback(async () => {
    if (!user) { setClassProfile(null); setClassError(''); return }
    setClassLoading(true); setClassError('')
    try {
      const result = await getStudentClass(user)
      if (result.error) throw new Error(result.error)
      setClassProfile(result.data)
    } catch (e) { setClassError(errMsg(e)) } finally { setClassLoading(false) }
  }, [user])
  useEffect(() => { void loadMy() }, [loadMy])

  const compact = Boolean(user && classProfile)

  // Courses are matched instantly in the browser: every word typed must appear somewhere in the name, level or department.
  const matchedProgrammes = useMemo(() => {
    if (!term) return []
    const words = term.split(/\s+/).filter(Boolean)
    return programmes.filter((p) => p.active && words.every((w) => `${p.name} ${p.level} ${p.department}`.toLowerCase().includes(w))).slice(0, 12)
  }, [programmes, term])

  // Units and uploads are searched on the server shortly after typing stops. Any single letter works.
  useEffect(() => {
    if (!term) { setResults(null); setSearching(false); setErr(null); return }
    let live = true
    setSearching(true)
    const t = setTimeout(() => {
      labsApi.search(term)
        .then((r) => { if (live) { setResults(r); setErr(null) } })
        .catch((ex) => { if (live) setErr({ type: 'err', text: errMsg(ex) }) })
        .finally(() => { if (live) setSearching(false) })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [term])

  async function removeResource(r: Resource) {
    if (!window.confirm(`Delete “${r.title}” for everyone? This cannot be undone.`)) return
    try {
      await labsApi.admin.deleteResource(r.id)
      setResults((cur) => (cur ? { ...cur, resources: cur.resources.filter((x) => x.id !== r.id) } : cur))
    } catch (ex) { onResourceError(errMsg(ex)) }
  }
  const searchingNow = Boolean(term)
  const nothing = results !== null && !searching && matchedProgrammes.length === 0 && results.units.length === 0 && results.resources.length === 0

  return (
    <>
      <form className="sl-search" onSubmit={(e) => e.preventDefault()}>
        <Search size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search any letters: a course, unit code, unit name or resource…" aria-label="Search" autoComplete="off" />
        {searching ? <LoaderCircle className="sl-spin" size={16} /> : q && <button type="button" className="sl-icon-btn" onClick={() => setQ('')} aria-label="Clear search"><X size={16} /></button>}
      </form>
      <Msg msg={err} />

      {searchingNow ? (
        <>
          <div className="sl-section-head"><h2>Results for “{q.trim()}”</h2><button className="sl-mini ghost" onClick={() => setQ('')}>Clear</button></div>
          {matchedProgrammes.length > 0 && (
            <section className="sl-group"><h2>Courses</h2>
              <div className="sl-prog-grid">
                {matchedProgrammes.map((p) => (
                  <button key={p.id} className="sl-prog" onClick={() => onProgramme(p)}>
                    <span className="sl-prog-ico"><BookOpen size={18} /></span>
                    <span><strong>{p.name}</strong><small>{[p.level, p.department].filter(Boolean).join(' · ')}</small></span>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
            </section>
          )}
          {results && results.units.length > 0 && (
            <section className="sl-group"><h2>Units</h2>
              <div className="sl-unit-list">{results.units.map((u) => (
                <div key={u.id} className="sl-result-row">
                  <UnitRow u={u} onOpen={onUnit} />
                </div>
              ))}</div>
            </section>
          )}
          {results && results.resources.length > 0 && (
            <section className="sl-group"><h2>Lecture notes, CATs &amp; past papers</h2>
              <div className="sl-grid">{results.resources.map((r) => <ResourceCard key={r.id} r={r} showUnit canReport={Boolean(user)} onReport={onReport} onDelete={isAdmin ? removeResource : undefined} onError={onResourceError} admin={isAdmin} />)}</div>
            </section>
          )}
          {nothing && <Empty title="Nothing found" text="Try fewer letters, or browse by programme below." />}
          {results === null && matchedProgrammes.length === 0 && <Loading text="Searching…" />}
        </>
      ) : (
        <>
          <StudentClassLibrary user={user} profile={classProfile} loading={classLoading} error={classError} onUnit={onUnit} onSignIn={onSignIn} />
          <div className="sl-section-head">
            <h2>{compact ? 'Other courses' : 'Choose your programme'}</h2>
            {compact && <button className="sl-mini ghost" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? 'Hide courses' : 'Browse all courses'}</button>}
          </div>
          {(!compact || showAll) && (
            <>
              {compact && showAll && <p className="sl-sub">Browse another course and its units without changing your saved class profile.</p>}
              {levels.length > 2 && <div className="sl-tabs">{levels.map((l) => <button key={l} className={level === l ? 'on' : ''} onClick={() => setLevel(l)}>{l}</button>)}</div>}
              {loading ? <Loading /> : filtered.length === 0 ? <Empty title="No programmes yet" text="An admin still needs to add programmes. Check back soon." /> : (
                <div className="sl-prog-grid">
                  {filtered.map((p) => (
                    <button key={p.id} className="sl-prog" onClick={() => onProgramme(p)}>
                      <span className="sl-prog-ico"><BookOpen size={18} /></span>
                      <span><strong>{p.name}</strong><small>{[p.level, p.department].filter(Boolean).join(' · ')}</small></span>
                      <ChevronRight size={16} />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </>
  )
}

function ProgrammePage({ programme, user, onUnit, onAdd, onSetCourse, onSignIn }: { programme: Programme; user: User | null; onUnit: (u: Unit) => void; onAdd: () => void; onSetCourse: () => void; onSignIn: () => void }) {
  const [units, setUnits] = useState<Unit[] | null>(null)
  const [err, setErr] = useState<Note>(null)
  useEffect(() => {
    let live = true
    labsApi.units(programme.id).then((u) => { if (live) setUnits(u) }).catch((e) => { if (live) { setErr({ type: 'err', text: errMsg(e) }); setUnits([]) } })
    return () => { live = false }
  }, [programme.id])
  const groups = useMemo(() => {
    const m = new Map<string, Unit[]>()
    for (const u of [...(units ?? [])].sort((a, b) => a.year - b.year || a.semester - b.semester || a.code.localeCompare(b.code))) {
      const k = `${yearLabel(u.year)} · ${semesterLabel(u.semester)}`
      m.set(k, [...(m.get(k) ?? []), u])
    }
    return [...m.entries()]
  }, [units])
  return (
    <>
      <div className="sl-page-head"><div><span className="sl-kicker">PROGRAMME</span><h1>{programme.name}</h1><small>{[programme.level, programme.department].filter(Boolean).join(' · ')}</small></div>
        <div className="sl-course-actions"><button className="sl-ghost" onClick={user ? onSetCourse : onSignIn}><GraduationCap size={15} /> Make this my course</button>
          <button className="sl-ghost" onClick={user ? onAdd : onSignIn}><Plus size={15} /> Add units</button></div></div>
      <Msg msg={err} />
      {units === null ? <Loading /> : groups.length === 0 ? <Empty title="No units yet" text="Know a unit that belongs here? Tap Add units and search its code." /> : groups.map(([label, list]) => (
        <section key={label} className="sl-group"><h2>{label}</h2><div className="sl-unit-list">{list.map((u) => <UnitRow key={u.id} u={u} onOpen={onUnit} />)}</div></section>
      ))}
    </>
  )
}

const unitSections = [
  { title: 'Notes', children: ['PDF notes', 'Handwritten notes', 'Topical notes'] },
  { title: 'Videos', children: ['Topical videos'] },
  { title: 'Question databank', children: ['CATs', 'Exams'] },
  { title: 'Practicals', children: ['Manuals', 'Report samples', 'Video samples'] },
  { title: 'Real world', children: ['Application videos', 'Skills to learn'] },
]

function resourceSection(resource: Resource): string {
  const text = `${resource.title} ${resource.description}`.toLowerCase()
  const explicit = unitSections.flatMap(section => section.children).find(label =>
    resource.description.toLowerCase().startsWith(label.toLowerCase() + ' · ') || text.startsWith(label.toLowerCase() + ' · '))
  if (explicit) return explicit
  if (/report sample/.test(text)) return 'Report samples'
  if (/practical|manual/.test(text)) return resource.type === 'video' ? 'Video samples' : 'Manuals'
  if (/application video/.test(text)) return 'Application videos'
  if (/skills to learn/.test(text)) return 'Skills to learn'
  if (resource.type === 'cat' || resource.examType === 'CAT') return 'CATs'
  if (resource.type === 'paper') return 'Exams'
  if (resource.type === 'video') return 'Topical videos'
  if (/handwritten/.test(text)) return 'Handwritten notes'
  if (/topical/.test(text)) return 'Topical notes'
  return 'PDF notes'
}

function UnitPage({ unit, user, config, isAdmin, onSignIn, onReport }: { unit: Unit; user: User | null; config: LabsConfig | null; isAdmin: boolean; onSignIn: () => void; onReport: (r: Resource) => void }) {
  const [list, setList] = useState<Resource[] | null>(null)
  const [msg, setMsg] = useState<Note>(null)
  const [uploading, setUploading] = useState(false)
  const [tick, setTick] = useState(0)
  const [shownName, setShownName] = useState(unit.name)
  const [nameDraft, setNameDraft] = useState('')
  const [naming, setNaming] = useState(false)
  useEffect(() => { setShownName(unit.name) }, [unit.id, unit.name])
  async function saveName() {
    if (nameDraft.trim().length < 3) return setMsg({ type: 'err', text: 'Type the unit name (at least 3 letters).' })
    setNaming(true)
    try { await labsApi.nameUnit(unit.id, nameDraft.trim()); setShownName(nameDraft.trim()); setMsg({ type: 'ok', text: 'Thanks! The unit name was saved.' }) }
    catch (e) { setMsg({ type: 'err', text: errMsg(e) }) } finally { setNaming(false) }
  }
  useEffect(() => {
    let live = true
    if (unit.id.startsWith('reference:')) { setList([]); return }
    setList(null)
    labsApi.resources(unit.id).then((r) => { if (live) setList(r) }).catch((e) => { if (live) { setMsg({ type: 'err', text: errMsg(e) }); setList([]) } })
    return () => { live = false }
  }, [unit.id, tick])
  async function removeResource(r: Resource) {
    if (!window.confirm(`Delete “${r.title}” for everyone? This cannot be undone.`)) return
    try { await labsApi.admin.deleteResource(r.id); setMsg({ type: 'ok', text: 'Deleted.' }); setTick((n) => n + 1) } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) }
  }
  return (
    <>
      <div className="sl-page-head"><div><span className="sl-kicker">{unit.code}</span><h1>{shownName}</h1><small>{unit.programmeName ? `${unit.programmeName} · ` : ''}{yearLabel(unit.year)}, {semesterLabel(unit.semester)}</small></div>
        {!unit.id.startsWith('reference:') && <div className="sl-decide"><button className="sl-primary inline" onClick={user ? () => setUploading(true) : onSignIn}><Upload size={15} /> {user ? 'Upload here' : 'Sign in to upload'}</button></div>}</div>
      <StudyLabsYoutube unitCode={unit.code} unitName={shownName} signedIn={Boolean(user)} />
      {user && shownName === UNIT_NO_NAME && (
        <div className="sl-name-box"><span>This unit has no name yet. Know it?</span>
          <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="Unit name" maxLength={100} />
          <button type="button" className="sl-mini" disabled={naming} onClick={() => void saveName()}>{naming ? 'Saving…' : 'Save name'}</button></div>
      )}
      <Msg msg={msg} />
      {list === null ? <Loading /> : <div className="sl-unit-sections">
        {unitSections.map(section => <details className="sl-unit-section" key={section.title}>
          <summary><span><strong>{section.title}</strong><small>{section.children.join(' · ')}</small></span><b>{(list ?? []).filter(r => section.children.includes(resourceSection(r))).length}</b></summary>
          {section.children.map(child => {
            const items = (list ?? []).filter(r => resourceSection(r) === child)
            return <div className="sl-unit-subsection" key={child}>
              <h3>{child}</h3>
              {items.length ? <div className="sl-grid">{items.map(r => <ResourceCard key={r.id} r={r} canReport={Boolean(user)} onReport={onReport} onDelete={isAdmin ? removeResource : undefined} admin={isAdmin} onError={(m) => setMsg({ type: 'err', text: m })} />)}</div> : <p>No resources added yet.</p>}
            </div>
          })}
        </details>)}
      </div>}
      {uploading && <UploadModal unit={unit} config={config} onClose={() => setUploading(false)} onDone={() => setTick((n) => n + 1)} />}
    </>
  )
}

/** Opened from a share link: #/labs/r/<id>. */
function ResourcePage({ id, user, isAdmin, onOpenUnit, onSignIn, onReport }: {
  id: string; user: User | null; isAdmin: boolean; onOpenUnit: (u: Unit) => void; onSignIn: () => void; onReport: (r: Resource) => void
}) {
  const [r, setR] = useState<Resource | null>(null)
  const [msg, setMsg] = useState<Note>(null)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    let live = true
    setR(null); setMsg(null); setGone(false)
    labsApi.resource(id).then((x) => { if (live) setR(x) }).catch((e) => { if (live) { setMsg({ type: 'err', text: errMsg(e) }); setGone(true) } })
    return () => { live = false }
  }, [id, user?.uid])
  async function remove(x: Resource) {
    if (!window.confirm(`Delete “${x.title}” for everyone? This cannot be undone.`)) return
    try { await labsApi.admin.deleteResource(x.id); setR(null); setGone(true); setMsg({ type: 'ok', text: 'Deleted.' }) } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) }
  }
  const unit: Unit | null = r ? (r.unit ?? { id: r.unitId, programmeId: r.programmeId, year: r.year, semester: r.semester, code: r.unitCode, name: r.unitName, programmeName: r.programmeName, counts: { note: 0, cat: 0, paper: 0, video: 0 } }) : null
  return (
    <>
      <div className="sl-page-head"><div><span className="sl-kicker">SHARED WITH YOU</span><h1>{r ? r.title : 'Shared item'}</h1>{r && <small>{r.unitCode} · {r.unitName}</small>}</div>
        {unit && <button className="sl-primary inline" onClick={() => onOpenUnit(unit)}><BookOpen size={15} /> Open {unit.code}</button>}</div>
      <Msg msg={msg} />
      {!r && !gone && <Loading />}
      {gone && !user && <p className="sl-sub">If this was your own upload or it is still pending, sign in to see it. <button className="sl-mini" onClick={onSignIn}>Sign in</button></p>}
      {r && <div className="sl-single"><ResourceCard r={r} showUnit admin={isAdmin} canReport={Boolean(user) && r.status === 'approved'} onReport={onReport} onDelete={isAdmin ? remove : undefined} onError={(m) => setMsg({ type: 'err', text: m })} /></div>}
    </>
  )
}

function MinePage() {
  const [data, setData] = useState<{ resources: Resource[]; suggestions: Suggestion[] } | null>(null)
  const [msg, setMsg] = useState<Note>(null)
  const load = useCallback(() => labsApi.myUploads().then(setData).catch((e) => { setMsg({ type: 'err', text: errMsg(e) }); setData({ resources: [], suggestions: [] }) }), [])
  useEffect(() => { void load() }, [load])
  async function del(r: Resource) {
    if (!window.confirm(`Delete “${r.title}”?`)) return
    try { await labsApi.deleteMine(r.id); await load() } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) }
  }
  return (
    <>
      <div className="sl-page-head"><div><span className="sl-kicker">YOUR ACCOUNT</span><h1>My uploads</h1></div></div>
      <Msg msg={msg} />
      {!data ? <Loading /> : (
        <>
          {data.resources.length === 0 ? <Empty icon={<Inbox size={26} />} title="No uploads yet" text="Open a unit and tap Upload to share notes or past papers." /> : (
            <div className="sl-grid">{data.resources.map((r) => <ResourceCard key={r.id} r={r} showUnit onDelete={del} onError={(m) => setMsg({ type: 'err', text: m })} />)}</div>
          )}
          {data.suggestions.length > 0 && (
            <section className="sl-group"><h2>My unit suggestions</h2>
              <div className="sl-unit-list">{data.suggestions.map((s) => (
                <div key={s.id} className="sl-unit static"><span className="sl-unit-code">{s.code}</span><span className="sl-unit-name"><strong>{s.name}</strong><small>{s.programmeName} · {yearLabel(s.year)}, {semesterLabel(s.semester)}</small></span><span className={`sl-badge ${s.status}`}>{s.status}</span></div>
              ))}</div>
            </section>
          )}
        </>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */
function AdminPage({ onCatalogueChanged }: { onCatalogueChanged: () => void }) {
  const [tab, setTab] = useState<'queue' | 'library' | 'calendar' | 'reports' | 'suggestions' | 'catalogue' | 'access' | 'countdown'>('queue')
  const [queue, setQueue] = useState<AdminQueue | null>(null)
  const [msg, setMsg] = useState<Note>(null)
  const loadQueue = useCallback(() => labsApi.admin.queue().then(setQueue).catch((e) => setMsg({ type: 'err', text: errMsg(e) })), [])
  useEffect(() => { void loadQueue() }, [loadQueue])
  return (
    <>
      <div className="sl-page-head"><div><span className="sl-kicker">ADMIN</span><h1>Study Labs admin</h1></div></div>
      <div className="sl-tabs">
        <button className={tab === 'queue' ? 'on' : ''} onClick={() => setTab('queue')}>Review queue <b>{queue?.pending.length ?? 0}</b></button>
        <button className={tab === 'library' ? 'on' : ''} onClick={() => setTab('library')}>Library</button>
        <button className={tab === 'calendar' ? 'on' : ''} onClick={() => setTab('calendar')}>Calendar</button>
        <button className={tab === 'reports' ? 'on' : ''} onClick={() => setTab('reports')}>Reports <b>{queue?.openReports ?? 0}</b></button>
        <button className={tab === 'suggestions' ? 'on' : ''} onClick={() => setTab('suggestions')}>Suggestions <b>{queue?.pendingSuggestions ?? 0}</b></button>
        <button className={tab === 'catalogue' ? 'on' : ''} onClick={() => setTab('catalogue')}>Programmes &amp; units</button>
        <button className={tab === 'access' ? 'on' : ''} onClick={() => setTab('access')}>Access &amp; payments</button>
        <button className={tab === 'countdown' ? 'on' : ''} onClick={() => setTab('countdown')}>Exam countdown</button>
      </div>
      <Msg msg={msg} />
      {tab === 'queue' && <QueueTab queue={queue} reload={loadQueue} setMsg={setMsg} />}
      {tab === 'library' && <LibraryTab setMsg={setMsg} reload={loadQueue} />}
      {tab === 'calendar' && <AdminCalendarTab setMsg={setMsg} />}
      {tab === 'reports' && <ReportsTab reload={loadQueue} setMsg={setMsg} />}
      {tab === 'suggestions' && <SuggestionsTab expected={queue?.pendingSuggestions ?? 0} reload={loadQueue} setMsg={setMsg} onChanged={onCatalogueChanged} />}
      {tab === 'catalogue' && <CatalogueTab setMsg={setMsg} onChanged={onCatalogueChanged} />}
      {tab === 'access' && <AccessTab setMsg={setMsg} />}
      {tab === 'countdown' && <CountdownTab setMsg={setMsg} />}
    </>
  )
}


/* ---------- free trial + support payment ---------- */

const FALLBACK_PAY: PaymentInfo = {
  priceKes: 50, trialDays: 14, whatsapp: '254184198432',
  whatsappLink: 'https://wa.me/254184198432?text=' + encodeURIComponent('Hello, I would like to activate my Chuka Study Labs access. I have sent KSh 50.'),
  note: 'Send KSh 50 to the admin, then WhatsApp the admin with your M-Pesa confirmation message and the email you sign in with. You will be activated shortly. Thank you for supporting Study Labs!',
}

function PaywallModal({ payment, email, onClose }: { payment: PaymentInfo | null; email?: string | null; onClose: () => void }) {
  const p = payment ?? FALLBACK_PAY
  const link = email ? `${p.whatsappLink}${encodeURIComponent(' (' + email + ')')}` : p.whatsappLink
  return (
    <Modal title="Your free trial has ended" onClose={onClose}>
      <p>You enjoyed {p.trialDays} days of Study Labs free. To keep going, support the database with <b>KSh {p.priceKes}</b>.</p>
      <ol>
        <li>Send <b>KSh {p.priceKes}</b> as the admin directs.</li>
        <li>Chat the admin on WhatsApp <b>+{p.whatsapp}</b> with your payment message{email ? <> and your email <b>{email}</b></> : null}.</li>
        <li>You will be activated, and you can keep studying.</li>
      </ol>
      <p>{p.note}</p>
      <a className="sl-primary inline" href={link} target="_blank" rel="noopener noreferrer">Chat admin on WhatsApp</a>
      <p><b>Thank you for the support!</b></p>
    </Modal>
  )
}

function TrialBanner({ access, onPay }: { access: AccessInfo | null; onPay: () => void }) {
  if (!access || access.status === 'admin') return null
  if (access.status === 'paid') {
    return access.daysLeft <= 7 ? <p className="sl-alert ok">Your access runs for {access.daysLeft} more day{access.daysLeft === 1 ? '' : 's'}. Thank you for the support!</p> : null
  }
  if (access.status === 'trial') {
    return <p className="sl-alert ok">Free trial: {access.daysLeft} day{access.daysLeft === 1 ? '' : 's'} left. After that, support Study Labs with KSh {access.payment.priceKes}. <button className="sl-mini" onClick={onPay}>How to pay</button></p>
  }
  return <p className="sl-alert err">Your free trial has ended. <button className="sl-mini" onClick={onPay}>Activate with KSh {access.payment.priceKes}</button></p>
}

/** Admin: set the exam countdown shown at the top of the landing page. */
function CountdownTab({ setMsg }: { setMsg: (n: Note) => void }) {
  const [cur, setCur] = useState<Countdown | null>(null)
  const [title, setTitle] = useState('Main exams start in')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('08:00')
  const [endDate, setEndDate] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    labsApi.countdown().then((r) => {
      setCur(r)
      if (r.set) { setTitle(r.title ?? ''); setDate(r.date ?? ''); setTime(r.time ?? '08:00'); setEndDate(r.endDate && r.endDate !== r.date ? r.endDate : '') }
    }).catch((e) => setMsg({ type: 'err', text: errMsg(e) }))
  }, [setMsg])
  async function save(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !date) return setMsg({ type: 'err', text: 'Enter a title and the exam date.' })
    setBusy(true)
    try { setCur(await labsApi.admin.setCountdown({ title: title.trim(), date, time, endDate: endDate || undefined })); setMsg({ type: 'ok', text: 'Countdown saved. It is now at the top of the landing page.' }) }
    catch (err) { setMsg({ type: 'err', text: errMsg(err) }) } finally { setBusy(false) }
  }
  async function clear() {
    if (!window.confirm('Remove the countdown from the landing page?')) return
    setBusy(true)
    try { setCur(await labsApi.admin.clearCountdown()); setDate(''); setEndDate(''); setMsg({ type: 'ok', text: 'Countdown removed.' }) }
    catch (err) { setMsg({ type: 'err', text: errMsg(err) }) } finally { setBusy(false) }
  }
  return (
    <div className="sl-card">
      <h2>Exam countdown</h2>
      <p>{cur?.set ? `Showing now: ${cur.title} on ${cur.date}.` : 'No countdown is showing on the landing page.'}</p>
      <form className="sl-form" onSubmit={save}>
        <label>Title<input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Main exams start in" /></label>
        <label>First exam date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Start time (Nairobi)<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
        <label>Last exam date (optional)<input type="date" value={endDate} min={date || undefined} onChange={(e) => setEndDate(e.target.value)} /></label>
        <div className="sl-row-actions">
          <button className="sl-primary small" disabled={busy}>Save countdown</button>
          {cur?.set && <button type="button" className="sl-mini ghost" disabled={busy} onClick={() => void clear()}>Remove</button>}
        </div>
      </form>
    </div>
  )
}

/** Admin: activate a student after they pay, see who is on trial, paid or expired. */
function AccessTab({ setMsg }: { setMsg: (n: Note) => void }) {
  const [q, setQ] = useState('')
  const [email, setEmail] = useState('')
  const [days, setDays] = useState('')
  const [busy, setBusy] = useState(false)
  const [items, setItems] = useState<AccessUser[] | null>(null)
  const load = useCallback(() => labsApi.admin.users(q.trim() || undefined).then(setItems).catch((e) => { setMsg({ type: 'err', text: errMsg(e) }); setItems([]) }), [q, setMsg])
  useEffect(() => { const t = setTimeout(() => { void load() }, 300); return () => clearTimeout(t) }, [load])
  async function activate(addr: string, d?: number) {
    setBusy(true)
    try { const u = await labsApi.admin.activate(addr.trim(), d); setMsg({ type: 'ok', text: `${u.email} is active until ${u.paidUntil.slice(0, 10)}.` }); setEmail(''); setDays(''); await load() }
    catch (e) { setMsg({ type: 'err', text: errMsg(e) }) } finally { setBusy(false) }
  }
  async function revoke(addr: string) {
    if (!window.confirm(`End paid access for ${addr}?`)) return
    try { await labsApi.admin.deactivate(addr); await load() } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) }
  }
  return (
    <div className="sl-card">
      <h2>Activate a student</h2>
      <form className="sl-form inline" onSubmit={(e) => { e.preventDefault(); if (email.trim()) void activate(email, days ? Number(days) : undefined) }}>
        <input type="email" placeholder="Student email (the one they sign in with)" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input type="number" min={1} max={400} placeholder="Days (default 120)" value={days} onChange={(e) => setDays(e.target.value)} />
        <button className="sl-primary small" disabled={busy || !email.trim()}>Activate</button>
      </form>
      <h2>Students</h2>
      <input placeholder="Search by email or name" value={q} onChange={(e) => setQ(e.target.value)} />
      {!items ? <Loading /> : items.length === 0 ? <Empty title="No students yet" /> : items.map((u) => (
        <div key={u.email} className="sl-row-actions">
          <span><b>{u.name || u.email}</b> · {u.email} · {u.status}{u.paidUntil ? ` · until ${u.paidUntil.slice(0, 10)}` : ''}</span>
          <button className="sl-mini" disabled={busy} onClick={() => void activate(u.email)}>+ Activate</button>
          {u.status === 'paid' && <button className="sl-mini ghost" onClick={() => void revoke(u.email)}>End access</button>}
        </div>
      ))}
    </div>
  )
}

/** Every upload (approved, pending, rejected). Search by any letters and delete what should not be there. */
function LibraryTab({ setMsg, reload }: { setMsg: (n: Note) => void; reload: () => Promise<unknown> }) {
  const [q, setQ] = useState('')
  const [status, setStatus] = useState<'' | 'approved' | 'pending' | 'rejected'>('approved')
  const [items, setItems] = useState<Resource[] | null>(null)
  useEffect(() => {
    let live = true
    setItems(null)
    const t = setTimeout(() => {
      labsApi.admin.resources({ q: q.trim() || undefined, status: status || undefined })
        .then((r) => { if (live) setItems(r) })
        .catch((e) => { if (live) { setMsg({ type: 'err', text: errMsg(e) }); setItems([]) } })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [q, status, setMsg])
  async function remove(r: Resource) {
    if (!window.confirm(`Delete “${r.title}” for good? Its files are removed from Drive too.`)) return
    setMsg(null)
    try { await labsApi.admin.deleteResource(r.id); setItems((cur) => (cur ? cur.filter((x) => x.id !== r.id) : cur)); setMsg({ type: 'ok', text: 'Deleted.' }); void reload() }
    catch (e) { setMsg({ type: 'err', text: errMsg(e) }) }
  }
  return (
    <>
      <div className="sl-search"><Search size={18} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, unit code or unit name…" aria-label="Search library" />
        <select className="sl-select" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status"><option value="approved">Approved</option><option value="pending">Pending</option><option value="rejected">Rejected</option><option value="">All</option></select></div>
      {items === null ? <Loading /> : items.length === 0 ? <Empty icon={<Inbox size={26} />} title="Nothing found" /> : (
        <>
          {items.length >= 200 && <p className="sl-sub">Showing the newest 200. Search to narrow it down.</p>}
          <div className="sl-grid">{items.map((r) => <ResourceCard key={r.id} r={r} showUnit admin onDelete={remove} onError={(m) => setMsg({ type: 'err', text: m })} />)}</div>
        </>
      )}
    </>
  )
}

function QueueTab({ queue, reload, setMsg }: { queue: AdminQueue | null; reload: () => Promise<unknown>; setMsg: (n: Note) => void }) {
  const [busy, setBusy] = useState('')
  const [reasons, setReasons] = useState<Record<string, string>>({})
  if (!queue) return <Loading />
  async function decide(r: Resource, decision: 'approve' | 'reject') {
    if (decision === 'reject' && !(reasons[r.id] ?? '').trim()) return setMsg({ type: 'err', text: 'Add a short rejection reason first.' })
    setBusy(r.id); setMsg(null)
    try { await labsApi.admin.review(r.id, decision, { reason: reasons[r.id]?.trim() }); setMsg({ type: 'ok', text: decision === 'approve' ? 'Approved and published.' : 'Rejected.' }); await reload() }
    catch (e) { setMsg({ type: 'err', text: errMsg(e) }) } finally { setBusy('') }
  }
  if (queue.pending.length === 0) return <Empty icon={<CheckCircle2 size={26} />} title="All caught up" text="No uploads are waiting for review." />
  return (
    <div className="sl-grid">
      {queue.pending.map((r) => (
        <ResourceCard key={r.id} r={r} showUnit admin onError={(m) => setMsg({ type: 'err', text: m })}>
          {r.duplicates && r.duplicates.length > 0 && <p className="sl-reject">Possible duplicate of: {r.duplicates.map((d) => d.title).join(', ')}</p>}
          <input className="sl-reason" placeholder="Rejection reason (only needed to reject)" value={reasons[r.id] ?? ''} onChange={(e) => setReasons({ ...reasons, [r.id]: e.target.value })} />
          <div className="sl-decide">
            <button className="sl-primary small" disabled={busy === r.id} onClick={() => decide(r, 'approve')}>Approve</button>
            <button className="sl-mini danger big" disabled={busy === r.id} onClick={() => decide(r, 'reject')}>Reject</button>
          </div>
        </ResourceCard>
      ))}
    </div>
  )
}

function ReportsTab({ reload, setMsg }: { reload: () => Promise<unknown>; setMsg: (n: Note) => void }) {
  const [items, setItems] = useState<ReportItem[] | null>(null)
  const load = useCallback(() => labsApi.admin.reports().then(setItems).catch((e) => { setMsg({ type: 'err', text: errMsg(e) }); setItems([]) }), [setMsg])
  useEffect(() => { void load() }, [load])
  async function resolve(id: string, resolution: 'dismiss' | 'unpublish' | 'delete') {
    if (resolution === 'delete' && !window.confirm('Delete this upload for good?')) return
    try { await labsApi.admin.resolveReport(id, resolution); await load(); await reload() } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) }
  }
  if (!items) return <Loading />
  if (items.length === 0) return <Empty icon={<CheckCircle2 size={26} />} title="No open reports" />
  return (
    <div className="sl-grid">
      {items.map((it) => (
        <div key={it.id} className="sl-resource">
          <p className="sl-reject"><Flag size={13} /> {it.reason}</p>
          {it.resource ? <ResourceCard r={it.resource} showUnit admin onError={(m) => setMsg({ type: 'err', text: m })} /> : <p className="sl-sub">The upload no longer exists.</p>}
          <div className="sl-decide">
            <button className="sl-mini ghost big" onClick={() => resolve(it.id, 'dismiss')}>Dismiss</button>
            <button className="sl-mini big" onClick={() => resolve(it.id, 'unpublish')}>Unpublish</button>
            <button className="sl-mini danger big" onClick={() => resolve(it.id, 'delete')}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  )
}

function SuggestionsTab({ expected, reload, setMsg, onChanged }: { expected: number; reload: () => Promise<unknown>; setMsg: (n: Note) => void; onChanged: () => void }) {
  const [items, setItems] = useState<Suggestion[] | null>(null)
  const load = useCallback(() => labsApi.admin.suggestions().then(setItems).catch((e) => { setMsg({ type: 'err', text: errMsg(e) }); setItems([]) }), [setMsg])
  useEffect(() => { void load() }, [load])
  async function decide(s: Suggestion, decision: 'approve' | 'reject') {
    try {
      await labsApi.admin.decideSuggestion(s.id, decision, decision === 'reject' ? { reason: 'Not needed' } : {})
      await load(); await reload(); if (decision === 'approve') onChanged()
    } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) }
  }
  if (!items) return <Loading />
  // Be forgiving about how the sheet spells the status ("Pending", " pending ", or blank = still waiting).
  const pending = items.filter((s) => { const st = String(s.status ?? '').trim().toLowerCase(); return st === '' || st === 'pending' })
  if (pending.length === 0) {
    return (
      <>
        <Empty icon={<CheckCircle2 size={26} />} title="No pending suggestions" />
        {items.length > 0 && <p className="sl-sub" style={{ textAlign: 'center' }}>The server returned {items.length} suggestion(s), none of them pending.</p>}
      </>
    )
  }
  return (
    <div className="sl-unit-list">
      {expected > pending.length && <p className="sl-sub">The server counts {expected} pending but sent only {pending.length}. In Apps Script use Deploy &gt; Manage deployments &gt; Edit &gt; New version, then reload.</p>}
      {pending.map((s) => (
        <div key={s.id} className="sl-unit static">
          <span className="sl-unit-code">{s.code}</span>
          <span className="sl-unit-name"><strong>{s.name}</strong><small>{s.programmeName} · {yearLabel(s.year)}, {semesterLabel(s.semester)}{s.userEmail ? ` · ${s.userEmail}` : ''}</small></span>
          <span className="sl-foot-actions"><button className="sl-mini" onClick={() => decide(s, 'approve')}>Approve</button><button className="sl-mini danger" onClick={() => decide(s, 'reject')}>Reject</button></span>
        </div>
      ))}
    </div>
  )
}


/** Admin: all units of one programme grouped by year and semester. Edit, move, hide, delete. */
function UnitManager({ programme, refreshToken, setMsg, onChanged }: { programme: Programme; refreshToken: number; setMsg: (n: Note) => void; onChanged: () => void }) {
  const [units, setUnits] = useState<AdminUnit[] | null>(null)
  const [editId, setEditId] = useState('')
  const [draft, setDraft] = useState({ code: '', name: '', year: 1, semester: 1 })
  const [picked, setPicked] = useState<string[]>([])
  const [mv, setMv] = useState({ year: 1, semester: 1 })
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => labsApi.admin.units(programme.id).then(setUnits).catch((e) => { setMsg({ type: 'err', text: errMsg(e) }); setUnits([]) }), [programme.id, setMsg])
  useEffect(() => { void load() }, [load, refreshToken])

  async function act(fn: () => Promise<string>) {
    setBusy(true)
    try { setMsg({ type: 'ok', text: await fn() }); await load(); onChanged() } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) } finally { setBusy(false) }
  }
  function startEdit(u: AdminUnit) { setEditId(u.id); setDraft({ code: u.code, name: u.name, year: u.year, semester: u.semester }) }
  function toggle(id: string) { setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])) }

  if (!units) return <Loading />
  const years = Array.from({ length: Math.max(programme.years || 4, ...units.map((u) => u.year), 1) }, (_, i) => i + 1)
  return (
    <section className="sl-card">
      <h2>Edit units in {programme.name}</h2>
      {units.length === 0 && <p className="sl-sub">No units yet. Add some above.</p>}
      {picked.length > 0 && (
        <div className="sl-row-actions">
          <strong>{picked.length} selected</strong>
          <label>Move to year<select value={mv.year} onChange={(e) => setMv({ ...mv, year: Number(e.target.value) })}>{years.map((y) => <option key={y} value={y}>{yearLabel(y)}</option>)}</select></label>
          <label>Semester<select value={mv.semester} onChange={(e) => setMv({ ...mv, semester: Number(e.target.value) })}>{[1, 2, 3].map((s) => <option key={s} value={s}>{semesterLabel(s)}</option>)}</select></label>
          <button className="sl-primary small" disabled={busy} onClick={() => void act(async () => {
            for (const id of picked) await labsApi.admin.updateUnit(id, { year: mv.year, semester: mv.semester })
            const n = picked.length; setPicked([]); return `Moved ${n} unit${n === 1 ? '' : 's'} to ${yearLabel(mv.year)}, ${semesterLabel(mv.semester)}.`
          })}>Move</button>
          <button className="sl-mini ghost" onClick={() => setPicked([])}>Clear</button>
        </div>
      )}
      {years.map((y) => [1, 2, 3].map((sem) => {
        const group = units.filter((u) => u.year === y && u.semester === sem)
        if (group.length === 0) return null
        return (
          <div key={`${y}-${sem}`}>
            <h3>{yearLabel(y)} · {semesterLabel(sem)} <small>({group.length})</small></h3>
            <div className="sl-unit-list">
              {group.map((u) => editId === u.id ? (
                <form key={u.id} className="sl-form inline" onSubmit={(e) => { e.preventDefault(); void act(async () => { await labsApi.admin.updateUnit(u.id, { code: draft.code.trim(), name: draft.name.trim(), year: draft.year, semester: draft.semester }); setEditId(''); return 'Unit saved.' }) }}>
                  <label>Code<input value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} /></label>
                  <label>Name<input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
                  <label>Year<select value={draft.year} onChange={(e) => setDraft({ ...draft, year: Number(e.target.value) })}>{years.map((yy) => <option key={yy} value={yy}>{yearLabel(yy)}</option>)}</select></label>
                  <label>Semester<select value={draft.semester} onChange={(e) => setDraft({ ...draft, semester: Number(e.target.value) })}>{[1, 2, 3].map((s) => <option key={s} value={s}>{semesterLabel(s)}</option>)}</select></label>
                  <button className="sl-primary small" disabled={busy}>Save</button>
                  <button type="button" className="sl-mini ghost" onClick={() => setEditId('')}>Cancel</button>
                </form>
              ) : (
                <div key={u.id} className="sl-unit static">
                  <label className="sl-unit-name"><input type="checkbox" checked={picked.includes(u.id)} onChange={() => toggle(u.id)} />{' '}
                    <strong>{u.code}</strong> · {u.name}{u.status === 'hidden' ? <small> · hidden</small> : null}</label>
                  <span className="sl-foot-actions">
                    <button className="sl-mini" disabled={busy} onClick={() => startEdit(u)}>Edit</button>
                    <button className="sl-mini ghost" disabled={busy} onClick={() => void act(async () => { await labsApi.admin.updateUnit(u.id, { status: u.status === 'active' ? 'hidden' : 'active' }); return u.status === 'active' ? 'Unit hidden from students.' : 'Unit is live.' })}>{u.status === 'active' ? 'Hide' : 'Show'}</button>
                    <button className="sl-mini ghost" disabled={busy} onClick={() => { if (window.confirm(`Delete ${u.code}? This cannot be undone.`)) void act(async () => { await labsApi.admin.deleteUnit(u.id); return 'Unit deleted.' }) }}>Delete</button>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )
      }))}
    </section>
  )
}

function CatalogueTab({ setMsg, onChanged }: { setMsg: (n: Note) => void; onChanged: () => void }) {
  const [progs, setProgs] = useState<Programme[] | null>(null)
  const [sel, setSel] = useState('')
  const [busy, setBusy] = useState(false)
  const [np, setNp] = useState({ name: '', level: 'Undergraduate', department: '', years: 4 })
  const [uf, setUf] = useState({ year: 1, semester: 1, code: '', name: '' })
  const [bulk, setBulk] = useState('')
  const [tick, setTick] = useState(0)
  const load = useCallback(() => labsApi.admin.programmes().then(setProgs).catch((e) => { setMsg({ type: 'err', text: errMsg(e) }); setProgs([]) }), [setMsg])
  useEffect(() => { void load() }, [load])

  async function run(fn: () => Promise<string>) {
    setBusy(true); setMsg(null)
    try { setMsg({ type: 'ok', text: await fn() }); await load(); setTick((n) => n + 1); onChanged() } catch (e) { setMsg({ type: 'err', text: errMsg(e) }) } finally { setBusy(false) }
  }
  if (!progs) return <Loading />
  return (
    <>
      <section className="sl-card">
        <h2>Programmes</h2>
        <div className="sl-row-actions">
          <button className="sl-ghost" disabled={busy} onClick={() => run(async () => { const s = await labsApi.admin.importProgrammes(); return `Read ${s.pagesRead} pages. Added ${s.added}, already had ${s.alreadyHad}, skipped ${s.otherCampusSkipped} from other campuses.` })}>Import from Chuka website</button>
        </div>
        <div className="sl-unit-list">
          {progs.map((p) => (
            <div key={p.id} className={`sl-unit static${sel === p.id ? ' sel' : ''}`}>
              <span className="sl-unit-name"><strong>{p.name}</strong><small>{[p.level, p.department, `${p.years} yrs`].filter(Boolean).join(' · ')}</small></span>
              <span className="sl-foot-actions">
                <button className="sl-mini" onClick={() => setSel(sel === p.id ? '' : p.id)}>{sel === p.id ? 'Close' : 'Units'}</button>
                <button className={`sl-mini ${p.active ? '' : 'ghost'}`} disabled={busy} onClick={() => run(async () => { await labsApi.admin.updateProgramme(p.id, { active: !p.active }); return p.active ? 'Programme hidden.' : 'Programme is live.' })}>{p.active ? 'Hide' : 'Show'}</button>
              </span>
            </div>
          ))}
        </div>
        <form className="sl-form inline" onSubmit={(e) => { e.preventDefault(); if (!np.name.trim()) return setMsg({ type: 'err', text: 'Enter a programme name.' }); void run(async () => { await labsApi.admin.addProgramme({ ...np, name: np.name.trim() }); setNp({ ...np, name: '' }); return 'Programme added.' }) }}>
          <label>New programme<input value={np.name} onChange={(e) => setNp({ ...np, name: e.target.value })} placeholder="e.g. BSc Computer Science" /></label>
          <label>Level<input value={np.level} onChange={(e) => setNp({ ...np, level: e.target.value })} /></label>
          <label>Department<input value={np.department} onChange={(e) => setNp({ ...np, department: e.target.value })} /></label>
          <label>Years<input type="number" min={1} max={8} value={np.years} onChange={(e) => setNp({ ...np, years: Number(e.target.value) || 4 })} /></label>
          <button className="sl-primary small" disabled={busy}>Add</button>
        </form>
      </section>

      {sel && (
        <section className="sl-card">
          <h2>Add units to {progs.find((p) => p.id === sel)?.name}</h2>
          <form className="sl-form inline" onSubmit={(e) => { e.preventDefault(); if (!uf.code.trim() || !uf.name.trim()) return setMsg({ type: 'err', text: 'Enter the unit code and name.' }); void run(async () => { const r = await labsApi.admin.addUnit({ programmeId: sel, ...uf, code: uf.code.trim(), name: uf.name.trim() }); setUf({ ...uf, code: '', name: '' }); return r.created ? 'Unit added.' : 'That unit already exists.' }) }}>
            <label>Year<input type="number" min={1} max={8} value={uf.year} onChange={(e) => setUf({ ...uf, year: Number(e.target.value) || 1 })} /></label>
            <label>Semester<input type="number" min={1} max={3} value={uf.semester} onChange={(e) => setUf({ ...uf, semester: Number(e.target.value) || 1 })} /></label>
            <label>Code<input value={uf.code} onChange={(e) => setUf({ ...uf, code: e.target.value })} /></label>
            <label>Name<input value={uf.name} onChange={(e) => setUf({ ...uf, name: e.target.value })} /></label>
            <button className="sl-primary small" disabled={busy}>Add unit</button>
          </form>
          <div className="sl-form">
            <label>Bulk add: one unit per line as “year, semester, code, name”
              <textarea rows={6} value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder={'1, 1, COSC 101, Introduction to Computer Science\n1, 2, MATH 102, Calculus I'} />
            </label>
            <button className="sl-primary small" disabled={busy || !bulk.trim()} onClick={() => run(async () => { const r = await labsApi.admin.bulkUnits(sel, bulk); setBulk(r.errors.length ? r.errors.join('\n') : ''); return `Added ${r.added}, skipped ${r.skipped}.${r.errors.length ? ' Lines with problems were left in the box.' : ''}` })}>Add all</button>
          </div>
        </section>
      )}
      {sel && progs.find((p) => p.id === sel) && <UnitManager programme={progs.find((p) => p.id === sel) as Programme} refreshToken={tick} setMsg={setMsg} onChanged={onChanged} />}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */
export default function StudyLabs({ user, onSignIn }: Props) {
  const [view, setView] = useState<View>({ name: 'home' })
  const [config, setConfig] = useState<LabsConfig | null>(null)
  const [programmes, setProgrammes] = useState<Programme[]>([])
  const [loading, setLoading] = useState(labsReady)
  const [fatal, setFatal] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [reporting, setReporting] = useState<Resource | null>(null)
  const [adding, setAdding] = useState<Programme | null>(null)
  const [settingCourse, setSettingCourse] = useState<Programme | null>(null)
  const [toast, setToast] = useState<Note>(null)
  const [access, setAccess] = useState<AccessInfo | null>(null)
  const [paywall, setPaywall] = useState<{ payment: PaymentInfo | null } | null>(null)

  useEffect(() => {
    const on = (e: Event) => setPaywall({ payment: (e as CustomEvent<PaymentInfo | null>).detail ?? null })
    window.addEventListener(PAYWALL_EVENT, on)
    return () => window.removeEventListener(PAYWALL_EVENT, on)
  }, [])
  useEffect(() => {
    setAccess(null)
    if (!labsReady || !user) return
    labsApi.access().then(setAccess).catch(() => {})
  }, [user])

  const loadProgrammes = useCallback(() => labsApi.programmes().then(setProgrammes), [])
  const refreshProgrammes = useCallback(() => { loadProgrammes().catch(() => {}) }, [loadProgrammes])
  useEffect(() => {
    if (!labsReady) return
    Promise.all([labsApi.config().then(setConfig), loadProgrammes()])
      .catch((e) => setFatal(errMsg(e))).finally(() => setLoading(false))
  }, [loadProgrammes])

  useEffect(() => {
    setIsAdmin(false)
    if (!labsReady || !user) return
    labsApi.adminCheck().then((r) => setIsAdmin(r.isAdmin)).catch(() => {})
  }, [user])

  useEffect(() => { window.scrollTo(0, 0) }, [view])

  // Share links: #/labs/r/<id> opens that item directly (also when the hash changes while the page is open).
  useEffect(() => {
    const open = () => { const id = resourceIdFromHash(window.location.hash); if (id) setView({ name: 'resource', id }) }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])
  // Leaving a shared item puts the address back to plain #/labs so a refresh does not reopen it.
  const prevView = useRef<View['name']>('home')
  useEffect(() => {
    if (prevView.current === 'resource' && view.name !== 'resource' && resourceIdFromHash(window.location.hash)) window.history.replaceState(null, '', '#/labs')
    prevView.current = view.name
  }, [view])

  const back = () => {
    if (view.name === 'unit') setView(view.programme ? { name: 'programme', programme: view.programme } : { name: 'home' })
    else if (view.name === 'programme' || view.name === 'mine' || view.name === 'admin' || view.name === 'resource') setView({ name: 'home' })
    else window.location.hash = '#/my-class'
  }
  const openUnit = (unit: Unit, programme?: Programme) => setView({ name: 'unit', unit, programme: programme ?? programmes.find((p) => p.id === unit.programmeId) })
  const gated = (v: View) => (user ? setView(v) : onSignIn())

  return (
    <div className="sl-shell">
      <div className="sl-topbar">
        {view.name !== 'home' && <button className="sl-back" onClick={back}><ArrowLeft size={18} /> Back</button>}
        <div className="sl-brand"><span className="has-logo"><img src={`${import.meta.env.BASE_URL}study-labs-logo.svg`} alt="Study Labs logo" /></span><div><strong>Study Labs</strong><small>Chuka Comrades</small></div></div>
        <nav className="sl-nav">
          <button className={view.name === 'home' ? 'on' : ''} onClick={() => setView({ name: 'home' })}>Browse</button>
          <button className={view.name === 'mine' ? 'on' : ''} onClick={() => gated({ name: 'mine' })}>My uploads</button>
          {isAdmin && <button className={view.name === 'admin' ? 'on' : ''} onClick={() => setView({ name: 'admin' })}><ShieldCheck size={14} /> Admin</button>}
          <a className="sl-main-page-link" href="#/my-class"><ArrowLeft size={14} /> Class home</a>
        </nav>
      </div>

      <div className="student-layout">
      <StudentSideMenu active="library" />
      <div className="student-layout-content">
      {fatal && <Msg msg={{ type: 'err', text: fatal }} />}
      <Msg msg={toast} />
      <TrialBanner access={access} onPay={() => setPaywall({ payment: access?.payment ?? null })} />

      {view.name === 'home' && (
        <Home programmes={programmes} loading={loading} user={user} isAdmin={isAdmin} onProgramme={(p) => setView({ name: 'programme', programme: p })}
          onUnit={(u) => openUnit(u)} onReport={setReporting} onResourceError={(m) => setToast({ type: 'err', text: m })} onSignIn={onSignIn} />
      )}
      {view.name === 'programme' && <ProgrammePage programme={view.programme} user={user} onSignIn={onSignIn} onUnit={(u) => openUnit(u, view.programme)} onAdd={() => setAdding(view.programme)} onSetCourse={() => setSettingCourse(view.programme)} />}
      {view.name === 'unit' && <UnitPage unit={view.unit} user={user} config={config} isAdmin={isAdmin} onSignIn={onSignIn} onReport={setReporting} />}
      {view.name === 'resource' && <ResourcePage id={view.id} user={user} isAdmin={isAdmin} onSignIn={onSignIn} onReport={setReporting} onOpenUnit={(u) => openUnit(u)} />}
      {view.name === 'mine' && user && <MinePage />}
      {view.name === 'admin' && isAdmin && <AdminPage onCatalogueChanged={refreshProgrammes} />}

      {paywall && <PaywallModal payment={paywall.payment} email={user?.email} onClose={() => setPaywall(null)} />}
      {reporting && <ReportModal resource={reporting} onClose={() => setReporting(null)} />}
      {adding && <AddUnitsModal programme={adding} onClose={() => setAdding(null)} onDone={() => {}} />}
      {settingCourse && <CourseSetupModal programmes={programmes} current={{ programmeId: settingCourse.id, programmeName: settingCourse.name, year: 1, semester: 1 }} onClose={() => setSettingCourse(null)} onSaved={() => { setToast({ type: 'ok', text: `${settingCourse.name} is now your course. Open Browse to see your semester.` }); setView({ name: 'home' }) }} />}
      </div>
      </div>
    </div>
  )
}
