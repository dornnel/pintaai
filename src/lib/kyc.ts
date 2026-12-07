import { supabase } from './supabase'

const BUCKET = 'pintae-kyc'

export async function signedKycUrl(path: string | null | undefined): Promise<string> {
  if (!path) return ''
  if (path.startsWith('http')) return path
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600)
  if (error) console.error('KYC link error:', error)
  return data?.signedUrl ?? ''
}

export async function uploadPrivateDocument(file: File, painterId: string, type: string): Promise<string | null> {
  const path = `${painterId}/${type}-${Date.now()}.${file.name.split('.').pop()}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file)
  if (error) { console.error('KYC upload error:', error); return null }
  return path
}

export async function loadOwnPrivateFields() {
  const { data, error } = await supabase.rpc('my_painter_private')
  if (error) console.error('Private painter data error:', error)
  const row = (data as Record<'cpf' | 'full_address' | 'document_photo_url' | 'selfie_with_doc_url' | 'kyc_rejection_reason', string | null>[] | null)?.[0]
  if (!row) return {}
  return {
    cpf: row.cpf ?? undefined,
    full_address: row.full_address ?? undefined,
    kyc_rejection_reason: row.kyc_rejection_reason ?? undefined,
    document_photo_url: await signedKycUrl(row.document_photo_url),
    selfie_with_doc_url: await signedKycUrl(row.selfie_with_doc_url),
  }
}
