import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
function decode(value: string) { const normalized = value.replace(/-/g, '+').replace(/_/g, '/'); return atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')); }
async function verifyFirebase(token: string, projectId: string) {
  const parts = token.split('.'); if (parts.length !== 3) throw new Error('Sign in again to continue.');
  const header = JSON.parse(decode(parts[0])) as { alg?: string; kid?: string };
  const claims = JSON.parse(decode(parts[1])) as { aud?: string; iss?: string; sub?: string; exp?: number; iat?: number };
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== 'RS256' || !header.kid || claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}` || !claims.sub || !claims.exp || claims.exp <= now || !claims.iat || claims.iat > now + 60) throw new Error('Your sign-in expired. Please sign in again.');
  const response = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!response.ok) throw new Error('Could not verify your sign-in. Please retry.');
  const keys = (await response.json() as { keys?: (JsonWebKey & { kid?: string })[] }).keys ?? [];
  const jwk = keys.find((key) => key.kid === header.kid); if (!jwk) throw new Error('Firebase signing key was not found.');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const signature = Uint8Array.from(decode(parts[2]), (character) => character.charCodeAt(0));
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, new TextEncoder().encode(`${parts[0]}.${parts[1]}`))) throw new Error('Your sign-in could not be verified.');
  return claims.sub;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return reply({ error: 'POST required.' }, 405);
  try {
    const match = (request.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
    if (!match) return reply({ error: 'Sign in is required.' }, 401);
    const projectId = Deno.env.get('FIREBASE_PROJECT_ID'); if (!projectId) return reply({ error: 'Firebase token verification is not configured.' }, 503);
    const userId = await verifyFirebase(match[1], projectId);
    const { messageId } = await request.json();
    if (!Number.isInteger(messageId)) return reply({ error: 'A valid message is required.' }, 400);
    const url = Deno.env.get('SUPABASE_URL')!;
    const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { data: message, error: messageError } = await service.from('cit_messages').select('attachment_url, kind, view_once, user_id, visibility').eq('id', messageId).maybeSingle();
    if (messageError || !message || !message.view_once || message.visibility !== 'public' || message.user_id === userId || !message.attachment_url) return reply({ error: 'This view-once media is unavailable.' }, 404);
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${match[1]}` } } });
    const { data: opened, error: openError } = await userClient.rpc('cit_open_view_once', { p_message_id: messageId });
    if (openError || opened !== true) return reply({ error: 'This media has already been opened.' }, 409);
    const { data: signed, error: signError } = await service.storage.from('cit-chat-uploads').createSignedUrl(message.attachment_url, 45);
    if (signError || !signed?.signedUrl) return reply({ error: 'Could not open this media.' }, 500);
    return reply({ url: signed.signedUrl, kind: message.kind });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : 'Could not open this media.' }, 500);
  }
});
