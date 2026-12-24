import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
})

function decodeJwtSubject(token: string): string {
  const part = token.split('.')[1]
  if (!part) throw new Error('Invalid Firebase ID token.')
  const normalized = part.replace(/-/g, '+').replace(/_/g, '/')
  const payload = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')))
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Firebase token has no subject.')
  return payload.sub
}
function sha256Hex(value: string): Promise<string> {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)).then((buf) =>
    [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''),
  )
}
function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4))
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
}
function normalizeKenyanPhone(value: unknown): string {
  let n = String(value || '').replace(/\D/g, '')
  if (n.startsWith('0')) n = `254${n.slice(1)}`
  if (!/^254[17]\d{8}$/.test(n)) throw new Error('Enter a valid Kenyan WhatsApp number.')
  return n
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  try {
    const authorization = req.headers.get('Authorization') || ''
    const firebaseToken = authorization.replace(/^Bearer\s+/i, '')
    if (!firebaseToken) return json({ error: 'Sign in before linking accounts.' }, 401)

    const url = Deno.env.get('SUPABASE_URL')!
    const publishableKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')!
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const userClient = createClient(url, publishableKey, {
      global: { headers: { Authorization: `Bearer ${firebaseToken}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    // This authenticated PostgREST call verifies the Firebase third-party JWT.
    const { data: canonicalId, error: identityError } = await userClient.rpc('sl_uid')
    if (identityError || !canonicalId) return json({ error: 'Your Firebase account is not authorised for Study Labs. Refresh your sign-in and try again.' }, 401)
    const firebaseUid = decodeJwtSubject(firebaseToken)
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const body = await req.json()

    if (body.action === 'create_whatsapp_link_code') {
      const phone = normalizeKenyanPhone(body.phoneE164)
      const { data: currentLink, error: lookupError } = await admin
        .from('sl_identity_links').select('student_id')
        .eq('identity_type', 'whatsapp').eq('identity_value', phone).maybeSingle()
      if (lookupError) throw lookupError
      if (currentLink && currentLink.student_id !== canonicalId) throw new Error('That WhatsApp number is already linked to another Study Labs profile.')
      const code = randomCode()
      const hash = await sha256Hex(code)
      const { error } = await admin.from('sl_whatsapp_link_codes').insert({
        code_hash: hash, student_id: canonicalId, purpose: 'link_whatsapp',
        expected_phone_e164: phone,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      })
      if (error) throw error
      return json({ code, expiresInMinutes: 10, whatsappNumber: phone })
    }

    if (body.action === 'consume_firebase_link_code') {
      const code = String(body.code || '').trim().toUpperCase()
      if (!/^[A-F0-9]{8}$/.test(code)) throw new Error('Enter the 8-character code sent by the Study Labs WhatsApp agent.')
      const hash = await sha256Hex(code)
      const { data: linkCode, error: codeError } = await admin.from('sl_whatsapp_link_codes')
        .select('id,student_id,expected_firebase_uid,expires_at,consumed_at,attempts')
        .eq('code_hash', hash).eq('purpose', 'link_firebase').is('consumed_at', null).maybeSingle()
      if (codeError) throw codeError
      if (!linkCode) {
        const { data: activeCodes, error: activeError } = await admin.from('sl_whatsapp_link_codes')
          .select('id,attempts').eq('student_id', canonicalId).eq('purpose', 'link_firebase')
          .is('consumed_at', null).gt('expires_at', new Date().toISOString())
        if (activeError) throw activeError
        for (const item of activeCodes || []) {
          const attempts = Math.min(10, Number(item.attempts || 0) + 1)
          await admin.from('sl_whatsapp_link_codes').update({
            attempts, ...(attempts >= 5 ? { consumed_at: new Date().toISOString() } : {}),
          }).eq('id', item.id)
        }
        throw new Error('The code is invalid, expired or already used. Generate a new code in WhatsApp.')
      }
      if (Number(linkCode.attempts || 0) >= 5 || new Date(linkCode.expires_at).getTime() < Date.now()) throw new Error('The code has expired or reached its attempt limit. Generate a new code in WhatsApp.')
      if (linkCode.expected_firebase_uid && linkCode.expected_firebase_uid !== firebaseUid) throw new Error('This code was generated for a different Firebase account.')
      const { data: existing, error: existingError } = await admin.from('sl_identity_links')
        .select('student_id').eq('identity_type', 'firebase').eq('identity_value', firebaseUid).maybeSingle()
      if (existingError) throw existingError
      if (existing && existing.student_id !== linkCode.student_id) throw new Error('This Firebase account is already linked to another Study Labs profile.')
      if (!existing) {
        const { error: insertError } = await admin.from('sl_identity_links').insert({
          student_id: linkCode.student_id, identity_type: 'firebase', identity_value: firebaseUid,
        })
        if (insertError) throw insertError
      }
      const { error: consumeError } = await admin.from('sl_whatsapp_link_codes')
        .update({ consumed_at: new Date().toISOString() }).eq('id', linkCode.id)
      if (consumeError) throw consumeError
      return json({ linked: true })
    }

    return json({ error: 'Unknown identity-link action.' }, 400)
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Account linking failed.' }, 400)
  }
})
