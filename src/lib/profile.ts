import type { User } from 'firebase/auth'
import { supabase } from './supabase'

export type SyncResult = { uid: string; ok: boolean; error?: string }

export type StudentClassProfile = {
  fullName: string
  registrationNumber: string
  faculty: string
  course: string
  year: number
  semester: number
  classRepRequested: boolean
  classRepVerified?: boolean
}

export type StudentIdentityProfile = { fullName: string; registrationNumber: string }

/** Creates/updates the signed-in Firebase user's row in Supabase `profiles`. */
export async function syncProfile(user: User): Promise<SyncResult> {
  if (!supabase) return { uid: user.uid, ok: false, error: 'Supabase keys not set' }

  const { error } = await supabase.from('profiles').upsert(
    {
      id: user.uid, // Firebase UID
      email: user.email,
      display_name: user.displayName,
      photo_url: user.photoURL,
      last_seen_at: new Date().toISOString(),
    },
    { onConflict: 'id' },
  )

  return error ? { uid: user.uid, ok: false, error: error.message } : { uid: user.uid, ok: true }
}

export async function getStudentClass(user: User): Promise<{ data: StudentClassProfile | null; error?: string }> {
  if (!supabase) return { data: null, error: 'Supabase is not configured.' }
  const { data, error } = await supabase
    .from('profiles')
    .select('display_name,registration_number,class_faculty,class_course,class_year,class_semester,class_rep_requested,class_rep_verified')
    .eq('id', user.uid)
    .maybeSingle()
  if (error) return { data: null, error: error.message }
  if (!data?.class_faculty || !data.class_course || !data.class_year || !data.class_semester) return { data: null }
  return {
    data: {
      fullName: data.display_name ?? user.displayName ?? '',
      registrationNumber: data.registration_number ?? '',
      faculty: data.class_faculty,
      course: data.class_course,
      year: data.class_year,
      semester: data.class_semester,
      classRepRequested: Boolean(data.class_rep_requested),
      classRepVerified: Boolean(data.class_rep_verified),
    },
  }
}

/** Reads only the signed-in student's own record under student_profiles RLS. */
export async function getStudentIdentity(user: User): Promise<StudentIdentityProfile | null> {
  if (!supabase) return null
  const { data, error } = await supabase.from('student_profiles')
    .select('full_name,registration_number').eq('user_id', user.uid).maybeSingle()
  if (error) {
    // Study Labs also works for students who have not completed the separate Hostel profile.
    console.info('Optional student identity details are not available:', error.message)
    return null
  }
  return data ? { fullName: data.full_name, registrationNumber: data.registration_number } : null
}

export async function saveStudentClass(user: User, studentClass: StudentClassProfile): Promise<{ error?: string }> {
  if (!supabase) return { error: 'Supabase is not configured.' }
  const profile = await syncProfile(user)
  if (!profile.ok) return { error: profile.error ?? 'Could not prepare your profile.' }

  const values = {
    display_name: studentClass.fullName.trim(),
    registration_number: studentClass.registrationNumber.trim().toUpperCase(),
    class_faculty: studentClass.faculty,
    class_course: studentClass.course,
    class_year: studentClass.year,
    class_semester: studentClass.semester,
    class_rep_requested: studentClass.classRepRequested,
  }
  const { data, error } = await supabase.from('profiles').update(values).eq('id', user.uid).select('id').maybeSingle()
  if (error) return { error: error.message }
  if (data) return {}

  const { error: insertError } = await supabase.from('profiles').upsert({ id: user.uid, ...values }, { onConflict: 'id' })
  return insertError ? { error: insertError.message } : {}
}
