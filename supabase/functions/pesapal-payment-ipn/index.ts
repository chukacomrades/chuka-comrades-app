import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { pesapalTransactionStatus } from '../_shared/pesapal.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const acknowledgement = (notificationType: string, trackingId: string, reference: string, status: number) => ({ orderNotificationType: notificationType, orderTrackingId: trackingId, orderMerchantReference: reference, status });

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'GET' && request.method !== 'POST') return json({ error: 'GET or POST required.' }, 405);
  try {
    let body: Record<string, string> = {};
    if (request.method === 'POST') {
      if (request.headers.get('content-type')?.includes('application/json')) body = await request.json();
      else body = Object.fromEntries(new URLSearchParams(await request.text()).entries());
    }
    const params = request.method === 'GET' ? new URL(request.url).searchParams : new URLSearchParams();
    let trackingId = body.OrderTrackingId || body.orderTrackingId || params.get('OrderTrackingId') || params.get('orderTrackingId') || '';
    let reference = body.OrderMerchantReference || body.orderMerchantReference || body.merchant_reference || params.get('OrderMerchantReference') || params.get('orderMerchantReference') || params.get('merchant_reference') || '';
    let notificationType = body.OrderNotificationType || body.orderNotificationType || params.get('OrderNotificationType') || params.get('orderNotificationType') || 'CALLBACK';
    if (!reference) return json({ error: 'Pesapal merchant reference is required.' }, 400);

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const [{ data: studentPayment }, { data: listingPayment }, { data: anonymousPayment }] = await Promise.all([
      admin.from('platform_payments').select('id, payment_reference, payment_type, subscription_plan, amount_kes, status, provider_tracking_id').eq('payment_reference', reference).eq('payment_type', 'student_subscription').maybeSingle(),
      admin.from('hostel_listing_payments').select('id, hostel_id, landlord_user_id, reference, amount_kes, status, provider_tracking_id').eq('reference', reference).maybeSingle(),
      admin.from('cit_anonymous_payments').select('id, user_id, reference, amount_kes, status, provider_tracking_id').eq('reference', reference).maybeSingle(),
    ]);
    const payment = studentPayment || listingPayment || anonymousPayment;
    if (!payment) return json({ error: 'Unknown Pesapal payment reference.' }, 404);
    trackingId = trackingId || payment.provider_tracking_id || '';
    if (!trackingId) return json({ error: 'Pesapal tracking ID is not available for this payment yet.' }, 409);
    if (payment.provider_tracking_id && payment.provider_tracking_id !== trackingId) return json({ error: 'Pesapal tracking ID does not match this payment.' }, 400);

    const verified = await pesapalTransactionStatus(trackingId);
    if ((verified.merchant_reference || '') !== reference || Number(verified.amount) !== Number(payment.amount_kes) || (verified.currency || '').toUpperCase() !== 'KES') {
      return json({ error: 'Pesapal transaction details do not match the pending payment.' }, 400);
    }
    const paymentStatus = String(verified.payment_status_description || '').trim().toUpperCase();
    const metadata = {
      paymentStatus,
      amountKes: payment.amount_kes,
      paymentType: studentPayment ? 'student_subscription' : anonymousPayment ? 'anonymous_chat' : 'landlord_listing',
      plan: studentPayment?.subscription_plan ?? null,
      confirmationCode: verified.confirmation_code ?? null,
    };
    if (paymentStatus === 'PENDING') {
      return json(request.method === 'GET' ? acknowledgement(notificationType, trackingId, reference, 200) : { ...acknowledgement(notificationType, trackingId, reference, 200), ...metadata });
    }

    if (paymentStatus === 'COMPLETED' || paymentStatus === 'COMPLETE') {
      const paidAt = new Date().toISOString();
      if (studentPayment) {
        if (studentPayment.status !== 'succeeded') {
          const { error } = await admin.rpc('activate_student_subscription_payment', { p_reference: reference });
          if (error) throw new Error('Could not activate the verified student subscription.');
        }
        await admin.from('platform_payments').update({ payment_provider: 'pesapal', provider_tracking_id: trackingId }).eq('id', studentPayment.id);
      } else if (anonymousPayment) {
        if (anonymousPayment.status !== 'paid') {
          const { error } = await admin.rpc('cit_activate_anonymous_payment', { p_reference: reference });
          if (error) throw new Error('Could not activate the verified anonymous chat week.');
        }
        await admin.from('cit_anonymous_payments').update({ provider_tracking_id: trackingId }).eq('id', anonymousPayment.id);
      } else if (listingPayment) {
        const { error: revenueError } = await admin.from('platform_payments').upsert({
          payment_reference: reference, payment_type: 'landlord_listing', amount_kes: listingPayment.amount_kes,
          status: 'succeeded', user_id: listingPayment.landlord_user_id, paid_at: paidAt,
          payment_provider: 'pesapal', provider_tracking_id: trackingId,
        }, { onConflict: 'payment_reference' });
        if (revenueError) throw new Error('Could not record verified listing revenue.');
        const { error: paidError } = await admin.from('hostel_listing_payments').update({ status: 'paid', paid_at: paidAt, payment_provider: 'pesapal', provider_tracking_id: trackingId }).eq('id', listingPayment.id);
        if (paidError) throw new Error('Could not record verified listing payment.');
        const { error: listingError } = await admin.from('hostel_listings').update({ listing_status: 'approved', listing_review_note: null, listing_reviewed_at: null, listing_reviewed_by: null, updated_at: paidAt }).eq('id', listingPayment.hostel_id).in('listing_status', ['awaiting_payment', 'payment_in_progress', 'pending']);
        if (listingError) throw new Error('Could not publish the paid hostel listing.');
      }
    } else if (['FAILED', 'REVERSED', 'INVALID'].includes(paymentStatus)) {
      if (studentPayment && studentPayment.status === 'pending') {
        await admin.from('platform_payments').update({ status: 'failed', provider_tracking_id: trackingId, payment_provider: 'pesapal' }).eq('id', studentPayment.id);
      } else if (anonymousPayment && anonymousPayment.status === 'pending') {
        await admin.from('cit_anonymous_payments').update({ status: 'failed', provider_tracking_id: trackingId }).eq('id', anonymousPayment.id);
      } else if (listingPayment && listingPayment.status === 'pending') {
        await admin.from('hostel_listing_payments').update({ status: 'failed', provider_tracking_id: trackingId, payment_provider: 'pesapal' }).eq('id', listingPayment.id);
        await admin.from('hostel_listings').update({ listing_status: 'awaiting_payment', updated_at: new Date().toISOString() }).eq('id', listingPayment.hostel_id).eq('listing_status', 'payment_in_progress');
      }
    }
    return json(request.method === 'GET' ? acknowledgement(notificationType, trackingId, reference, 200) : { ...acknowledgement(notificationType, trackingId, reference, 200), ...metadata });
  } catch (error) {
    console.error('Pesapal IPN verification failed:', error instanceof Error ? error.message : 'unknown error');
    return json({ error: 'Could not verify Pesapal payment.', status: 500 }, 500);
  }
});
