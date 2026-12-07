import { describe, it, expect, vi, afterEach } from 'vitest'
import { sendEmail, getAdminEmails } from './email'

const send = (providers: { brevoKey?: string; resendKey?: string }) => sendEmail('a@x.com', 'A', 's', '<p/>', providers)
const respond = (...oks: boolean[]) => {
  const fetch = vi.fn()
  for (const ok of oks) fetch.mockResolvedValueOnce({ ok, text: async () => 'boom' })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => vi.unstubAllGlobals())

describe('sendEmail', () => {
  it('falls back to Resend when Brevo fails', async () => {
    const fetch = respond(false, true)
    expect(await send({ brevoKey: 'b', resendKey: 'r' })).toBe(true)
    expect(fetch.mock.calls[1][0]).toContain('resend')
  })

  it('reports failure when every provider fails or none is configured', async () => {
    respond(false, false)
    expect(await send({ brevoKey: 'b', resendKey: 'r' })).toBe(false)
    expect(await send({})).toBe(false)
  })
})

describe('getAdminEmails', () => {
  const client = (setting: string | null, admins: string[]) => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => Object.assign(
          Promise.resolve({ data: table === 'users' ? admins.map((email) => ({ email })) : null }),
          { maybeSingle: async () => ({ data: setting ? { value: setting } : null }) },
        ),
      }),
    }),
  })

  it('prefers the configured list, then admin users, then the fallback', async () => {
    expect(await getAdminEmails(client('"a@x.com, b@x.com"', ['c@x.com']))).toEqual(['a@x.com', 'b@x.com'])
    expect(await getAdminEmails(client(null, ['c@x.com']))).toEqual(['c@x.com'])
    expect(await getAdminEmails(client(null, []))).toHaveLength(1)
  })
})
