export const FROM_NAME = 'Pinte Rápido Floripa'
export const APP_URL = 'https://pinterapido.com.br'
const FROM_EMAIL = 'noreply@agenscia.com'
const FALLBACK_ADMIN_EMAIL = 'andre@agenscia.com'

export interface Providers {
  brevoKey?: string
  resendKey?: string
}

const envProviders = (): Providers => {
  const env = (globalThis as unknown as { Deno: { env: { get(name: string): string | undefined } } }).Deno.env
  return { brevoKey: env.get('BREVO_API_KEY'), resendKey: env.get('RESEND_API_KEY') }
}

async function post(provider: string, url: string, headers: Record<string, string>, body: unknown): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.ok) return true
    console.error(`${provider} error:`, await res.text())
  } catch (err) {
    console.error(`${provider} failed:`, err)
  }
  return false
}

export async function sendEmail(
  to: string,
  toName: string,
  subject: string,
  html: string,
  { brevoKey, resendKey }: Providers = envProviders(),
): Promise<boolean> {
  if (brevoKey && await post('Brevo', 'https://api.brevo.com/v3/smtp/email', { 'api-key': brevoKey }, {
    sender: { name: FROM_NAME, email: FROM_EMAIL },
    to: [{ email: to, name: toName }],
    subject,
    htmlContent: html,
  })) return true

  if (resendKey && await post('Resend', 'https://api.resend.com/emails', { Authorization: `Bearer ${resendKey}` }, {
    from: `${FROM_NAME} <${FROM_EMAIL}>`,
    to,
    subject,
    html,
  })) return true

  if (!brevoKey && !resendKey) console.warn('No email provider configured (set BREVO_API_KEY or RESEND_API_KEY)')
  return false
}

// `any` here would hide schema mistakes; the callers use differently typed supabase-js builds
interface SettingsClient {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): PromiseLike<{ data: unknown }> & {
        maybeSingle(): PromiseLike<{ data: unknown }>
      }
    }
  }
}

export async function getAdminEmails(client: unknown): Promise<string[]> {
  const sb = client as SettingsClient
  try {
    const { data: setting } = await sb.from('platform_settings').select('value').eq('key', 'admin_notification_emails').maybeSingle()
    const value = (setting as { value?: unknown } | null)?.value
    if (value) {
      const emails = String(value).replace(/^"|"$/g, '').split(',').map((e) => e.trim()).filter((e) => e.includes('@'))
      if (emails.length > 0) return emails
    }
    const { data: admins } = await sb.from('users').select('email').eq('role', 'admin')
    const emails = ((admins ?? []) as { email: string | null }[]).map((a) => a.email).filter((e): e is string => !!e)
    if (emails.length > 0) return emails
  } catch (err) {
    console.error('getAdminEmails error:', err)
  }
  return [FALLBACK_ADMIN_EMAIL]
}
