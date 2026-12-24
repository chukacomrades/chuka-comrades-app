import { supabase } from './supabase'
import type { StudentClassProfile } from './profile'

export type ClassAttachment = { name: string; data: string }

export function readClassAttachment(file: File | null): Promise<ClassAttachment | null> {
  if (!file || !file.size) return Promise.resolve(null)
  if (file.size > 2 * 1024 * 1024) return Promise.reject(new Error('Choose a file smaller than 2 MB.'))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: file.name, data: String(reader.result) })
    reader.onerror = () => reject(new Error('Could not read the attachment.'))
    reader.readAsDataURL(file)
  })
}

export type ClassScheduleItem = {
  id: string
  title: string
  unit_code: string | null
  unit_name: string | null
  day_of_week: number
  start_time: string
  end_time: string
  venue: string | null
  details: string | null
}

export type ClassEvent = {
  attachment?: ClassAttachment | null
  id: string
  event_type: 'assignment' | 'cat' | 'exam'
  title: string
  unit_code: string | null
  event_at: string
  venue: string | null
  details: string | null
}

export type ClassAnnouncement = {
  attachment?: ClassAttachment | null
  id: string
  title: string
  message: string
  is_pinned: boolean
  created_at: string
  expires_at: string | null
}

function client() {
  if (!supabase) throw new Error('Supabase is not configured. Add the Supabase settings and reload the app.')
  return supabase
}

export async function loadClassSpace(profile: StudentClassProfile) {
  const db = client()
  const [schedule, events, announcements] = await Promise.all([
    db.from('class_schedule').select('id,title,unit_code,unit_name,day_of_week,start_time,end_time,venue,details').eq('is_active', true)
      .eq('faculty', profile.faculty).eq('course', profile.course).eq('year', profile.year).eq('semester', profile.semester).order('day_of_week').order('start_time'),
    db.from('class_events').select('id,event_type,title,unit_code,event_at,venue,details,attachment')
      .eq('faculty', profile.faculty).eq('course', profile.course).eq('year', profile.year).eq('semester', profile.semester)
      .gte('event_at', new Date().toISOString()).order('event_at').limit(60),
    db.from('class_announcements').select('id,title,message,is_pinned,created_at,expires_at,attachment')
      .eq('faculty', profile.faculty).eq('course', profile.course).eq('year', profile.year).eq('semester', profile.semester)
      .order('is_pinned', { ascending: false }).order('created_at', { ascending: false }).limit(30),
  ])
  const firstError = schedule.error ?? events.error ?? announcements.error
  if (firstError) throw new Error(firstError.message)
  const now = Date.now()
  return {
    schedule: (schedule.data ?? []) as ClassScheduleItem[],
    events: (events.data ?? []) as ClassEvent[],
    announcements: ((announcements.data ?? []) as ClassAnnouncement[]).filter((item) => !item.expires_at || new Date(item.expires_at).getTime() > now),
  }
}

type Cohort = Pick<StudentClassProfile, 'faculty' | 'course' | 'year' | 'semester'>

export type ClassRosterMember = { display_name: string | null; registration_number: string | null }

export async function loadClassRoster(profile: Cohort): Promise<ClassRosterMember[]> {
  const { data, error } = await client().from('profiles')
    .select('display_name,registration_number')
    .eq('class_faculty', profile.faculty).eq('class_course', profile.course)
    .eq('class_year', profile.year).eq('class_semester', profile.semester)
    .not('registration_number', 'is', null).order('display_name')
  if (error) throw new Error(error.message)
  return (data ?? []) as ClassRosterMember[]
}

export async function createClassAnnouncement(profile: Cohort, userId: string, title: string, message: string, attachment?: ClassAttachment | null) {
  const { error } = await client().from('class_announcements').insert({ ...profile, created_by: userId, title: title.trim(), message: message.trim(), attachment })
  if (error) throw new Error(error.message)
}

export async function createScheduleItem(profile: Cohort, userId: string, item: Omit<ClassScheduleItem, 'id'>) {
  const { error } = await client().from('class_schedule').insert({ ...profile, ...item, created_by: userId })
  if (error) throw new Error(error.message)
}

export async function createClassEvent(profile: Cohort, userId: string, item: Omit<ClassEvent, 'id'>) {
  const { error } = await client().from('class_events').insert({ ...profile, ...item, created_by: userId })
  if (error) throw new Error(error.message)
}
