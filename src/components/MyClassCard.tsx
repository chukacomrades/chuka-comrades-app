import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { User } from 'firebase/auth'
import { ArrowRight, CalendarDays, Check, ChevronRight, GraduationCap, Pencil, Users } from 'lucide-react'
import { CHUKA_FACULTIES, CHUKA_PROGRAMMES } from '../lib/chukaProgrammes'
import { getStudentClass, saveStudentClass, type StudentClassProfile } from '../lib/profile'

import './MyClassCard.css'

type Draft = { fullName: string; registrationNumber: string; faculty: string; course: string; year: string; semester: string; classRepRequested: boolean }
const emptyDraft: Draft = { fullName: '', registrationNumber: '', faculty: '', course: '', year: '', semester: '', classRepRequested: false }

export default function MyClassCard({ user, onSignIn, onClassChange, onOpenClass }: { user: User | null; onSignIn: () => void; onClassChange: (profile: StudentClassProfile | null) => void; onOpenClass: () => void }) {
  const [studentClass, setStudentClass] = useState<StudentClassProfile | null>(null)
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setStudentClass(null)
    onClassChange(null)
    setDraft(emptyDraft)
    setEditing(window.location.hash.includes('edit-profile'))
    setError('')
    if (!user) return
    setDraft({ ...emptyDraft, fullName: user.displayName ?? '' })
    setLoading(true)
    void getStudentClass(user).then((result) => {
      if (cancelled) return
      if (result.error) setError(`Could not load your class: ${result.error}`)
      if (result.data) {
        setStudentClass(result.data)
        onClassChange(result.data)
        setDraft({ ...result.data, year: String(result.data.year), semester: String(result.data.semester) })
      }
    }).catch(() => {
      if (!cancelled) setError('Could not load your class details. Please try again.')
    }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [user, onClassChange])

  const courses = useMemo(() => {
    const groups = CHUKA_PROGRAMMES[draft.faculty] ?? []
    return groups.flatMap((group) => group.courses.map((course) => ({ course, level: group.label })))
  }, [draft.faculty])

  function chooseFaculty(faculty: string) {
    setDraft((current) => ({ ...current, faculty, course: '' }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user) return
    setSaving(true)
    setError('')
    const next: StudentClassProfile = {
      fullName: draft.fullName.trim(),
      registrationNumber: draft.registrationNumber.trim().toUpperCase(),
      faculty: draft.faculty,
      course: draft.course,
      year: Number(draft.year),
      semester: Number(draft.semester),
      classRepRequested: draft.classRepRequested,
    }
    try {
      const result = await saveStudentClass(user, next)
      if (result.error) { setError(`Could not save your class: ${result.error}`); return }
      const savedClass = { ...next, classRepVerified: next.classRepRequested }
      setStudentClass(savedClass)
      onClassChange(savedClass)
      setDraft({ ...next, year: String(next.year), semester: String(next.semester) })
      setEditing(false)
      onOpenClass()
    } catch {
      setError('Could not save your class details. Check your connection and try again.')
    } finally { setSaving(false) }
  }

  if (studentClass && !editing && !window.location.hash.includes('edit-profile')) return null

  return <article className={`student-tool-card my-class-card${studentClass && !editing ? ' is-setup' : ''}`}>
    <div className="my-class-heading">
      <span className="student-tool-icon"><GraduationCap size={22} /></span>
      <span className="student-tool-title">{studentClass && !editing ? 'My class' : 'Complete your profile'}</span>
      {studentClass?.classRepVerified && !editing && <span className="my-class-rep-badge"><Users size={12} /> Class rep</span>}
    </div>
    {(!studentClass || editing) && <span className="student-tool-description">Class announcements, shared units and class activities.</span>}
    {loading ? <p className="my-class-status">Loading your class…</p> : studentClass && !editing ? <>
      <button className="my-class-course" type="button" onClick={onOpenClass}>
        <strong>{studentClass.course}</strong>
        <small>{studentClass.faculty}</small>
        <span>Year {studentClass.year}<i /> Semester {studentClass.semester}</span>
        <ChevronRight size={17} />
      </button>
      <div className="my-class-profile-footer">
        <button className="my-class-open" type="button" onClick={onOpenClass}><CalendarDays size={15} /> Open class <ArrowRight size={14} /></button>
        <button className="my-class-edit" type="button" aria-label="Edit class details" onClick={() => { setEditing(true); setError('') }}><Pencil size={14} /><span>Edit</span></button>
      </div>
    </> : !user ? <>
      <span className="student-tool-subfeature"><CalendarDays size={15} /> Timetable</span>
      <button className="my-class-action" type="button" onClick={onSignIn}>Sign in to set up your class <ArrowRight size={15} /></button>
    </> : <>
      <p className="my-class-prompt">Choose your faculty and course to set up your student space.</p>
      <form className="my-class-form" onSubmit={submit}>
        <label>Full name<input required minLength={3} autoComplete="name" value={draft.fullName} onChange={(event) => setDraft((current) => ({ ...current, fullName: event.target.value }))} /></label>
        <label>Faculty<select required value={draft.faculty} onChange={(event) => chooseFaculty(event.target.value)}><option value="">Choose your faculty</option>{CHUKA_FACULTIES.map((faculty) => <option key={faculty} value={faculty}>{faculty}</option>)}</select></label>
        <label>Course<select required value={draft.course} disabled={!draft.faculty} onChange={(event) => setDraft((current) => ({ ...current, course: event.target.value }))}><option value="">{draft.faculty ? 'Choose your course' : 'Choose a faculty first'}</option>{courses.map(({ course, level }) => <option key={`${level}-${course}`} value={course}>{course} · {level}</option>)}</select></label>
        <div className="my-class-select-row">
          <label>Year of study<select required value={draft.year} onChange={(event) => setDraft((current) => ({ ...current, year: event.target.value }))}><option value="">Year</option>{Array.from({ length: 6 }, (_, index) => index + 1).map((year) => <option key={year} value={year}>Year {year}</option>)}</select></label>
          <label>Semester<select required value={draft.semester} onChange={(event) => setDraft((current) => ({ ...current, semester: event.target.value }))}><option value="">Semester</option>{[1, 2].map((semester) => <option key={semester} value={semester}>Semester {semester}</option>)}</select></label>
        </div>
        <label>Registration number<input required minLength={4} placeholder="Enter your registration number" autoComplete="off" value={draft.registrationNumber} onChange={(event) => setDraft((current) => ({ ...current, registrationNumber: event.target.value.toUpperCase() }))} /></label>
        <label className="my-class-rep-choice"><input type="checkbox" checked={draft.classRepRequested} onChange={(event) => setDraft((current) => ({ ...current, classRepRequested: event.target.checked }))} /><span><strong>I’m a class representative</strong><small>Class rep is part of your student account. Selecting this enables representative tools for your class when you save.</small></span></label>
        <div className="my-class-form-actions">
          {studentClass && <button className="my-class-cancel" type="button" onClick={() => { setDraft({ ...studentClass, year: String(studentClass.year), semester: String(studentClass.semester) }); setEditing(false); setError('') }}>Cancel</button>}
          <button className="my-class-action" type="submit" disabled={saving}>{saving ? 'Saving…' : <><Check size={15} /> Save profile</>}</button>
        </div>
      </form>
    </>}
    {error && <p className="my-class-error" role="alert">{error}</p>}
  </article>
}
