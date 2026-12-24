import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { supabase, supabaseReady } from '../lib/supabase';
import { GoogleMapsLogo } from './BrandLogos';
import PesapalCheckout from './PesapalCheckout';
import { pesapalReturnUrls } from '../lib/pesapalFlow';

type RoomUnitDraft = { room_number: string; availability_status: 'available' | 'occupied' | 'unavailable' };
type RoomGroupDraft = {
  room_type: string; rent_kes: string; rent_period: 'monthly' | 'semester'; deposit_kes: string;
  sharing_capacity: string; provided_items: string; rooms: RoomUnitDraft[]; images: File[]; video: File | null;
};
const areas = ['Marine', 'Chuka Town', 'Mungoni', 'Slaughter', 'Lowlands', 'Ndagani'];
const roomTypes = ['Bedsitter', 'Single room', 'One-room', 'Two-bedroom'];
const blankUnit = (): RoomUnitDraft => ({ room_number: '', availability_status: 'available' });
const blankGroup = (room_type = roomTypes[0]): RoomGroupDraft => ({ room_type, rent_kes: '', rent_period: 'monthly', deposit_kes: '', sharing_capacity: '1', provided_items: '', rooms: [blankUnit()], images: [], video: null });
const safeName = (value: string) => value.replace(/[^a-zA-Z0-9._-]/g, '-');

type Props = { userId: string; onClose: () => void; onCreated: () => void };
type Checkout = { listingId: string; amountKes: number };
type MediaUploadTask = { id: string; storagePath: string; groupId: string; file: File; mediaType: 'image' | 'video' };

export default function HostelListingForm({ userId, onClose, onCreated }: Props) {
  const [name, setName] = useState(''); const [area, setArea] = useState(areas[0]); const [address, setAddress] = useState(''); const [maps, setMaps] = useState('');
  const [landmark, setLandmark] = useState(''); const [walking, setWalking] = useState(''); const [rules, setRules] = useState(''); const [provided, setProvided] = useState(''); const [included, setIncluded] = useState('');
  const [groups, setGroups] = useState<RoomGroupDraft[]>([blankGroup()]); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [paymentListingId, setPaymentListingId] = useState(''); const [pendingMedia, setPendingMedia] = useState<MediaUploadTask[]>([]);
  const [checkout, setCheckout] = useState<Checkout | null>(null); const [landlordPhone, setLandlordPhone] = useState('');
  const [locating, setLocating] = useState(false);
  const [freeRoomEligible, setFreeRoomEligible] = useState(false); const [freeRoomHostel, setFreeRoomHostel] = useState<string | null>(null);
  const [freeRoomCheckError, setFreeRoomCheckError] = useState(''); const [checkingFreeRoom, setCheckingFreeRoom] = useState(true);
  const roomCount = useMemo(() => groups.reduce((total, group) => total + group.rooms.filter((room) => room.room_number.trim()).length, 0), [groups]);
  const listingFee = Math.max(0, roomCount - (freeRoomEligible ? 1 : 0)) * 200;

  useEffect(() => {
    let current = true;
    const checkCredit = async () => {
      if (!supabase) { if (current) setCheckingFreeRoom(false); return; }
      const { data, error: creditError } = await supabase.rpc('landlord_free_room_status');
      if (!current) return;
      const status = Array.isArray(data) ? data[0] : null;
      setFreeRoomEligible(!creditError && Boolean(status?.free_room_available)); setFreeRoomHostel(status?.credited_hostel_name ?? null);
      if (creditError || !status) { const reason = creditError?.message || 'No eligibility status was returned.'; setFreeRoomCheckError(reason); setError(`Could not confirm your free room entitlement: ${reason}`); }
      setCheckingFreeRoom(false);
    };
    void checkCredit();
    return () => { current = false; };
  }, [userId]);

  useEffect(() => {
    let current = true;
    void supabase?.from('landlord_profiles').select('phone').eq('user_id', userId).maybeSingle().then(({ data }) => { if (current) setLandlordPhone(data?.phone ?? ''); });
    return () => { current = false; };
  }, [userId]);

  const updateGroup = (index: number, changes: Partial<RoomGroupDraft>) => setGroups((old) => old.map((group, i) => i === index ? { ...group, ...changes } : group));
  const updateUnit = (groupIndex: number, unitIndex: number, changes: Partial<RoomUnitDraft>) => setGroups((old) => old.map((group, gi) => gi !== groupIndex ? group : ({ ...group, rooms: group.rooms.map((room, ri) => ri === unitIndex ? { ...room, ...changes } : room) })));
  const addGroup = () => {
    const available = roomTypes.find((type) => !groups.some((group) => group.room_type === type));
    if (!available) return;
    setGroups((old) => [...old, blankGroup(available)]);
  };
  const chooseImages = (index: number, files: FileList | null) => {
    if (!files) return;
    const selected = Array.from(files);
    if (selected.length > 5) return setError('Choose up to five shared photos for this room type.');
    if (selected.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024)) return setError('Photos must be JPG, PNG or WebP under 10 MB each.');
    setError(''); updateGroup(index, { images: selected });
  };
  const chooseVideo = (index: number, file?: File) => {
    if (!file) return;
    if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type) || file.size > 50 * 1024 * 1024) return setError('Choose an MP4, WebM or MOV walkthrough under 50 MB.');
    setError(''); updateGroup(index, { video: file });
  };
  const useCurrentLocation = () => {
    if (!navigator.geolocation) { setError('This browser does not support location access.'); return; }
    setLocating(true); setError('');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setMaps(`https://www.google.com/maps/search/?api=1&query=${coords.latitude},${coords.longitude}`);
      setLocating(false);
    }, (locationError) => {
      setError(locationError.code === locationError.PERMISSION_DENIED ? 'Allow location access in your browser, then try again.' : 'Could not get your hostel location. Check the browser location setting and try again.');
      setLocating(false);
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  };

  const beginCheckout = async (listingId: string, billingPhone: string, amountKes: number) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    const { data, error: paymentError } = await supabase.functions.invoke('start-listing-payment', { body: { hostelId: listingId, billingPhone, ...pesapalReturnUrls('landlord_listing') } });
    if (paymentError) {
      let detail = paymentError.message || 'Could not submit the listing.';
      if (paymentError.context instanceof Response) { const body = await paymentError.context.clone().json().catch(() => null) as { error?: string; message?: string } | null; detail = body?.error || body?.message || detail; }
      throw new Error(detail);
    }
    if (data?.error) throw new Error(data.error);
    if (!data?.authorizationUrl) throw new Error('Pesapal did not return a checkout link.');
    return { authorizationUrl: data.authorizationUrl as string, amountKes: Number(data.amountKes) || amountKes, billingPhone: data.billingPhone as string | undefined };
  };
  const submitFreeListing = async (listingId: string) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    const { data, error: paymentError } = await supabase.functions.invoke('start-listing-payment', { body: { hostelId: listingId, billingPhone: landlordPhone, ...pesapalReturnUrls('landlord_listing') } });
    if (paymentError) {
      let detail = paymentError.message || 'Could not submit the listing.';
      if (paymentError.context instanceof Response) { const body = await paymentError.context.clone().json().catch(() => null) as { error?: string; message?: string } | null; detail = body?.error || body?.message || detail; }
      throw new Error(detail);
    }
      if (data?.error) throw new Error(data.error);
      if (!data?.freeRoomApplied) throw new Error('This listing requires payment before it can be published.');
    onCreated();
  };
  const uploadPendingMedia = async (tasks: MediaUploadTask[]) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    const bucket = supabase.storage.from('hostel-listings');
    for (const task of tasks) {
      const { error: uploadError } = await bucket.upload(task.storagePath, task.file, { contentType: task.file.type, upsert: true });
      if (uploadError) throw new Error(`Could not upload ${task.mediaType}: ${uploadError.message}`);
      const { error: metadataError } = await supabase.from('hostel_room_group_media').upsert({ group_id: task.groupId, media_type: task.mediaType, storage_path: task.storagePath }, { onConflict: 'storage_path', ignoreDuplicates: true });
      if (metadataError) throw new Error(`File uploaded, but its room media record was rejected: ${metadataError.message}`);
      setPendingMedia((current) => current.filter((item) => item.id !== task.id));
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setError('');
    if (!supabaseReady || !supabase) return setError('Supabase is not configured.');
    if (freeRoomCheckError) return setError('Your free-room eligibility could not be confirmed. Refresh the page and try again before paying.');
    if (paymentListingId) {
      if (pendingMedia.length) {
        setBusy(true); try { await uploadPendingMedia(pendingMedia); setError(''); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Some shared photos or video could not be uploaded. Retry before paying.'); } finally { setBusy(false); }
        return;
      }
      if (listingFee === 0) { setBusy(true); try { await submitFreeListing(paymentListingId); setError(''); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not publish your free room.'); } finally { setBusy(false); } return; }
      setCheckout({ listingId: paymentListingId, amountKes: listingFee }); return;
    }
    if (!maps.startsWith('https://www.google.') && !maps.startsWith('https://maps.google.') && !maps.startsWith('https://maps.app.goo.gl/')) return setError('Get the hostel location before submitting the listing.');
    if (!groups.length || groups.some((group) => !group.rooms.length || group.rooms.some((room) => !room.room_number.trim()) || Number(group.rent_kes) <= 0 || Number(group.deposit_kes) < 0)) return setError('Each room type needs rent, deposit and at least one room number.');
    const numbers = groups.flatMap((group) => group.rooms.map((room) => room.room_number.trim().toUpperCase()));
    if (new Set(numbers).size !== numbers.length) return setError('Room numbers must be unique across the entire hostel.');
    setBusy(true);
    try {
      const { data: created, error: listingError } = await supabase.rpc('landlord_create_hostel_listing_groups', {
        p_listing: { name: name.trim(), area, address: address.trim() || null, google_maps_url: maps.trim(), nearby_landmark: landmark.trim() || null, walking_distance_minutes: walking ? Number(walking) : null, house_rules: rules.trim(), provided_items: provided.trim(), rent_inclusions: included.trim() },
        p_groups: groups.map((group) => ({ room_type: group.room_type, rent_kes: Number(group.rent_kes), rent_period: group.rent_period, deposit_kes: Number(group.deposit_kes), sharing_capacity: Number(group.sharing_capacity), provided_items: group.provided_items.trim(), rooms: group.rooms.map((room) => ({ room_number: room.room_number.trim().toUpperCase(), availability_status: room.availability_status })) })),
      });
      if (listingError || !created?.listing_id || !Array.isArray(created.groups)) throw listingError ?? new Error('Hostel and room groups could not be saved.');
      const listingId = created.listing_id as string;
      const mediaTasks = groups.flatMap((group, index) => {
        const groupId = String(created.groups[index]?.id ?? '');
        if (!groupId) throw new Error(`Could not find the saved ${group.room_type} group.`);
        return [...group.images.map((file) => ({ file, mediaType: 'image' as const })), ...(group.video ? [{ file: group.video, mediaType: 'video' as const }] : [])].map(({ file, mediaType }) => ({ id: crypto.randomUUID(), groupId, file, mediaType, storagePath: `${userId}/${listingId}/${groupId}/${crypto.randomUUID()}-${safeName(file.name)}` }));
      });
      setPaymentListingId(listingId); setPendingMedia(mediaTasks);
      await uploadPendingMedia(mediaTasks);
      if (listingFee === 0) await submitFreeListing(listingId); else setCheckout({ listingId, amountKes: listingFee });
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Something went wrong while saving this listing.'); }
    finally { setBusy(false); }
  };

  return <><div className="listing-modal-backdrop"><section className="listing-modal" role="dialog" aria-modal="true" aria-labelledby="listing-title">
    <header className="listing-form-header"><div><span className="eyebrow">APPROVED LANDLORDS</span><h2 id="listing-title">List a hostel</h2><p>Add each room type once, then enter its room numbers. Photos and video are shared by every room in that type.</p></div><button type="button" className="listing-close" onClick={onClose} aria-label="Close listing form">×</button></header>
    <form onSubmit={submit} className="listing-form">
      {paymentListingId ? <p className="listing-payment-note">{pendingMedia.length ? `${pendingMedia.length} shared media file(s) still need to upload. Retry before continuing.` : 'Your hostel, room type groups, room numbers and shared media are saved. Continue to submit for manager review.'}</p> : <>
        <section className="listing-form-section"><h3>Hostel details</h3><div className="listing-form-grid">
          <label>Hostel name<input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Greenview Hostel" /></label><label>Chuka area<select value={area} onChange={(e) => setArea(e.target.value)}>{areas.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label>Street / directions<input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Optional directions" /></label><div className="maps-location-field"><span className="maps-field-label"><GoogleMapsLogo size={20} /> Hostel location</span><button type="button" className="button button-quiet maps-get-location" onClick={useCurrentLocation} disabled={locating}>{locating ? 'Getting location…' : maps ? 'Update my hostel location' : 'Get my hostel location'}</button>{maps ? <a className="maps-current-location" href={maps} target="_blank" rel="noreferrer">Location captured · Open in Google Maps ↗</a> : <small>Stand at the hostel and allow location access to pin its location.</small>}</div>
          <label>Nearby landmark<input value={landmark} onChange={(e) => setLandmark(e.target.value)} placeholder="e.g. near the main gate" /></label><label>Approx. walking time to campus (minutes)<input type="number" min="1" max="240" value={walking} onChange={(e) => setWalking(e.target.value)} placeholder="e.g. 12" /></label>
          <label className="listing-full-width">Room sharing rules<textarea required rows={3} value={rules} onChange={(e) => setRules(e.target.value)} placeholder="Quiet hours, visitors, sharing arrangements…" /></label><label>Provided in the room<textarea rows={3} value={provided} onChange={(e) => setProvided(e.target.value)} placeholder="Water, bed, Wi-Fi…" /></label><label>Included in the rent<textarea rows={3} value={included} onChange={(e) => setIncluded(e.target.value)} placeholder="Utilities or services covered by rent…" /></label>
        </div></section>
        <section className="listing-form-section"><div className="room-section-heading"><div><h3>Room type groups</h3><p>One group per type in this hostel. Group price and media are shared; each room number remains independently tracked.</p></div><button type="button" className="button button-quiet" disabled={groups.length >= roomTypes.length} onClick={addGroup}>＋ Add room type</button></div>
          {groups.map((group, index) => <article className="room-draft-card room-type-group-card" key={group.room_type}>
            <div className="room-draft-title"><strong>{group.room_type} · {group.rooms.length} room{group.rooms.length === 1 ? '' : 's'}</strong><span>{freeRoomEligible && roomCount > 0 && index === 0 ? 'First room free' : 'KSh 200 per room'}</span>{groups.length > 1 && <button type="button" onClick={() => setGroups((old) => old.filter((_, i) => i !== index))}>Remove type</button>}</div>
            <div className="listing-form-grid"><label>Room type<select value={group.room_type} onChange={(e) => updateGroup(index, { room_type: e.target.value })}>{roomTypes.filter((type) => type === group.room_type || !groups.some((other) => other.room_type === type)).map((type) => <option key={type}>{type}</option>)}</select></label>
              <label>Rent for every {group.room_type.toLowerCase()} (KSh)<input required type="number" min="1" value={group.rent_kes} onChange={(e) => updateGroup(index, { rent_kes: e.target.value })} /></label><label>Rent period<select value={group.rent_period} onChange={(e) => updateGroup(index, { rent_period: e.target.value as RoomGroupDraft['rent_period'] })}><option value="monthly">Per month</option><option value="semester">Per semester</option></select></label>
              <label>Deposit (KSh)<input required type="number" min="0" value={group.deposit_kes} onChange={(e) => updateGroup(index, { deposit_kes: e.target.value })} /></label><label>People per room<input required type="number" min="1" max="12" value={group.sharing_capacity} onChange={(e) => updateGroup(index, { sharing_capacity: e.target.value })} /></label>
              <label className="listing-full-width">Items provided in every {group.room_type.toLowerCase()}<textarea rows={2} value={group.provided_items} onChange={(e) => updateGroup(index, { provided_items: e.target.value })} placeholder="e.g. Bed, mattress, desk, Wi-Fi router" /></label>
              <div className="listing-full-width group-room-numbers"><div className="room-section-heading"><div><strong>Individual room numbers</strong><small>Add all units, including occupied ones, so your records cover the whole hostel.</small></div><button type="button" className="button button-quiet" onClick={() => updateGroup(index, { rooms: [...group.rooms, blankUnit()] })}>＋ Add room number</button></div>
                {group.rooms.map((room, roomIndex) => <div className="group-room-row" key={roomIndex}><label>Room number<input required value={room.room_number} onChange={(e) => updateUnit(index, roomIndex, { room_number: e.target.value })} placeholder="A001" /></label><label>Current status<select value={room.availability_status} onChange={(e) => updateUnit(index, roomIndex, { availability_status: e.target.value as RoomUnitDraft['availability_status'] })}><option value="available">Available for booking</option><option value="occupied">Already occupied</option><option value="unavailable">Not available</option></select></label>{group.rooms.length > 1 && <button type="button" className="button button-quiet" onClick={() => updateGroup(index, { rooms: group.rooms.filter((_, i) => i !== roomIndex) })}>Remove</button>}</div>)}
              </div>
              <label className="listing-full-width">Shared photos · up to 5 for this type<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(e) => chooseImages(index, e.target.files)} /><small>{group.images.length} photo{group.images.length === 1 ? '' : 's'} selected. These are uploaded once and shown for every room in this group.</small></label>
              <label className="listing-full-width">Shared walkthrough video · optional<input type="file" accept="video/mp4,video/webm,video/quicktime" onChange={(e) => chooseVideo(index, e.target.files?.[0])} /><small>{group.video ? group.video.name : 'One video up to 50 MB, shared across this room type.'}</small></label>
            </div>
          </article>)}
        </section>
      </>}
      <aside className={`listing-fee-total${freeRoomEligible ? ' listing-fee-free' : ''}`}><span>Listing fee · {roomCount} physical room{roomCount === 1 ? '' : 's'}</span><strong>{checkingFreeRoom ? 'Checking…' : freeRoomCheckError ? 'Unable to check' : `KSh ${listingFee.toLocaleString('en-KE')}`}</strong><small>{checkingFreeRoom ? 'Checking whether your one-time free room is available…' : freeRoomCheckError ? 'We will not start a charge until the free-room status is confirmed.' : freeRoomEligible ? `Your one-time free room is available. ${roomCount === 1 ? 'This room is free.' : `1 room is free; ${roomCount - 1} additional room(s) × KSh 200 = KSh ${listingFee.toLocaleString('en-KE')}.`}` : `Your free room was allocated to ${freeRoomHostel || 'a previous hostel listing'}. ${roomCount} room(s) × KSh 200 = KSh ${listingFee.toLocaleString('en-KE')}.`} {listingFee > 0 ? 'The hostel goes live automatically when Pesapal confirms payment.' : 'Submit to publish your free room immediately.'}</small></aside>
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="listing-form-actions"><button type="button" className="button button-quiet" onClick={onClose} disabled={busy}>Close</button><button type="submit" className="button button-dark" disabled={busy || checkingFreeRoom || Boolean(freeRoomCheckError) || roomCount === 0}>{busy ? pendingMedia.length ? 'Uploading shared media…' : 'Submitting listing…' : pendingMedia.length ? `Retry ${pendingMedia.length} media upload${pendingMedia.length === 1 ? '' : 's'} →` : paymentListingId ? `Continue to ${listingFee ? `pay KSh ${listingFee.toLocaleString('en-KE')}` : 'publish free room'} →` : checkingFreeRoom ? 'Checking free-room status…' : listingFee ? `Continue to pay KSh ${listingFee.toLocaleString('en-KE')} →` : 'Publish free room →'}</button></footer>
    </form>
  </section></div>{checkout && <PesapalCheckout title="Hostel listing fee" description="Your hostel listing becomes visible to students automatically after Pesapal confirms payment." amountKes={checkout.amountKes} phoneNumber={landlordPhone} onStartCheckout={(phone) => beginCheckout(checkout.listingId, phone, checkout.amountKes)} onClose={() => setCheckout(null)} />}</>;
}
