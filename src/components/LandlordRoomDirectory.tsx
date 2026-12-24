import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';

type Resident = { student_user_id: string; full_name: string; registration_number: string; phone: string; whatsapp: string; hostel_id: string; hostel_name: string; room_id: string; room_number: string; rent_status: 'paid' | 'unpaid' | 'partial' | 'overdue'; balance_kes: number };
type Charge = { id: string; charge_type: 'rent' | 'deposit'; period_label: string; amount_kes: number; amount_paid_kes: number; due_date: string; status: string };
type InventoryRoom = { room_id: string; hostel_id: string; hostel_name: string; room_number: string; room_type: string; rent_kes: number; rent_period: string; deposit_kes: number; availability_status: string; sharing_capacity: number; current_residents: number; provided_items: string };
type RoomLinkRequest = { request_id: string; room_id: string; hostel_name: string; room_number: string; student_user_id: string; student_name: string; registration_number: string; phone: string; whatsapp: string; created_at: string };
const today = () => new Date().toISOString().slice(0, 10);

export default function LandlordRoomDirectory() {
  const [query, setQuery] = useState(''); const [filter, setFilter] = useState('all'); const [residents, setResidents] = useState<Resident[]>([]);
  const [loading, setLoading] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [chargesByResident, setChargesByResident] = useState<Record<string, Charge[]>>({}); const [openResident, setOpenResident] = useState('');
  const [chargeFormFor, setChargeFormFor] = useState(''); const [chargeType, setChargeType] = useState<'rent' | 'deposit'>('rent'); const [period, setPeriod] = useState(''); const [dueDate, setDueDate] = useState(today());
  const [paymentFormFor, setPaymentFormFor] = useState(''); const [amount, setAmount] = useState(''); const [method, setMethod] = useState('mpesa'); const [reference, setReference] = useState(''); const [busy, setBusy] = useState('');
  const [inventory, setInventory] = useState<InventoryRoom[]>([]); const [roomLinks, setRoomLinks] = useState<RoomLinkRequest[]>([]); const [roomFilter, setRoomFilter] = useState('all'); const [assignRoom, setAssignRoom] = useState(''); const [registration, setRegistration] = useState('');
  const loadResidents = useCallback(async () => {
    if (!supabase) return setError('Supabase is not connected.');
    setLoading(true); setError('');
    const [directory, rooms, links] = await Promise.all([
      supabase.rpc('landlord_room_directory', { p_search: query.trim(), p_rent_status: filter }),
      supabase.rpc('landlord_room_inventory', { p_search: query.trim(), p_availability: roomFilter }),
      supabase.rpc('landlord_room_link_queue'),
    ]);
    const queryError = directory.error || rooms.error || links.error;
    if (queryError) { setResidents([]); setInventory([]); setRoomLinks([]); setError(queryError.message); }
    else { setResidents((directory.data ?? []) as Resident[]); setInventory((rooms.data ?? []) as InventoryRoom[]); setRoomLinks((links.data ?? []) as RoomLinkRequest[]); }
    setLoading(false);
  }, [filter, query, roomFilter]);
  useEffect(() => { void loadResidents(); }, [loadResidents]);
  useEffect(() => { const refresh = () => void loadResidents(); window.addEventListener('hostel-booking-updated', refresh); const timer = window.setInterval(refresh, 30000); return () => { window.removeEventListener('hostel-booking-updated', refresh); window.clearInterval(timer); }; }, [loadResidents]);

  const showCharges = async (resident: Resident) => {
    const key = `${resident.room_id}:${resident.student_user_id}`;
    if (openResident === key) { setOpenResident(''); return; }
    setOpenResident(key); setError('');
    if (chargesByResident[key]) return;
    if (!supabase) return;
    const { data, error: chargeError } = await supabase.from('hostel_room_charges').select('id, charge_type, period_label, amount_kes, amount_paid_kes, due_date, status').eq('room_id', resident.room_id).eq('student_user_id', resident.student_user_id).neq('status', 'cancelled').order('due_date', { ascending: false });
    if (chargeError) setError(chargeError.message);
    else setChargesByResident((old) => ({ ...old, [key]: (data ?? []) as Charge[] }));
  };
  const createCharge = async (event: FormEvent<HTMLFormElement>, resident: Resident) => {
    event.preventDefault(); if (!supabase) return;
    const key = `${resident.room_id}:${resident.student_user_id}`; setBusy(key); setError(''); setMessage('');
    const { error: createError } = await supabase.rpc('landlord_create_room_charge', { p_room_id: resident.room_id, p_student_user_id: resident.student_user_id, p_charge_type: chargeType, p_period_label: period.trim(), p_due_date: dueDate });
    if (createError) setError(createError.message);
    else { setMessage(`${chargeType === 'rent' ? 'Rent' : 'Deposit'} charge added for ${resident.full_name}.`); setChargeFormFor(''); setPeriod(''); setChargesByResident((old) => { const next = { ...old }; delete next[key]; return next; }); await loadResidents(); }
    setBusy('');
  };
  const recordPayment = async (event: FormEvent<HTMLFormElement>, charge: Charge, resident: Resident) => {
    event.preventDefault(); if (!supabase) return;
    const key = `${resident.room_id}:${resident.student_user_id}`; setBusy(charge.id); setError(''); setMessage('');
    const { error: recordError } = await supabase.rpc('landlord_record_room_payment', { p_charge_id: charge.id, p_amount_kes: Number(amount), p_method: method, p_reference: reference.trim() || null });
    if (recordError) setError(recordError.message);
    else { setMessage(`Payment recorded for ${resident.full_name}.`); setPaymentFormFor(''); setAmount(''); setReference(''); setChargesByResident((old) => { const next = { ...old }; delete next[key]; return next; }); await loadResidents(); }
    setBusy('');
  };
  const assignResident = async (event: FormEvent<HTMLFormElement>, room: InventoryRoom) => {
    event.preventDefault(); if (!supabase) return;
    setBusy(room.room_id); setError(''); setMessage('');
    const { error: assignmentError } = await supabase.rpc('landlord_assign_room_resident', { p_room_id: room.room_id, p_registration_number: registration.trim().toUpperCase() });
    if (assignmentError) setError(assignmentError.message);
    else { setMessage(`Room assignment invitation sent for ${room.room_number}. The student must confirm before becoming an active resident.`); setAssignRoom(''); setRegistration(''); await loadResidents(); }
    setBusy('');
  };
  const decideRoomLink = async (request: RoomLinkRequest, approve: boolean) => {
    if (!supabase) return;
    setBusy(request.request_id); setError(''); setMessage('');
    const { error: decisionError } = await supabase.rpc('landlord_decide_room_link_request', { p_request_id: request.request_id, p_approve: approve });
    if (decisionError) setError(decisionError.message);
    else { setMessage(approve ? `Room assignment invitation sent to ${request.student_name}. They must confirm it in their student account.` : `Room request from ${request.student_name} declined.`); await loadResidents(); }
    setBusy('');
  };
  const sendReminder = (resident: Resident) => {
    const number = (resident.whatsapp || resident.phone).replace(/\D/g, '');
    if (!number) { setError(`No WhatsApp or phone number is saved for ${resident.full_name}.`); return; }
    const text = `Hello ${resident.full_name}, this is a rent reminder for ${resident.hostel_name}, room ${resident.room_number}. Your outstanding balance is KSh ${resident.balance_kes.toLocaleString('en-KE')}. Please contact me if you have already paid or need to discuss this.`;
    window.open(`https://wa.me/${number}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  return <section className="room-directory-panel">
    <div className="room-directory-heading"><div><span className="eyebrow">ROOMS & TENANTS</span><h2>Find a resident or rent balance.</h2><p>Search only students assigned to rooms in your own hostels.</p></div><span className="directory-secure-mark">⌕</span></div>
    <form className="room-directory-search" onSubmit={(event) => { event.preventDefault(); void loadResidents(); }}><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Student name, registration, room or hostel" aria-label="Search your hostel residents" /><select value={filter} onChange={(event) => setFilter(event.target.value)} aria-label="Filter by rent payment status"><option value="all">All rent statuses</option><option value="unpaid">Unpaid</option><option value="partial">Partially paid</option><option value="overdue">Overdue</option><option value="paid">Paid</option></select><button className="button button-dark" disabled={loading}>{loading ? 'Searching…' : 'Search'}</button></form>
    <label className="room-availability-filter">Show rooms<select value={roomFilter} onChange={(event) => setRoomFilter(event.target.value)}><option value="all">All room statuses</option><option value="available">Available</option><option value="occupied">Occupied</option><option value="reserved">Reserved</option><option value="unavailable">Unavailable</option><option value="maintenance">Maintenance</option></select></label>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="staff-success" role="status">{message}</p>}
    <section className="room-inventory-results"><div className="room-inventory-heading"><div><h3>Room inventory</h3><p>Room details, occupancy and availability across your hostels. Review student requests beside the room they selected.</p></div><span className="room-inventory-count">{inventory.length} room{inventory.length === 1 ? '' : 's'}</span></div>{loading ? <small>Loading rooms…</small> : inventory.length === 0 ? <small>No rooms match this search.</small> : <div className="landlord-room-table-wrap"><table className="landlord-room-table"><thead><tr><th>Hostel / room</th><th>Rent</th><th>Deposit</th><th>Provided</th><th>Residents</th><th>Status</th><th>Action / requests</th></tr></thead><tbody>{inventory.map((room) => { const requests = roomLinks.filter((request) => request.room_id === room.room_id); return <tr key={room.room_id}><td data-label="Hostel / room"><strong>{room.hostel_name} · {room.room_number}</strong><small>{room.room_type}</small></td><td data-label="Rent"><strong>KSh {room.rent_kes.toLocaleString('en-KE')}</strong><small>per {room.rent_period === 'monthly' ? 'month' : 'semester'}</small></td><td data-label="Deposit"><strong>KSh {room.deposit_kes.toLocaleString('en-KE')}</strong></td><td data-label="Provided"><small>{room.provided_items || "Not specified"}</small></td><td data-label="Residents"><strong>{room.current_residents} confirmed</strong><small>of {room.sharing_capacity} spaces</small></td><td data-label="Status"><span className={`listing-status status-${room.availability_status}`}>{room.availability_status}</span></td><td data-label="Action / requests"><button className="button button-quiet" type="button" onClick={() => setAssignRoom(assignRoom === room.room_id ? '' : room.room_id)}>{assignRoom === room.room_id ? 'Cancel' : 'Link student'}</button>{assignRoom === room.room_id && <form className="room-assign-form" onSubmit={(event) => void assignResident(event, room)}><label>Student registration number<input required value={registration} onChange={(event) => setRegistration(event.target.value)} placeholder="Enter registered student number" /></label><button className="button button-dark" disabled={busy === room.room_id}>{busy === room.room_id ? 'Sending…' : 'Send confirmation request'}</button></form>}{requests.map((request) => <article className="room-link-review-card" key={request.request_id}><strong>{request.student_name}</strong><small>Reg. {request.registration_number}</small><small>{request.phone} · WhatsApp {request.whatsapp}</small><small>Requested {new Date(request.created_at).toLocaleDateString('en-KE')}</small><div className="support-request-actions"><button className="button button-quiet review-reject" type="button" disabled={busy === request.request_id} onClick={() => void decideRoomLink(request, false)}>Decline</button><button className="button button-green" type="button" disabled={busy === request.request_id} onClick={() => void decideRoomLink(request, true)}>{busy === request.request_id ? 'Saving…' : 'Approve request'}</button></div></article>)}</td></tr>; })}</tbody></table></div>}</section>
    {loading ? <p className="staff-empty">Loading residents…</p> : residents.length === 0 ? <div className="staff-empty room-directory-empty"><strong>No current residents match</strong><p>Room residents appear after a student confirms their room assignment.</p></div> : <div className="room-resident-list">{residents.map((resident) => {
      const key = `${resident.room_id}:${resident.student_user_id}`;
      return <article className="room-resident-card" key={key}><div className="room-resident-main"><div className="room-resident-avatar">{resident.full_name.slice(0,1).toUpperCase()}</div><div className="room-resident-copy"><strong>{resident.full_name}</strong><small>Reg. {resident.registration_number} · Room {resident.room_number}</small><small>{resident.hostel_name} · {resident.phone} · WhatsApp {resident.whatsapp}</small></div><div className="room-rent-indicator"><span className={`rent-status-pill rent-${resident.rent_status}`}>{resident.rent_status}</span><strong>{resident.balance_kes ? `KSh ${resident.balance_kes.toLocaleString('en-KE')} due` : 'No balance due'}</strong></div></div>
        <div className="room-resident-actions"><button type="button" className="button button-quiet" onClick={() => void showCharges(resident)}>{openResident === key ? 'Hide charges' : 'Rent & deposit history'}</button><button type="button" className="button button-quiet" onClick={() => { setChargeFormFor(chargeFormFor === key ? '' : key); setChargeType('rent'); }}>＋ Add rent / deposit charge</button>{resident.balance_kes > 0 && <button type="button" className="button button-green" onClick={() => sendReminder(resident)}>Send WhatsApp reminder</button>}</div>
        {chargeFormFor === key && <form className="room-charge-form" onSubmit={(event) => void createCharge(event, resident)}><label>Charge type<select value={chargeType} onChange={(event) => setChargeType(event.target.value as typeof chargeType)}><option value="rent">Rent</option><option value="deposit">Deposit</option></select></label><label>Billing period<input required value={period} onChange={(event) => setPeriod(event.target.value)} placeholder="e.g. Semester 1 · 2027" /></label><label>Due date<input required type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label><button className="button button-dark" disabled={busy === key}>{busy === key ? 'Adding…' : 'Add charge'}</button></form>}
        {openResident === key && <div className="room-charge-list">{(chargesByResident[key] ?? []).length === 0 ? <small>No rent or deposit charges recorded yet.</small> : (chargesByResident[key] ?? []).map((charge) => <div className="room-charge-row" key={charge.id}><div><strong>{charge.charge_type} · {charge.period_label}</strong><small>Due {new Date(`${charge.due_date}T00:00:00`).toLocaleDateString('en-KE')} · KSh {charge.amount_kes.toLocaleString('en-KE')} · Paid KSh {charge.amount_paid_kes.toLocaleString('en-KE')}</small></div><span className={`rent-status-pill rent-${charge.status}`}>{charge.status}</span>{charge.amount_paid_kes < charge.amount_kes && charge.status !== 'cancelled' && <button type="button" className="button button-green" onClick={() => { setPaymentFormFor(paymentFormFor === charge.id ? '' : charge.id); setAmount(String(charge.amount_kes - charge.amount_paid_kes)); }}>Record payment</button>}{paymentFormFor === charge.id && <form className="room-payment-form" onSubmit={(event) => void recordPayment(event, charge, resident)}><label>Amount received (KSh)<input required type="number" min="1" max={charge.amount_kes - charge.amount_paid_kes} value={amount} onChange={(event) => setAmount(event.target.value)} /></label><label>Method<select value={method} onChange={(event) => setMethod(event.target.value)}><option value="mpesa">M-Pesa</option><option value="cash">Cash</option><option value="bank">Bank</option></select></label><label>Transaction / receipt reference<input value={reference} onChange={(event) => setReference(event.target.value)} /></label><button className="button button-dark" disabled={busy === charge.id}>{busy === charge.id ? 'Saving…' : 'Save payment'}</button></form>}</div>)}</div>}
      </article>;
    })}</div>}
  </section>;
}
