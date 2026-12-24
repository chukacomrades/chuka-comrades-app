import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { User } from 'firebase/auth'
import { ArrowLeft, BadgeCheck, Building2, Clock3, GraduationCap, MapPin, ShieldCheck } from 'lucide-react'
import { signInWithPopup, signOut } from 'firebase/auth'
import { supabase } from '../lib/supabase'
import { auth, googleProvider } from '../lib/firebase'
import { markSignedOut } from '../lib/session'
import GoogleSignInButton from '../components/GoogleSignInButton'
import { GoogleMapsLogo } from '../components/BrandLogos'
import LandlordDashboard from '../components/LandlordDashboard'
import StudentAssignedHostelDashboard from '../components/StudentAssignedHostelDashboard'
import './Hostel.css'

type Role = 'student' | 'landlord'
type FileKey = 'studentFront' | 'studentBack' | 'selfie' | 'idFront' | 'idBack' | 'ownership'
type Listing = { id: string; landlord_user_id: string; landlord_phone?: string | null; landlord_whatsapp?: string | null; name: string; area: string; address: string | null; nearby_landmark: string | null; google_maps_url: string | null; provided_items: string | null; rent_inclusions: string | null }
type GroupMedia = { group_id: string; media_type: 'image' | 'video'; storage_path: string }
type AcademicDefaults = { faculty: string; course: string; year: number; semester: number; fullName?: string; registrationNumber?: string }
type StudentHostelBooking = { booking_id: string; room_id: string; hostel_name: string; room_number: string; area: string; booking_status: string; deposit_amount_kes: number; rent_kes: number; rent_period: string; requested_start: string; reservation_expires_at: string | null; created_at: string; is_my_hostel: boolean; mpesa_instructions: string | null; bank_instructions: string | null; cash_instructions: string | null; deposit_report_status: string | null; transaction_message: string | null; reported_at: string | null }

const emptyFiles: Record<FileKey, File | null> = { studentFront: null, studentBack: null, selfie: null, idFront: null, idBack: null, ownership: null }

export default function Hostel({ user, landlordOnly = false, managerMode = false }: { user: User | null; landlordOnly?: boolean; managerMode?: boolean }) {
  if (managerMode) return <ManagerPortal user={user} />
  return <HostelPortal user={user} landlordOnly={landlordOnly} />
}

type ReviewApplication = { user_id: string; full_name: string; phone: string; whatsapp: string; selfie_path: string; id_front_path: string; id_back_path: string; ownership_proof_path: string; verification_status: string; created_at: string; reviewer_note?: string | null }

function ManagerPortal({ user }: { user: User | null }) {
  const [items,setItems]=useState<ReviewApplication[]>([]),[links,setLinks]=useState<Record<string,Record<string,string>>>({}),[filter,setFilter]=useState('pending'),[notes,setNotes]=useState<Record<string,string>>({}),[loading,setLoading]=useState(true),[busy,setBusy]=useState<string|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [section,setSection]=useState<'landlords'|'directory'|'rooms'|'issues'|'payments'>('landlords'),[query,setQuery]=useState(''),[entity,setEntity]=useState('all'),[rows,setRows]=useState<any[]>([]),[responses,setResponses]=useState<Record<string,string>>({}),[proofLinks,setProofLinks]=useState<Record<string,string>>({})
  const keys=['selfie_path','id_front_path','id_back_path','ownership_proof_path'] as const
  const labels:Record<(typeof keys)[number],string>={selfie_path:'Selfie',id_front_path:'ID front',id_back_path:'ID back',ownership_proof_path:'Ownership proof'}
  const refresh=useCallback(async()=>{const client=supabase;if(!client){setError('Supabase is not configured.');setLoading(false);return}setLoading(true);setError('');const {data,error:e}=await client.from('landlord_profiles').select('user_id,full_name,phone,whatsapp,selfie_path,id_front_path,id_back_path,ownership_proof_path,verification_status,created_at,reviewer_note').order('created_at',{ascending:true});if(e){setError(e.message);setLoading(false);return}const apps=(data??[]) as ReviewApplication[];setItems(apps);const signed:Record<string,Record<string,string>>={};await Promise.all(apps.map(async item=>{signed[item.user_id]={};await Promise.all(keys.map(async key=>{const {data:file}=await client.storage.from('landlord-verification').createSignedUrl(item[key],3600);if(file?.signedUrl)signed[item.user_id][key]=file.signedUrl}))}));setLinks(signed);setLoading(false)},[])
  const load=useCallback(async()=>{if(section==='landlords'){await refresh();return}if(!supabase)return;if(section==='directory'&&query.trim().length<2){setRows([]);setLoading(false);return}setLoading(true);setError('');const rpc=section==='directory'?'manager_directory_search':section==='rooms'?'manager_room_assignments':section==='issues'?'manager_issue_queue':'manager_payment_case_queue';const args=section==='directory'?{search_text:query.trim(),entity_filter:entity}:section==='rooms'?{search_text:query.trim()}:{};const {data,error:e}=await supabase.rpc(rpc,args);if(e)setError(e.message);const result=(data??[]) as any[];setRows(result);if(section==='payments'){const signed:Record<string,string>={};await Promise.all(result.filter(row=>row.proof_path).map(async row=>{const {data:file}=await supabase!.storage.from('room-payment-proofs').createSignedUrl(row.proof_path,600);if(file?.signedUrl)signed[row.proof_path]=file.signedUrl}));setProofLinks(signed)}setLoading(false)},[entity,query,refresh,section])
  useEffect(()=>{void load()},[load])
  async function review(item:ReviewApplication,approved:boolean){if(!supabase)return;const note=(notes[item.user_id]??'').trim();if(!approved&&!note){setError('Add a short reason before rejecting an application.');return}setBusy(item.user_id);setError('');const {error:e}=await supabase.from('landlord_profiles').update({verification_status:approved?'approved':'rejected',reviewer_note:approved?null:note,reviewed_at:new Date().toISOString(),reviewed_by:user?.email}).eq('user_id',item.user_id).eq('verification_status','pending');if(e)setError(e.message);else{setNotice(`${item.full_name}'s application ${approved?'approved':'rejected'}.`);await refresh()}setBusy(null)}
  async function action(rpc:string,args:Record<string,unknown>,message:string){if(!supabase)return;const id=String(args.p_issue_id??args.p_case_id);setBusy(id);setError('');const {error:e}=await supabase.rpc(rpc,args);if(e)setError(e.message);else{setNotice(message);setResponses(old=>({...old,[id]:''}));await load()}setBusy(null)}
  async function signOutManager(){if(auth){markSignedOut();await signOut(auth);window.location.hash='#home'}}
  if(!user)return <main className="hs-main"><section className="hs-new-panel"><h2>Sign in to continue</h2><GoogleSignInButton onClick={()=>{if(auth)void signInWithPopup(auth,googleProvider).catch(()=>setError('Sign-in could not be completed.'))}} label="Continue with Chuka Comrades"/></section></main>
  const tabs=[['landlords','Landlord approvals'],['directory','Search directory'],['rooms','Room assignments'],['issues','Student issues'],['payments','Payment cases']] as const
  const filtered=items.filter(item=>filter==='all'||item.verification_status===filter)
  return <div className="hs"><header className="hs-top"><span className="hs-brand"><img src={`${import.meta.env.BASE_URL}hostel-logo.png`} alt=""/><strong>Accommodation officer</strong></span><span className="hs-account">{user.email}</span><button className="hs-btn hs-btn-soft" onClick={()=>void signOutManager()}>Sign out</button></header><main className="hs-main hs-manager"><section className="hs-manager-intro"><span className="hs-kicker dark">CHUKA COMRADES · HOSTEL CONNECT</span><h1>Accommodation officer dashboard</h1><p>Review landlord applications and their submitted documents before approving hostel listing access.</p></section>{!user.emailVerified&&<p className="hs-error">Verify this manager email with Google before using the accommodation desk.</p>}
    <div className="hs-officer-stats"><article><span>Awaiting review</span><strong>{items.filter(item=>item.verification_status==='pending').length}</strong></article><article><span>Approved landlords</span><strong>{items.filter(item=>item.verification_status==='approved').length}</strong></article><article><span>Needs updates</span><strong>{items.filter(item=>item.verification_status==='rejected').length}</strong></article></div><nav className="hs-manager-nav">{tabs.map(([id,label])=><button key={id} className={section===id?'selected':''} onClick={()=>{setSection(id);setRows([]);setError('')}}>{label}</button>)}</nav>
    {section==='landlords'?<nav className="hs-manager-filters">{['pending','approved','rejected','all'].map(status=><button className={filter===status?'selected':''} key={status} onClick={()=>setFilter(status)}>{status==='all'?'All applications':status[0].toUpperCase()+status.slice(1)}</button>)}<button className="hs-btn hs-btn-soft" onClick={()=>void load()}>Refresh</button></nav>:<div className="hs-manager-tools"><input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')void load()}} placeholder={section==='directory'?'Search name, registration number, phone or hostel…':section==='rooms'?'Search student, room, hostel or landlord…':'Search loaded records…'}/>{section==='directory'&&<select value={entity} onChange={e=>setEntity(e.target.value)}><option value="all">All records</option><option value="student">Students</option><option value="landlord">Landlords</option><option value="hostel">Hostels</option></select>}<button className="hs-btn hs-btn-green" onClick={()=>void load()}>Search / refresh</button></div>}
    {error&&<p className="hs-error" role="alert">{error}</p>}{notice&&<p className="hs-ok" role="status">{notice}</p>}
    {loading?<p className="hs-empty">Loading records…</p>:section==='landlords'?filtered.length===0?<section className="hs-new-panel"><h2>No {filter==='all'?'':filter} applications</h2><p>New landlord submissions will appear here.</p></section>:<div className="hs-manager-list">{filtered.map(item=><article className="hs-new-panel hs-review-card" key={item.user_id}><div className="hs-review-head"><div><span className={`hs-review-status ${item.verification_status}`}>{item.verification_status}</span><h2>{item.full_name}</h2><p>Submitted {new Date(item.created_at).toLocaleString()}</p></div><div><strong>{item.phone}</strong><span>{item.whatsapp}</span></div></div><div className="hs-review-files">{keys.map(key=><a key={key} href={links[item.user_id]?.[key]} target="_blank" rel="noreferrer" aria-disabled={!links[item.user_id]?.[key]}>{labels[key]} ↗</a>)}</div>{item.verification_status==='pending'?<><label className="hs-review-note">Review note <span>(required to reject)</span><textarea rows={2} value={notes[item.user_id]??''} onChange={e=>setNotes(old=>({...old,[item.user_id]:e.target.value}))}/></label><div className="hs-review-actions"><button className="hs-btn hs-btn-green" disabled={busy===item.user_id||!user.emailVerified} onClick={()=>void review(item,true)}>Approve landlord</button><button className="hs-btn hs-btn-danger" disabled={busy===item.user_id||!user.emailVerified} onClick={()=>void review(item,false)}>Reject application</button></div></>:item.reviewer_note&&<p className="hs-review-noteout">Review note: {item.reviewer_note}</p>}</article>)}</div>:rows.length===0?<section className="hs-new-panel"><h2>{section==='directory'?'Search students, landlords and hostels':'No records to show'}</h2><p>{section==='issues'?'Manager-directed and seven-day escalated student issues appear here.':section==='payments'?'Payment cases raised for manager review appear here.':section==='rooms'?'Current room invitations and student assignments appear here.':'Enter at least two characters to search the directory.'}</p></section>:<div className="hs-manager-list">{rows.map((row:any,index:number)=>{const id=String(row.issue_id??row.case_id??row.assignment_id??row.entity_id??index);if(query.trim()&&section!=='directory'&&!Object.values(row).join(' ').toLowerCase().includes(query.trim().toLowerCase()))return null;if(section==='directory')return <article className="hs-new-panel hs-manager-record" key={id}><span className="hs-review-status">{row.entity_type}{row.status?` · ${row.status}`:''}</span><h2>{row.display_name}</h2><p>{row.summary||row.identifier||''}</p><p>{row.email||'Email unavailable'} · {row.phone||'No phone'}{row.whatsapp?` · WhatsApp ${row.whatsapp}`:''}</p>{row.area&&<p>{row.area}{row.google_maps_url?` · ${row.google_maps_url}`:''}</p>}</article>;if(section==='rooms')return <article className="hs-new-panel hs-manager-record" key={id}><span className={`hs-review-status ${row.assignment_status}`}>{row.assignment_status}</span><h2>{row.student_name} · {row.registration_number}</h2><p>{row.hostel_name} · {row.area} · Room {row.room_number}</p><p>Student: {row.student_phone} · WhatsApp {row.student_whatsapp}</p><p>Landlord: {row.landlord_name} · {row.landlord_phone} · Move-in {row.start_date||'not recorded'}</p></article>;if(section==='issues')return <article className="hs-new-panel hs-manager-record" key={id}><span className={`hs-review-status ${row.status}`}>{row.status} · {row.category}</span><h2>{row.title}</h2><p>{row.hostel_name} · Room {row.room_number} · {row.student_name} ({row.registration_number})</p><p>{row.description}</p><p>Landlord: {row.landlord_name} · {row.target==='officer'?'Direct to manager':'Escalated'}</p><label className="hs-review-note">Response to student<textarea rows={2} value={responses[id]??''} onChange={e=>setResponses(old=>({...old,[id]:e.target.value}))}/></label><div className="hs-review-actions"><button className="hs-btn hs-btn-green" disabled={busy===id||!user.emailVerified} onClick={()=>void action('manager_reply_hostel_issue',{p_issue_id:row.issue_id,p_message:responses[id]??'',p_resolve:false},'Response sent to student.')}>Send response</button><button className="hs-btn hs-btn-soft" disabled={busy===id||!user.emailVerified} onClick={()=>void action('manager_reply_hostel_issue',{p_issue_id:row.issue_id,p_message:responses[id]??'',p_resolve:true},'Issue resolved.')}>Resolve issue</button></div></article>;return <article className="hs-new-panel hs-manager-record" key={id}><span className={`hs-review-status ${row.case_status}`}>{row.case_status} · {row.source_type}</span><h2>{row.student_name} · KSh {Number(row.amount_kes).toLocaleString()}</h2><p>{row.hostel_name} · Room {row.room_number} · {row.charge_label}</p><p>{row.registration_number} · Landlord: {row.landlord_name}</p><p>{row.student_note}</p><p>{row.payment_method||'No method'} · Ref {row.payment_reference||'—'} · {row.source_status||'unknown'}</p>{row.proof_path&&(proofLinks[row.proof_path]?<a href={proofLinks[row.proof_path]} target="_blank" rel="noreferrer">View payment receipt ↗</a>:<p>Receipt could not be opened.</p>)}<label className="hs-review-note">Manager response<textarea rows={2} value={responses[id]??row.manager_response??''} onChange={e=>setResponses(old=>({...old,[id]:e.target.value}))}/></label><div className="hs-review-actions"><button className="hs-btn hs-btn-green" disabled={busy===id||!user.emailVerified} onClick={()=>void action('manager_update_payment_case',{p_case_id:row.case_id,p_status:'in_review',p_response:responses[id]??''},'Payment case updated.')}>Mark in review</button><button className="hs-btn hs-btn-soft" disabled={busy===id||!user.emailVerified} onClick={()=>void action('manager_update_payment_case',{p_case_id:row.case_id,p_status:'resolved',p_response:responses[id]??''},'Payment case resolved.')}>Resolve case</button></div></article>})}</div>}
  </main></div>
}function HostelPortal({ user, landlordOnly = false }: { user: User | null; landlordOnly?: boolean }) {
  const [role, setRole] = useState<Role>(landlordOnly ? 'landlord' : 'student')
  const [claimedRole, setClaimedRole] = useState<Role | null>(null)
  const [hasStudentData, setHasStudentData] = useState(false)
  const [profile, setProfile] = useState<Record<string, any> | null>(null)
  const [academic, setAcademic] = useState<AcademicDefaults | null>(null)
  const [trial, setTrial] = useState<{ trial_ends_at: string; paid_until: string | null; has_access: boolean; access_type: string } | null>(null)
  const [listings, setListings] = useState<Listing[]>([])
  const [rooms, setRooms] = useState<Record<string, any[]>>({})
  const [roomResidents, setRoomResidents] = useState<Record<string, { student_name: string; registration_number: string }[]>>({})
  const [studentBookings, setStudentBookings] = useState<StudentHostelBooking[]>([])
  const [studentHostelTab, setStudentHostelTab] = useState<'browse' | 'my'>('browse')
  const [depositMethod, setDepositMethod] = useState<Record<string, string>>({})
  const [depositMessage, setDepositMessage] = useState<Record<string, string>>({})
  const [roomGroupMedia, setRoomGroupMedia] = useState<Record<string, GroupMedia[]>>({})
  const [roomGroupItems, setRoomGroupItems] = useState<Record<string, string>>({})
  const [fullScreenRoomImage, setFullScreenRoomImage] = useState<{ url: string; alt: string } | null>(null)
  const [bookingTarget, setBookingTarget] = useState<{ roomId: string; roomNumber: string; hostelName: string; capacity: number; mode: 'visit' | 'book' } | null>(null)
  const [bookingBusy, setBookingBusy] = useState(false)
  const [files, setFiles] = useState(emptyFiles)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refresh = useCallback(async () => {
    if (!supabase) { setError('Supabase is not configured. Add the Supabase URL and anon key.'); setLoading(false); return }
    setLoading(true); setError('')
    try {
      if (user) {
        const { data: roleRow, error: roleError } = await supabase.from('hostel_account_roles').select('account_role').eq('user_id', user.uid).maybeSingle()
        if (roleError) throw roleError
        if (roleRow?.account_role === 'student' || roleRow?.account_role === 'landlord') { setClaimedRole(roleRow.account_role); setRole(roleRow.account_role) }
        if (role === 'student') {
          const { data: classData } = await supabase.from('profiles').select('class_faculty,class_course,class_year,class_semester,display_name,registration_number').eq('id', user.uid).maybeSingle()
          if (classData) {
            setAcademic({ faculty: classData.class_faculty ?? '', course: classData.class_course ?? '', year: classData.class_year ?? 1, semester: classData.class_semester ?? 1, fullName: classData.display_name ?? user.displayName ?? '', registrationNumber: classData.registration_number ?? '' })
            if (classData.class_faculty && classData.class_course) setHasStudentData(true)
          }
        }
        const table = role === 'student' ? 'student_profiles' : 'landlord_profiles'
        const { data, error: profileError } = await supabase.from(table).select('*').eq('user_id', user.uid).maybeSingle()
        if (profileError) throw profileError
        setProfile(data)
        if (role === 'student' && data) setHasStudentData(true)
        if (role === 'student' && data) {
          const { data: access, error: accessError } = await supabase.rpc('student_subscription_status')
          if (accessError) throw accessError
          setTrial((access?.[0] ?? null) as typeof trial)
          const { data: bookings, error: bookingError } = await supabase.rpc('student_hostel_bookings')
          if (bookingError) throw bookingError
          const { data: paymentDetails, error: paymentDetailsError } = await supabase.rpc('student_booking_payment_details')
          if (paymentDetailsError) throw paymentDetailsError
          const detailsByBooking = new Map((paymentDetails ?? []).map((row: any) => [row.booking_id, row]))
          setStudentBookings(((bookings ?? []) as StudentHostelBooking[]).map((booking) => ({ ...booking, ...(detailsByBooking.get(booking.booking_id) ?? {}) })))
        } else setTrial(null)
      } else setProfile(null)
      const { data: rows, error: listingError } = await supabase.from('hostel_listings').select('id,landlord_user_id,name,area,address,nearby_landmark,google_maps_url,provided_items,rent_inclusions').eq('listing_status', 'approved').order('created_at', { ascending: false })
      if (listingError) throw listingError
      const list = (rows ?? []) as Listing[]
      if (list.length) {
        const { data: landlordRows, error: landlordError } = await supabase.rpc('public_hostel_landlord_contacts', { p_hostel_ids: list.map((item) => item.id) })
        if (landlordError) throw landlordError
        const contacts = new Map<string, { phone: string | null; whatsapp: string | null }>((landlordRows ?? []).map((row: any) => [String(row.hostel_id), { phone: row.phone ?? null, whatsapp: row.whatsapp ?? null }]))
        list.forEach((item) => { const contact = contacts.get(item.id); item.landlord_phone = contact?.phone ?? null; item.landlord_whatsapp = contact?.whatsapp ?? null })
      }
      setListings(list)
      if (list.length) {
        const { data: roomRows, error: roomError } = await supabase.from('hostel_rooms').select('id,hostel_id,room_group_id,room_number,room_type,deposit_kes,rent_kes,rent_period,sharing_capacity,availability_status').in('hostel_id', list.map((item) => item.id))
        if (roomError) throw roomError
        const physicalRooms = roomRows ?? []
        setRooms(physicalRooms.reduce((byHostel: Record<string, any[]>, room: any) => { (byHostel[room.hostel_id] ??= []).push(room); return byHostel }, {}))
        const { data: residentRows, error: residentError } = await supabase.rpc('public_hostel_room_residents', { p_hostel_ids: list.map((item) => item.id) })
        if (residentError) throw residentError
        setRoomResidents((residentRows ?? []).reduce((byRoom: Record<string, { student_name: string; registration_number: string }[]>, resident: any) => { (byRoom[resident.room_id] ??= []).push({ student_name: resident.student_name, registration_number: resident.registration_number }); return byRoom }, {}))
        const groupIds = [...new Set(physicalRooms.map((room: any) => room.room_group_id).filter(Boolean))]
        if (groupIds.length) {
          const [{ data: mediaRows, error: mediaError }, { data: groupRows, error: groupsError }] = await Promise.all([
            supabase.from('hostel_room_group_media').select('group_id,media_type,storage_path').in('group_id', groupIds).order('created_at'),
            supabase.from('hostel_room_groups').select('id,provided_items').in('id', groupIds),
          ])
          if (mediaError) throw mediaError
          if (groupsError) throw groupsError
          setRoomGroupMedia((mediaRows ?? []).reduce((byGroup: Record<string, GroupMedia[]>, media: any) => { (byGroup[media.group_id] ??= []).push(media); return byGroup }, {}))
          setRoomGroupItems((groupRows ?? []).reduce((byGroup: Record<string, string>, group: any) => { byGroup[group.id] = group.provided_items ?? ''; return byGroup }, {}))
        } else { setRoomGroupMedia({}); setRoomGroupItems({}) }
      }
    } catch (e) { setError(e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e || 'Could not load hostel data.')) }
    finally { setLoading(false) }
  }, [user, role])

  useEffect(() => { void refresh() }, [refresh])

  async function upload(file: File, bucket: string, uid: string, key: string) {
    const extension = file.name.split('.').pop()?.toLowerCase() || 'jpg'
    const path = `${uid}/${key}-${crypto.randomUUID()}.${extension}`
    const { error: uploadError } = await supabase!.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false })
    if (uploadError) throw uploadError
    return path
  }

  async function submitStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!supabase || !user) return
    if (!academic?.fullName || !academic.registrationNumber || !academic.course) { setError('Complete your student profile on Home first.'); return }
    const form = new FormData(event.currentTarget); setBusy(true); setError(''); setNotice('')
    try {
      const { error: roleError } = await supabase.rpc('hostel_claim_account_role', { p_role: 'student' })
      if (roleError) throw roleError
      setClaimedRole('student')
      const { error: saveError } = await supabase.from('student_profiles').upsert({ user_id: user.uid, full_name: String(form.get('fullName')).trim(), registration_number: String(form.get('registrationNumber')).trim().toUpperCase(), faculty: String(form.get('faculty')), course: String(form.get('course')).trim(), year_of_study: Number(form.get('year')), semester: Number(form.get('semester')), phone: String(form.get('phone')).trim(), whatsapp: String(form.get('whatsapp')).trim(), subscription_plan: 'semester', rules_accepted_at: new Date().toISOString() }, { onConflict: 'user_id' })
      if (saveError) throw saveError
      setFiles(emptyFiles); setNotice('Semester plan selected. Continue to payment to activate paid access.'); await refresh()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save your student profile.') }
    finally { setBusy(false) }
  }

  async function submitLandlord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!supabase || !user) return
    if (!files.selfie || !files.idFront || !files.idBack || !files.ownership) { setError('Upload your selfie, both sides of your ID, and proof of ownership.'); return }
    const form = new FormData(event.currentTarget); setBusy(true); setError(''); setNotice('')
    try {
      const { error: roleError } = await supabase.rpc('hostel_claim_account_role', { p_role: 'landlord' })
      if (roleError) throw roleError
      setClaimedRole('landlord')
      const [selfie, front, back, proof] = await Promise.all([
        upload(files.selfie, 'landlord-verification', user.uid, 'selfie'), upload(files.idFront, 'landlord-verification', user.uid, 'id-front'), upload(files.idBack, 'landlord-verification', user.uid, 'id-back'), upload(files.ownership, 'landlord-verification', user.uid, 'ownership-proof'),
      ])
      const { error: saveError } = await supabase.from('landlord_profiles').upsert({ user_id: user.uid, full_name: String(form.get('fullName')).trim(), phone: String(form.get('phone')).trim(), whatsapp: String(form.get('whatsapp')).trim(), selfie_path: selfie, id_front_path: front, id_back_path: back, ownership_proof_path: proof, terms_accepted_at: new Date().toISOString() }, { onConflict: 'user_id' })
      if (saveError) throw saveError
      setFiles(emptyFiles); setNotice('Application submitted. Your documents are waiting for manager review.'); await refresh()
      window.dispatchEvent(new Event('hostel-role-updated'))
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not submit your landlord application.') }
    finally { setBusy(false) }
  }

  async function startSubscription() {
    if (!supabase) return
    setBusy(true); setError('')
    try {
      const { data, error: paymentError } = await supabase.functions.invoke('start-student-subscription', { body: { plan: 'semester' } })
      if (paymentError) throw paymentError
      if (data?.authorization_url) window.location.assign(data.authorization_url)
      else if (data?.redirect_url) window.location.assign(data.redirect_url)
      else throw new Error(data?.error || 'The payment service did not return a checkout link.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not start subscription payment.') }
    finally { setBusy(false) }
  }

  async function submitRoomRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || !user || !profile || role !== 'student' || !bookingTarget) { setError('Sign in and complete your student profile before requesting a room.'); return }
    if (trial?.has_access !== true) { setBookingTarget(null); if (trial?.has_access === false) void startSubscription(); else setError('Checking your hostel access. Please try again in a moment.'); return }
    const form = new FormData(event.currentTarget)
    setBookingBusy(true); setError(''); setNotice('')
    let requestError
    if (bookingTarget.mode === 'visit') {
      const { error } = await supabase.rpc('student_request_room_visit', { p_room_id: bookingTarget.roomId, p_visit_date: String(form.get('moveIn')), p_message: String(form.get('message') ?? '').trim() || null })
      requestError = error
    } else {
      const groupSize = Number(form.get('occupants'))
      const registrations = String(form.get('otherRegistrations') ?? '').split(/[\n,;]+/).map((value) => value.trim()).filter(Boolean)
      if (registrations.length !== groupSize - 1) { setBookingBusy(false); setError('Enter one registration number for every other student in the room. Do not include your own.'); return }
      const { error } = await supabase.rpc('student_request_whole_room_group', { p_room_id: bookingTarget.roomId, p_occupants_count: groupSize, p_requested_start: String(form.get('moveIn')), p_message: String(form.get('message') ?? '').trim() || null, p_registration_numbers: registrations })
      requestError = error
    }
    if (requestError) setError(requestError.message)
    else { setNotice(bookingTarget.mode === 'visit' ? `Your visit request for ${bookingTarget.hostelName} · ${bookingTarget.roomNumber} was sent. This does not reserve the room.` : `Your booking request for ${bookingTarget.hostelName} · ${bookingTarget.roomNumber} was sent. It will show as pending until the landlord approves it; after deposit confirmation it becomes your hostel.`); setBookingTarget(null); if (bookingTarget.mode === 'book') { setStudentHostelTab('my'); await refresh() } }
    setBookingBusy(false)
  }

  async function submitBookingTransaction(event: FormEvent<HTMLFormElement>, booking: StudentHostelBooking) {
    event.preventDefault()
    if (!supabase) return
    const method = depositMethod[booking.booking_id] || 'mpesa'
    const transaction = (depositMessage[booking.booking_id] || '').trim()
    setBusy(true); setError(''); setNotice('')
    const { error: submitError } = await supabase.rpc('student_submit_booking_transaction', { p_booking_id: booking.booking_id, p_method: method, p_transaction_message: transaction })
    if (submitError) setError(submitError.message)
    else { setNotice('Your deposit transaction message was sent to the landlord for confirmation. The room becomes your hostel after the landlord confirms it.'); setDepositMessage((old) => ({ ...old, [booking.booking_id]: '' })); await refresh() }
    setBusy(false)
  }

  async function handleSignOut() {
    if (!auth) return
    markSignedOut()
    await signOut(auth)
    window.location.hash = '#home'
  }

  function fileField(key: FileKey, label: string, accept = 'image/*,.pdf') {
    return <label className="hs-new-file" key={key}>{label}<input type="file" accept={accept} onChange={(e) => setFiles((old) => ({ ...old, [key]: e.target.files?.[0] ?? null }))} />{files[key] && <small>{files[key]!.name}</small>}</label>
  }

  if (user && profile && role === 'landlord' && profile.verification_status === 'approved') return <LandlordDashboard user={user} fullName={String(profile.full_name ?? '')} onSignOut={handleSignOut} />

  return <div className="hs">
    <header className="hs-top">{!landlordOnly && <a className="hs-back" href={user ? '#/my-class' : '#home'}><ArrowLeft size={16} /> Chuka Comrades</a>}<span className="hs-brand"><img src={`${import.meta.env.BASE_URL}hostel-logo.png`} alt="" /><strong>{landlordOnly ? 'Landlord portal' : 'Hostel Connect'}</strong></span><span className="hs-account">{user?.displayName || user?.email || 'Sign in required'}</span>{landlordOnly && <button className="hs-btn hs-btn-soft" onClick={() => void handleSignOut()}>Sign out</button>}</header>
    <main className="hs-main hs-new">
      {!landlordOnly && <section className="hs-hero" style={{ '--hostel-bg': `url(${import.meta.env.BASE_URL}hostel-bg.jpeg)` } as React.CSSProperties}><span className="hs-kicker">CHUKA COMRADES · OFF-CAMPUS ACCOMMODATION</span><h1>Find a place to feel at home.</h1><p>Browse approved rooms, keep your hostel details together, and get support during your stay.</p></section>}
      {user && loading ? <section className="student-loading-panel" role="status" aria-label="Loading Hostel"><span /><span /><span /></section> : !user ? <section className="hs-new-panel"><h2>Sign in to continue</h2><p>Use your existing Chuka Comrades account to set up your student or landlord profile.</p><GoogleSignInButton onClick={() => { if (auth) void signInWithPopup(auth, googleProvider).catch(() => setError('Sign-in could not be completed. Please try again.')) }} label="Continue with Chuka Comrades" /></section> : <>
        {!profile && <section className="hs-new-panel">{!hasStudentData && !claimedRole && !landlordOnly && <div className="hs-new-role"><button type="button" className={role === 'student' ? 'selected' : ''} onClick={() => setRole('student')}><GraduationCap /> Student</button><button type="button" className={role === 'landlord' ? 'selected' : ''} onClick={() => setRole('landlord')}><Building2 /> Landlord</button></div>}
          {role === 'student' ? <><h2>Set up Hostel access</h2><p>Use your saved student details and select the semester plan.</p>
          {!academic?.fullName || !academic.registrationNumber || !academic.course ? <p>Complete your student profile on <a href="#/my-class">Class home</a> first.</p> :
          <form className="hs-new-form" onSubmit={(e) => void submitStudent(e)}>
            <p><strong>{academic.fullName}</strong> · {academic.registrationNumber}</p>
            <input type="hidden" name="fullName" value={academic.fullName} />
            <input type="hidden" name="registrationNumber" value={academic.registrationNumber} />
            <input type="hidden" name="faculty" value={academic.faculty} />
            <input type="hidden" name="course" value={academic.course} />
            <input type="hidden" name="year" value={academic.year} />
            <input type="hidden" name="semester" value={academic.semester} />
            <label>Phone number<input name="phone" type="tel" autoComplete="tel" required placeholder="0712 345 678" /></label>
            <label>WhatsApp number<input name="whatsapp" type="tel" required placeholder="0712 345 678" /></label>
            <label className="hs-new-consent"><input type="checkbox" required /> I accept the Hostel plan of KSh 500 per semester.</label>
            <button className="hs-btn hs-btn-green" disabled={busy}>{busy ? 'Saving…' : 'Save semester plan'}</button>
          </form>}</> : <><h2>Apply as a landlord</h2><p>Submit your details for accommodation manager verification. Listing tools unlock after approval.</p><form className="hs-new-form" onSubmit={(e) => void submitLandlord(e)}><label>Full name<input name="fullName" defaultValue={user.displayName ?? ''} required /></label><label>Phone number<input name="phone" type="tel" required /></label><label>WhatsApp number<input name="whatsapp" type="tel" required /></label>{fileField('selfie','Selfie')}{fileField('idFront','National ID front')}{fileField('idBack','National ID back')}{fileField('ownership','Proof of ownership')}<button className="hs-btn hs-btn-green" disabled={busy}>{busy ? 'Submitting…' : 'Submit for manager review'}</button></form><p className="hs-new-note"><ShieldCheck size={15} /> Documents are stored in your private verification folder.</p></>}</section>}
        {profile && role === 'student' && <><section className="hs-new-panel hs-student-details">
          {user.photoURL ? <img className="hs-student-avatar" src={user.photoURL} alt="Student profile" /> : <span className="hs-student-avatar" aria-label="Student profile image">{String(profile.full_name ?? user.displayName ?? 'S').charAt(0).toUpperCase()}</span>}
        </section>
        {trial?.has_access === false && <div className="hs-student-subscribe"><span>Activate your semester hostel access.</span><button className="hs-btn hs-btn-green" onClick={() => void startSubscription()} disabled={busy}>{busy ? 'Opening…' : 'Subscribe with Pesapal'}</button></div>}
        <nav className="hs-new-tabs"><button className={studentHostelTab === 'browse' ? 'selected' : ''} onClick={() => setStudentHostelTab('browse')}>Browse hostels</button><button className={studentHostelTab === 'my' ? 'selected' : ''} onClick={() => setStudentHostelTab('my')}>My hostel{studentBookings.some((booking) => booking.is_my_hostel) ? ' · Active' : ''}</button></nav></>}
        {profile && role === 'landlord' && <section className="hs-new-panel hs-new-welcome">{profile.verification_status === 'approved' ? <><BadgeCheck /><div><h2>Landlord profile approved</h2><p>Your landlord tools are ready.</p></div></> : <><Clock3 /><div><h2>Application {profile.verification_status === 'rejected' ? 'needs updates' : 'under review'}</h2><p>The accommodation manager will review your identity and ownership documents.</p></div></>}</section>}
      </>}
      {error && <p className="hs-error" role="alert">{error}</p>}{notice && <p className="hs-ok" role="status">{notice}</p>}
      {!landlordOnly && (!profile || role !== 'student' || studentHostelTab === 'browse') && <section className="hs-directory-section"><div className="hs-new-heading"><MapPin /><h2>Browse approved hostels</h2></div>{loading ? <p className="hs-empty">Loading approved hostels…</p> : listings.length === 0 ? <p className="hs-empty">No approved hostel listings are available yet.</p> : <div className="hs-grid">{listings.map((item) => {
        const hostelRooms = rooms[item.id] ?? []
        const roomTypeGroups = [...new Set(hostelRooms.map((room) => room.room_type))]
        return <article className="hs-card" key={item.id}><header className="hs-card-header"><div className="hs-card-title"><span className="hs-card-area">{item.area}</span><h3>{item.name}</h3><p>{item.nearby_landmark || item.area}{item.nearby_landmark && item.address ? ` · ${item.address}` : ''}</p></div>{item.google_maps_url && <a className="hs-map-icon-link" href={item.google_maps_url} target="_blank" rel="noreferrer" aria-label={`Open ${item.name} in Google Maps`} title="Open in Google Maps"><GoogleMapsLogo size={30} /></a>}</header><div className="hs-card-body">
          {roomTypeGroups.map((type) => {
            const typeRooms = hostelRooms.filter((room) => room.room_type === type)
            const groupId = typeRooms.find((room) => room.room_group_id)?.room_group_id as string | undefined
            const sharedMedia = groupId ? roomGroupMedia[groupId] ?? [] : []
            const availableCount = typeRooms.filter((room) => room.availability_status === 'available' || !room.availability_status).length
            return <section className="hs-room-type-card" key={type}><header className="hs-room-type-heading"><div><span className="hs-room-type-label">ROOM TYPE</span><strong>{type}</strong></div><span className={`hs-room-availability ${availableCount ? 'available' : 'full'}`}>{availableCount} available <i /> {typeRooms.length} total</span></header>
              {sharedMedia.length > 0 && <div className="hs-room-gallery">{sharedMedia.map((media, index) => {
                const { data: file } = supabase!.storage.from('hostel-listings').getPublicUrl(media.storage_path)
                return media.media_type === 'video' ? <video className={index === 0 ? 'featured' : ''} key={media.storage_path} src={file.publicUrl} controls playsInline preload="metadata" aria-label={`${item.name} ${type} walkthrough`} /> : <button className={`hs-room-image-open${index === 0 ? ' featured' : ''}`} key={media.storage_path} type="button" onClick={() => setFullScreenRoomImage({ url: file.publicUrl, alt: `${item.name} ${type} room photo ${index + 1}` })} aria-label="View room photo full screen"><img className={index === 0 ? 'featured' : ''} src={file.publicUrl} alt={`${item.name} ${type} room photo ${index + 1}`} loading="lazy" /></button>
              })}</div>}
              <div className="hs-room-unit-list">{typeRooms.map((room) => { const isAvailable = room.availability_status === 'available' || !room.availability_status; const phone = (item.landlord_phone || '').replace(/[^+\d]/g, ''); const whatsapp = (item.landlord_whatsapp || item.landlord_phone || '').replace(/\D/g, '').replace(/^0/, '254'); const openRequest = (mode: 'visit' | 'book') => { setError(''); if (!user || !profile || role !== 'student') { setError('Sign in and complete your student profile before requesting.'); return } if (trial?.has_access === false) { void startSubscription(); return } if (!trial?.has_access) { setError('Checking your hostel access. Please try again in a moment.'); return } setBookingTarget({ roomId: room.id, roomNumber: room.room_number, hostelName: item.name, capacity: Number(room.sharing_capacity) || 1, mode }) }; return <article className="hs-room-unit-row" key={room.id}><div className="hs-room-unit-top"><div><span className="hs-room-caption">ROOM NUMBER</span><b>{room.room_number}</b></div><span className={`hs-room-state ${isAvailable ? 'available' : 'unavailable'}`}>{isAvailable ? 'Available' : room.availability_status === 'reserved' ? 'Deposit pending' : room.availability_status === 'occupied' ? 'Booked' : 'Unavailable'}</span></div><div className="hs-room-price-row"><strong className="hs-room-rent">KSh {Number(room.rent_kes).toLocaleString('en-KE')}<small>/{room.rent_period === 'monthly' ? 'month' : 'semester'}</small></strong><span className="hs-room-deposit">Deposit <b>KSh {Number(room.deposit_kes).toLocaleString('en-KE')}</b></span></div><div className="hs-room-capacity">Room capacity <b>{room.sharing_capacity} {room.sharing_capacity === 1 ? 'person' : 'people'}</b></div>{roomResidents[room.id]?.length ? <div className="hs-room-resident-list"><span>BOOKED BY</span>{roomResidents[room.id].map((resident) => <b key={resident.registration_number}>{resident.student_name} · {resident.registration_number}</b>)}</div> : room.availability_status === 'reserved' && <div className="hs-room-resident-list pending"><span>BOOKING</span><b>Deposit awaiting landlord confirmation</b></div>}<div className="hs-room-actions">{<button className="hs-room-request-button" type="button" onClick={() => openRequest('visit')}>Request a visit</button>}{isAvailable && <button className="hs-room-book-button" type="button" onClick={() => openRequest('book')}>Book this room</button>}{phone && <a className="hs-landlord-call" href={`tel:${phone}`} aria-label={`Call landlord on ${item.landlord_phone}`}><img src={`${import.meta.env.BASE_URL}truecaller.jfif`} alt="" />Call landlord</a>}{whatsapp && <a className="hs-landlord-whatsapp" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer" aria-label="Chat with landlord on WhatsApp"><img src={`${import.meta.env.BASE_URL}whatsapp-logo.png`} alt="" />WhatsApp</a>}</div></article> })}</div>
              {(groupId && roomGroupItems[groupId] || typeRooms[0]?.provided_items || item.provided_items) && <div className="hs-provided"><span>PROVIDED</span><p>{groupId && roomGroupItems[groupId] || typeRooms[0]?.provided_items || item.provided_items}</p></div>}
            </section>
                })}
        </div></article>
      })}</div>}</section>}
      {!landlordOnly && profile && role === 'student' && studentHostelTab === 'my' && <><StudentAssignedHostelDashboard userId={user!.uid} onFindHostel={() => setStudentHostelTab('browse')}/><div className="hs-my-booking-heading"><button type="button" className="hs-btn hs-btn-green" onClick={() => setStudentHostelTab('browse')}>Browse hostels</button></div><section className="hs-directory-section hs-my-hostel-section"><div className="hs-new-heading"><Building2 /><h2>Booking requests</h2></div>{loading ? <p className="hs-empty">Loading your room requests…</p> : studentBookings.length === 0 ? <div className="hs-new-panel"><p>No booking requests yet. Browse available hostels to find a room.</p><button type="button" className="hs-btn hs-btn-green" onClick={() => { setStudentHostelTab('browse'); setError('') }}>Find a room</button></div> : <div className="hs-my-bookings">{studentBookings.map((booking) => <article className="hs-new-panel hs-my-booking-card" key={booking.booking_id}><div className="hs-my-booking-heading"><div><span className={`hs-review-status ${booking.is_my_hostel ? 'approved' : booking.booking_status}`}>{booking.is_my_hostel ? 'MY HOSTEL' : booking.booking_status.replaceAll('_', ' ')}</span><h3>{booking.hostel_name} · Room {booking.room_number}</h3><p>{booking.area} · Move-in {new Date(`${booking.requested_start}T00:00:00`).toLocaleDateString('en-KE')}</p></div><strong>KSh {booking.rent_kes.toLocaleString('en-KE')} / {booking.rent_period === 'monthly' ? 'month' : 'semester'}</strong></div>{booking.booking_status === 'requested' && <p className="hs-my-booking-note">Pending landlord approval.</p>}{booking.booking_status === 'awaiting_deposit' && <><p className="hs-my-booking-note">Landlord approved. Pay the deposit directly, then paste the transaction message here.</p>{booking.deposit_report_status === 'pending' ? <p>Transaction sent · awaiting landlord confirmation</p> : <form className="hs-deposit-report-form" onSubmit={e=>void submitBookingTransaction(e,booking)}><label>Payment method<select value={depositMethod[booking.booking_id]||'mpesa'} onChange={e=>setDepositMethod(o=>({...o,[booking.booking_id]:e.target.value}))}><option value="mpesa">M-Pesa</option><option value="bank">Bank transfer</option><option value="cash">Cash</option></select></label><label>Transaction message<textarea required minLength={3} maxLength={1200} value={depositMessage[booking.booking_id]||''} onChange={e=>setDepositMessage(o=>({...o,[booking.booking_id]:e.target.value}))}/></label><button className="hs-btn hs-btn-green" disabled={busy}>Send transaction to landlord</button></form>}</>}{booking.is_my_hostel && <p className="hs-my-booking-note confirmed">Deposit confirmed and room assigned.</p>}</article>)}</div>}</section></>}
      {bookingTarget && <div className="hs-booking-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setBookingTarget(null) }}><section className="hs-booking-dialog" role="dialog" aria-modal="true" aria-labelledby="hs-booking-title"><button className="hs-booking-close" type="button" onClick={() => setBookingTarget(null)} aria-label="Close request">×</button><span className="hs-kicker dark">{bookingTarget.mode === 'visit' ? 'VISIT REQUEST' : 'BOOKING REQUEST'}</span><h2 id="hs-booking-title">{bookingTarget.mode === 'visit' ? `Visit ${bookingTarget.roomNumber}` : `Book ${bookingTarget.roomNumber}`}</h2><p>{bookingTarget.hostelName} · {bookingTarget.mode === 'visit' ? 'Request a viewing; this will not reserve the room.' : 'Booking is confirmed only after the landlord confirms your deposit.'}</p><form className="hs-booking-form" onSubmit={(event) => void submitRoomRequest(event)}>{bookingTarget.mode === 'book' && <><label>How many students? <select name="occupants" defaultValue="1" required>{Array.from({ length: bookingTarget.capacity }, (_, i) => i + 1).map((count) => <option key={count} value={count}>{count} {count === 1 ? 'student' : 'students'}</option>)}</select></label><label>Move-in date<input type="date" name="moveIn" min={new Date().toISOString().slice(0,10)} required /></label><label className="hs-booking-full">Other students’ registration numbers<textarea name="otherRegistrations" rows={3} placeholder="One registration number per line; leave blank if booking alone." /></label></>}{bookingTarget.mode === 'visit' && <label>Preferred visit date<input type="date" name="moveIn" min={new Date().toISOString().slice(0,10)} required /></label>}<label className="hs-booking-full">Note to landlord<textarea name="message" rows={3} placeholder={bookingTarget.mode === 'visit' ? 'Suggest a convenient time or ask a question' : 'Add a note to your booking request'} /></label>{bookingTarget.mode === 'book' && <p className="hs-booking-full hs-booking-help">For shared rooms, each invited student must have an account and accept the invitation. The landlord confirms the deposit before the room is marked booked.</p>}<button className="hs-btn hs-btn-green hs-booking-full" disabled={bookingBusy}>{bookingBusy ? 'Sending…' : bookingTarget.mode === 'visit' ? 'Send visit request' : 'Send booking request'}</button></form></section></div>}
      {fullScreenRoomImage && <div className="hs-image-lightbox" role="dialog" aria-modal="true" aria-label="Full-screen hostel room photo" onClick={() => setFullScreenRoomImage(null)}><button type="button" onClick={() => setFullScreenRoomImage(null)} aria-label="Close full-screen image">×</button><img src={fullScreenRoomImage.url} alt={fullScreenRoomImage.alt} /></div>}
    </main>
  </div>
}
