import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { LayoutDashboard, Building2, Wallet, DoorOpen, CalendarDays, MessagesSquare } from 'lucide-react';
import UserProfileMenu from './UserProfileMenu';
import { supabase, supabaseReady } from '../lib/supabase';
import HostelListingForm from './HostelListingForm';
import LandlordRoomDirectory from './LandlordRoomDirectory';
import LandlordBookingStoragePanel from './LandlordBookingStoragePanel';
import { GoogleMapsLogo } from './BrandLogos';
import LandlordHostelEditor from './LandlordHostelEditor';
import LandlordStudentSupportPanel from './LandlordStudentSupportPanel';
import LandlordPaymentSettings from './LandlordPaymentSettings';
import PesapalCheckout from './PesapalCheckout';
import { pesapalReturnUrls } from '../lib/pesapalFlow';
import './LandlordDashboard.css';

type Props = { user: User; fullName: string; onSignOut: () => void };
type HostelListing = { id: string; name: string; area: string; address: string | null; google_maps_url: string | null; listing_status: string; created_at: string };
type ListingFeePayment = { id: string; hostel_id: string; amount_kes: number; reference: string; status: 'pending' | 'paid' | 'failed'; paid_at: string | null; created_at: string; provider_tracking_id: string | null };
type Checkout = { hostelId: string; amountKes: number; hostelName: string };
type LandlordPage = 'overview' | 'listings' | 'payments' | 'rooms' | 'bookings' | 'support';
const landlordPages = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'listings', label: 'Hostel listings', icon: Building2 },
  { id: 'payments', label: 'Payment details', icon: Wallet },
  { id: 'rooms', label: 'Rooms & tenants', icon: DoorOpen },
  { id: 'bookings', label: 'Bookings & storage', icon: CalendarDays },
  { id: 'support', label: 'Student requests', icon: MessagesSquare },
] as const;

export default function LandlordDashboard({ user, fullName, onSignOut }: Props) {
  const [page, setPage] = useState<LandlordPage>('overview');
  const [hostels, setHostels] = useState<HostelListing[]>([]);
  const [listingPayments, setListingPayments] = useState<ListingFeePayment[]>([]);
  const [landlordPhone, setLandlordPhone] = useState('');
  const [checkout, setCheckout] = useState<Checkout | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [listingFormOpen, setListingFormOpen] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState('');
  const [editingHostelId, setEditingHostelId] = useState('');
  const [freeRoomAvailable, setFreeRoomAvailable] = useState<boolean | null>(null);
  const [freeRoomHostel, setFreeRoomHostel] = useState<string | null>(null);

  const loadHostels = useCallback(async () => {
    if (!supabaseReady || !supabase) {
      setError('Supabase is not configured for this app.');
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data, error: queryError } = await supabase.from('hostel_listings')
      .select('id, name, area, address, google_maps_url, listing_status, created_at')
      .eq('landlord_user_id', user.uid).order('created_at', { ascending: false });
    if (queryError) setError(queryError.message);
    else {
      setHostels((data ?? []) as HostelListing[]);
      const { data: paymentRows, error: paymentQueryError } = await supabase.from('hostel_listing_payments')
        .select('id, hostel_id, amount_kes, reference, status, paid_at, created_at, provider_tracking_id')
        .eq('landlord_user_id', user.uid).order('created_at', { ascending: false }).limit(100);
      if (paymentQueryError) setError(paymentQueryError.message);
      else setListingPayments((paymentRows ?? []) as ListingFeePayment[]);
      if (!paymentQueryError) setError('');
    }
    setLoading(false);
  }, [user.uid]);

  useEffect(() => { void loadHostels(); }, [loadHostels]);
  useEffect(() => {
    let current = true;
    void supabase?.from('landlord_profiles').select('phone').eq('user_id', user.uid).maybeSingle()
      .then(({ data }) => { if (current) setLandlordPhone(data?.phone ?? ''); });
    return () => { current = false; };
  }, [user.uid]);

  const syncPendingListingPayments = useCallback(async () => {
    const client = supabase;
    if (!client) return;
    const pending = listingPayments.filter((payment) => payment.status === 'pending' && payment.provider_tracking_id);
    if (pending.length === 0) return;
    await Promise.all(pending.map((payment) => client.functions.invoke('pesapal-payment-ipn', {
      body: { OrderTrackingId: payment.provider_tracking_id, OrderMerchantReference: payment.reference, OrderNotificationType: 'CALLBACK' },
    })));
    await loadHostels();
  }, [listingPayments, loadHostels]);
  useEffect(() => {
    if (!listingPayments.some((payment) => payment.status === 'pending' && payment.provider_tracking_id)) return;
    const timer = window.setInterval(() => void syncPendingListingPayments(), 30000);
    return () => window.clearInterval(timer);
  }, [listingPayments, syncPendingListingPayments]);

  const loadFreeRoomStatus = useCallback(async () => {
    if (!supabaseReady || !supabase) return;
    const { data, error: statusError } = await supabase.rpc('landlord_free_room_status');
    if (statusError) return;
    const status = Array.isArray(data) ? data[0] : null;
    if (status) {
      setFreeRoomAvailable(Boolean(status.free_room_available));
      setFreeRoomHostel(status.credited_hostel_name ?? null);
    }
  }, []);
  useEffect(() => { void loadFreeRoomStatus(); }, [loadFreeRoomStatus, user.uid]);

  const approvedCount = hostels.filter((hostel) => hostel.listing_status === 'approved').length;
  const pendingCount = hostels.filter((hostel) => hostel.listing_status === 'pending').length;
  const awaitingPaymentCount = hostels.filter((hostel) => ['awaiting_payment', 'payment_in_progress'].includes(hostel.listing_status)).length;
  const latestPaymentByHostel = new Map<string, ListingFeePayment>();
  for (const payment of listingPayments) if (!latestPaymentByHostel.has(payment.hostel_id)) latestPaymentByHostel.set(payment.hostel_id, payment);
  const continuePayment = async (hostelId: string) => {
    if (!supabase) return setError('Supabase is not configured.');
    setPaymentBusy(hostelId); setError('');
    const { count, error: roomsError } = await supabase.from('hostel_rooms').select('id', { count: 'exact', head: true }).eq('hostel_id', hostelId);
    if (roomsError || count == null) { setError(roomsError?.message || 'Could not count the rooms on this listing.'); setPaymentBusy(''); return; }
    const amountKes = Math.max(0, count - (freeRoomAvailable ? 1 : 0)) * 200;
    const hostel = hostels.find((item) => item.id === hostelId);
    if (amountKes === 0) {
      const { data, error: paymentError } = await supabase.functions.invoke('start-listing-payment', { body: { hostelId, billingPhone: landlordPhone, ...pesapalReturnUrls('landlord_listing') } });
      if (paymentError || data?.error) setError(data?.error || paymentError?.message || 'Could not submit the free listing.');
      else { await loadHostels(); await loadFreeRoomStatus(); }
      setPaymentBusy('');
      return;
    }
    setCheckout({ hostelId, amountKes, hostelName: hostel?.name || 'Hostel listing' });
    setPaymentBusy('');
  };
  const beginListingCheckout = async (billingPhone: string) => {
    if (!supabase || !checkout) throw new Error('Could not prepare this listing payment.');
    const { data, error: paymentError } = await supabase.functions.invoke('start-listing-payment', { body: { hostelId: checkout.hostelId, billingPhone, ...pesapalReturnUrls('landlord_listing') } });
    let message = paymentError?.message || '';
    if (paymentError?.context instanceof Response) {
      const body = await paymentError.context.clone().json().catch(() => null) as { error?: string; message?: string } | null;
      message = body?.error || body?.message || message;
    }
    if (paymentError || data?.error || !data?.authorizationUrl) throw new Error(data?.error || message || 'Could not start Pesapal checkout.');
    return { authorizationUrl: data.authorizationUrl as string, amountKes: Number(data.amountKes), billingPhone: data.billingPhone as string | undefined };
  };
  const firstName = (fullName || user.displayName || 'Landlord').trim().split(/\s+/)[0];

  return <main className="staff-page landlord-dashboard-page">
    <nav className="staff-header landlord-topnav" aria-label="Landlord navigation"><a className="landlord-nav-brand" href={`${import.meta.env.BASE_URL}`}><img src={`${import.meta.env.BASE_URL}hostel-logo.png`} alt="" /><span>Chuka Comrades<small>LANDLORD PORTAL</small></span></a><div className="staff-account"><span><small>Verified landlord</small><strong>{user.email}</strong></span><UserProfileMenu user={user} role="landlord" onSignOut={onSignOut} /><button type="button" className="landlord-nav-signout" onClick={onSignOut}>Sign out</button></div></nav>
    <div className="landlord-layout">
    <aside className="landlord-sidebar"><span>LANDLORD MENU</span><nav aria-label="Landlord pages">{landlordPages.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={page === id ? 'page' : undefined} className={page === id ? 'active' : ''} onClick={() => setPage(id)}><Icon size={18} />{label}</button>)}</nav></aside>
    <section className="staff-content landlord-page-content">
      {page === 'overview' && <>
      <div className="landlord-dashboard-welcome"><div><span className="eyebrow">LANDLORD DASHBOARD</span><h1>Welcome, {firstName}.</h1><p className="staff-lead">Your landlord profile has been verified by the Chuka Comrades accommodation manager.</p></div><span className="verified-landlord-badge"><b>✓</b> Verified</span></div>
      <div className="landlord-dashboard-stats"><article><small>Hostel listings</small><strong>{loading ? '—' : hostels.length}</strong></article><article><small>Approved listings</small><strong>{loading ? '—' : approvedCount}</strong></article><article><small>Awaiting manager review</small><strong>{loading ? '—' : pendingCount}</strong></article><article><small>Awaiting listing fee</small><strong>{loading ? '—' : awaitingPaymentCount}</strong></article></div>
      </>}
      {page === 'payments' && <LandlordPaymentSettings userId={user.uid} />}
      {page === 'rooms' && <LandlordRoomDirectory />}
      {page === 'bookings' && <LandlordBookingStoragePanel />}
      {page === 'support' && <LandlordStudentSupportPanel />}
      {page === 'listings' && <>
      <section className="landlord-listings-panel"><div className="landlord-listings-head"><div><span className="eyebrow">YOUR PROPERTIES</span><h2>Hostel listings</h2></div><div className="landlord-listing-actions"><button className="button button-quiet" type="button" onClick={() => void loadHostels()}>Refresh</button><button className="button button-dark" type="button" onClick={() => setListingFormOpen(true)}>＋ List a hostel</button></div></div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {freeRoomAvailable === true && <aside className="landlord-free-room-banner"><span className="free-room-gift">✳</span><div><strong>Your one-time free room listing is still available</strong><p>Use it when you list your first room. You’ll only pay KSh 200 for each additional room.</p></div><button className="button button-dark" type="button" onClick={() => setListingFormOpen(true)}>Use free listing</button></aside>}
        {freeRoomAvailable === false && freeRoomHostel && <p className="landlord-free-room-used">Your one-time free room listing was used for <strong>{freeRoomHostel}</strong>.</p>}
        {loading ? <p className="staff-empty">Loading your hostel listings…</p> : hostels.length === 0 ? <div className="staff-empty landlord-empty-state"><span className="landlord-empty-icon">⌂</span><strong>No hostels listed yet</strong><p>Your approved account is ready. Add your property details, then create room-by-room listings.</p></div> : <div className="landlord-hostel-list">{hostels.map((hostel) => { const payment = latestPaymentByHostel.get(hostel.id); return <article className="landlord-hostel-card" key={hostel.id}><div className="landlord-hostel-icon">⌂</div><div className="landlord-hostel-info"><strong>{hostel.name}</strong><small>{hostel.area}{hostel.address ? ` · ${hostel.address}` : ''}</small><time dateTime={hostel.created_at}>Added {new Date(hostel.created_at).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })}</time>{payment && <small className="landlord-listing-payment-tracking">Listing fee: KSh {payment.amount_kes.toLocaleString('en-KE')} · {payment.status === 'paid' ? `paid ${payment.paid_at ? new Date(payment.paid_at).toLocaleDateString('en-KE') : ''}` : payment.status === 'pending' ? 'Pesapal confirmation pending · tracking automatically' : 'payment not completed'}</small>}</div><span className={`listing-status status-${hostel.listing_status}`}>{hostel.listing_status.replaceAll('_', ' ')}</span>{payment && <span className={`subscription-payment-status status-${payment.status === 'paid' ? 'succeeded' : payment.status}`}>{payment.status === 'paid' ? 'Fee paid' : payment.status === 'pending' ? 'Checking payment' : 'Fee unpaid'}</span>}{hostel.google_maps_url && <a className="landlord-hostel-map maps-brand-link" href={hostel.google_maps_url} target="_blank" rel="noreferrer"><GoogleMapsLogo size={22} /><span>Open map</span><b>↗</b></a>}{['approved','pending','awaiting_payment'].includes(hostel.listing_status) && <button type="button" className="button button-quiet" onClick={() => setEditingHostelId(hostel.id)}>Edit / delete</button>}{['awaiting_payment', 'payment_in_progress'].includes(hostel.listing_status) && <button className="button button-dark" disabled={paymentBusy === hostel.id} onClick={() => void continuePayment(hostel.id)}>{paymentBusy === hostel.id ? 'Opening…' : 'Continue payment'}</button>}</article>; })}</div>}
      </section>
      <aside className="landlord-fee-reminder"><span>KSh</span><p><strong>Room listing fees</strong><small>{freeRoomAvailable === true ? 'You have not used your one-time free room listing yet. Your first room is free; each additional room is KSh 200, collected when you submit the hostel for review.' : freeRoomAvailable === false ? `Your free room listing has been used${freeRoomHostel ? ` for ${freeRoomHostel}` : ''}. Each additional room is KSh 200, collected when you submit the hostel for review.` : 'Your first room listing is free once. Each additional room is KSh 200, collected when you submit the hostel for review.'}</small></p></aside>
      </>}
    </section>
    </div>
    {listingFormOpen && <HostelListingForm userId={user.uid} onClose={() => setListingFormOpen(false)} onCreated={() => { setListingFormOpen(false); void loadHostels(); void loadFreeRoomStatus(); }} />}
    {editingHostelId && <LandlordHostelEditor hostelId={editingHostelId} landlordUserId={user.uid} onClose={() => setEditingHostelId('')} onChanged={() => { void loadHostels(); void loadFreeRoomStatus(); }} />}
    {checkout && <PesapalCheckout title="Hostel listing fee" description={`Listing fee for ${checkout.hostelName}. Your hostel moves to manager review after Pesapal confirms payment.`} amountKes={checkout.amountKes} phoneNumber={landlordPhone} onStartCheckout={beginListingCheckout} onClose={() => setCheckout(null)} />}
  </main>;
}
