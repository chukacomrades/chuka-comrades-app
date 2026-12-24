import { supabase } from './supabase';

const fileExtensions: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export async function uploadPaymentProof(userId: string, file: File) {
  if (!supabase) throw new Error('Supabase is not connected.');
  if (!fileExtensions[file.type]) throw new Error('Choose a JPG, PNG, WebP, or PDF receipt.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Receipt files must be 5 MB or smaller.');
  const path = `${userId}/${crypto.randomUUID()}.${fileExtensions[file.type]}`;
  const { error } = await supabase.storage.from('room-payment-proofs').upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return path;
}

export async function removePaymentProof(path: string) {
  if (!supabase) return;
  await supabase.storage.from('room-payment-proofs').remove([path]);
}

export async function createPaymentProofLink(path: string) {
  if (!supabase) throw new Error('Supabase is not connected.');
  const { data, error } = await supabase.storage.from('room-payment-proofs').createSignedUrl(path, 300);
  if (error) throw error;
  return data.signedUrl;
}