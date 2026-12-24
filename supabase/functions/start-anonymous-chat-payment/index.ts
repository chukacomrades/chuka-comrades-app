import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { normalizeKenyanPhone, submitPesapalOrder } from '../_shared/pesapal.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
function decode(value: string) { const normalized = value.replace(/-/g, '+').replace(/_/g, '/'); return atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')); }
async function verifyFirebase(token: string, projectId: string) {
  const parts = token.split('.'); if (parts.length !== 3) throw new Error('Sign in again to continue.');
  const header = JSON.parse(decode(parts[0])) as { alg?: string; kid?: string };
  const claims = JSON.parse(decode(parts[1])) as { aud?: string; iss?: string; sub?: string; exp?: number; iat?: number; email?: string };
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== 'RS256' || !header.kid || claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}` || !claims.sub || !claims.exp || claims.exp <= now || !claims.iat || claims.iat > now + 60) throw new Error('Your sign-in expired. Please sign in again.');
  const response = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!response.ok) throw new Error('Could not verify your sign-in. Please retry.');
  const set = await response.json() as { keys?: (JsonWebKey & { kid?: string })[] };
  const jwk = set.keys?.find((key) => key.kid === header.kid); if (!jwk) throw new Error('Firebase signing key was not found.');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const signature = Uint8Array.from(decode(parts[2]), (character) => character.charCodeAt(0));
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, new TextEncoder().encode(`${parts[0]}.${parts[1]}`))) throw new Error('Your sign-in could not be verified.');
  return claims;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'POST required.' }, 405);
  try {
    const match = (request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
    if (!match) return reply({ error: 'Sign in is required.' }, 401);
    const projectId = Deno.env.get('FIREBASE_PROJECT_ID');
    if (!projectId) return reply({ error: 'Firebase token verification is not configured.' }, 503);
    const user = await verifyFirebase(match[1], projectId);
    const { callbackUrl, cancellationUrl, billingPhone: requestedPhone } = await request.json();
    const billingPhone = normalizeKenyanPhone(requestedPhone);
    if (!billingPhone) return reply({ error: 'Enter a valid Kenyan mobile number for Pesapal checkout.' }, 400);
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const reference = `CIT-${crypto.randomUUID()}`;
    const origin = request.headers.get('origin') || 'https://bluetmobcompany-glitch.github.io';
    let safeCallback = origin;
    try { const candidate = new URL(callbackUrl); if (candidate.origin === origin) safeCallback = candidate.href; } catch { /* Use origin. */ }
    let safeCancel = safeCallback;
    try { const candidate = new URL(cancellationUrl); if (candidate.origin === origin) safeCancel = candidate.href; } catch { /* Use callback. */ }
    const { error: insertError } = await admin.from('cit_anonymous_payments').insert({ user_id: user.sub, reference, amount_kes: 30, status: 'pending' });
    if (insertError) throw new Error('Could not create the anonymous chat payment record.');
    try {
      const { redirectUrl, trackingId } = await submitPesapalOrder(admin, {
        id: reference, amountKes: 30, description: 'Chuka Comrades anonymous access · 7 days', callbackUrl: safeCallback, cancellationUrl: safeCancel,
        billingAddress: { email_address: user.email, phone_number: billingPhone, country_code: 'KE', first_name: 'Chuka', last_name: 'Comrade' },
      });
      await admin.from('cit_anonymous_payments').update({ authorization_url: redirectUrl, provider_tracking_id: trackingId }).eq('reference', reference);
      return reply({ authorizationUrl: redirectUrl, reference, amountKes: 30 });
    } catch (error) {
      await admin.from('cit_anonymous_payments').update({ status: 'failed' }).eq('reference', reference);
      throw error;
    }
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : 'Could not start payment.' }, 500);
  }
});
