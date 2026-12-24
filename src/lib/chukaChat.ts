import { supabase } from './supabase'

export type ChatProfile = { user_id: string; username: string; avatar_path: string | null; invite_token: string }
export type ChatContact = { user_id: string; username: string; avatar_path: string | null; avatar_url: string | null }
export type ChatRequest = ChatContact & { request_id: string; created_at: string }
export type ChatMessage = { id: string; conversation_id: string; sender_id: string; body: string; created_at: string; read_at: string | null }

function db() {
  if (!supabase) throw new Error('Chuka Chat is not connected to Supabase yet.')
  return supabase
}

function mapUsernameError(message: string) {
  if (/duplicate key|unique/i.test(message)) return 'That username is already taken. Choose another one.'
  if (/violates check constraint/i.test(message)) return 'Use 3–24 characters: lowercase letters, numbers, dots, or underscores.'
  return message
}

export async function loadChatProfile(userId: string): Promise<ChatProfile | null> {
  const client = db()
  const { data, error } = await client.from('chuka_chat_profiles').select('user_id,username,avatar_path').eq('user_id', userId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const { data: invite, error: inviteError } = await client.from('chuka_chat_invite_tokens').select('invite_token').eq('user_id', userId).single()
  if (inviteError) throw new Error(inviteError.message)
  return { ...data, invite_token: invite.invite_token } as ChatProfile
}

export async function saveChatProfile(userId: string, username: string, avatarPath: string) {
  const client = db()
  const { data, error } = await client.from('chuka_chat_profiles').upsert(
    { user_id: userId, username: username.trim().toLowerCase(), avatar_path: avatarPath },
    { onConflict: 'user_id' },
  ).select('user_id,username,avatar_path').single()
  if (error) throw new Error(mapUsernameError(error.message))
  const { data: invite, error: inviteError } = await client.from('chuka_chat_invite_tokens').select('invite_token').eq('user_id', userId).single()
  if (inviteError) throw new Error(inviteError.message)
  return { ...data, invite_token: invite.invite_token } as ChatProfile
}

export async function uploadChatAvatar(userId: string, file: File) {
  const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
  const path = `${userId}/${crypto.randomUUID()}.${extension}`
  const { error } = await db().storage.from('chuka-chat-avatars').upload(path, file, { contentType: file.type, upsert: false, cacheControl: '3600' })
  if (error) throw new Error(error.message)
  return path
}

export async function signedChatAvatar(path: string | null) {
  if (!path) return null
  const { data, error } = await db().storage.from('chuka-chat-avatars').createSignedUrl(path, 3600)
  if (error) return null
  return data.signedUrl
}

async function withAvatar<T extends { user_id: string; username: string; avatar_path: string | null }>(items: T[]): Promise<(T & { avatar_url: string | null })[]> {
  return Promise.all(items.map(async (item) => ({ ...item, avatar_url: await signedChatAvatar(item.avatar_path) })))
}

export async function loadChatFriends(userId: string): Promise<ChatContact[]> {
  const { data: rows, error } = await db().rpc('chuka_chat_list_friends')
  if (error) throw new Error(error.message)
  const profiles = ((rows ?? []) as Omit<ChatContact, 'avatar_url'>[]).filter((profile) => profile.user_id !== userId)
  return withAvatar(profiles)
}

export async function loadIncomingChatRequests(userId: string): Promise<ChatRequest[]> {
  const { data: requests, error } = await db().from('chuka_chat_friend_requests').select('id,from_user,created_at').eq('to_user', userId).eq('status', 'pending').order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  const ids = (requests ?? []).map((request) => request.from_user as string)
  if (!ids.length) return []
  const { data: profiles, error: profileError } = await db().from('chuka_chat_profiles').select('user_id,username,avatar_path').in('user_id', ids)
  if (profileError) throw new Error(profileError.message)
  const mapped = new Map((profiles ?? []).map((profile) => [profile.user_id, profile]))
  return withAvatar((requests ?? []).flatMap((request) => {
    const profile = mapped.get(request.from_user)
    return profile ? [{ ...profile, request_id: request.id, created_at: request.created_at }] : []
  }) as ChatRequest[])
}

export async function lookupChatInvite(token: string): Promise<{ user_id: string; username: string } | null> {
  const { data, error } = await db().rpc('chuka_chat_lookup_invite', { p_token: token })
  if (error) throw new Error(error.message)
  return (data?.[0] as { user_id: string; username: string } | undefined) ?? null
}

export async function sendChatFriendRequest(token: string) {
  const { error } = await db().rpc('chuka_chat_send_friend_request', { p_token: token })
  if (error) throw new Error(error.message)
}

export async function replyChatFriendRequest(requestId: string, accept: boolean) {
  const { error } = await db().rpc('chuka_chat_reply_friend_request', { p_request_id: requestId, p_accept: accept })
  if (error) throw new Error(error.message)
}

export async function openChatConversation(friendUid: string): Promise<string> {
  const { data, error } = await db().rpc('chuka_chat_open_conversation', { p_friend_uid: friendUid })
  if (error) throw new Error(error.message)
  return data as string
}

export async function loadChatMessages(conversationId: string): Promise<ChatMessage[]> {
  const { data, error } = await db().from('chuka_chat_messages').select('id,conversation_id,sender_id,body,created_at,read_at')
    .eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(100)
  if (error) throw new Error(error.message)
  return ((data ?? []) as ChatMessage[]).reverse()
}

export async function sendChatMessage(conversationId: string, body: string) {
  const { error } = await db().rpc('chuka_chat_send_message', { p_conversation_id: conversationId, p_body: body.trim() })
  if (error) throw new Error(error.message)
}

export async function markChatMessagesRead(conversationId: string) {
  const { error } = await db().rpc('chuka_chat_mark_read', { p_conversation_id: conversationId })
  if (error) throw new Error(error.message)
}
