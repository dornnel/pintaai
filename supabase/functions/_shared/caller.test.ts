import { describe, it, expect } from 'vitest'
import { identifyCaller, isAdmin, isSuperAdmin, type CallerSources } from './caller'
import { signupRole, withoutMarkup } from './untrusted'

const sources: CallerSources = {
  serviceKey: 'service-key',
  getAuthUserId: async (token) => (token === 'anon-key' ? null : token),
  getProfile: async (id) => ({
    id, role: id === 'boss' ? 'admin' : 'customer', roles: null, is_super_admin: id === 'boss',
  }),
}
const who = (header: string | null) => identifyCaller(header, sources)

describe('identifyCaller', () => {
  it('treats a missing header and the public anon key as anonymous', async () => {
    expect((await who(null)).kind).toBe('anonymous')
    expect((await who('Bearer anon-key')).kind).toBe('anonymous')
  })

  it('recognises server-to-server calls', async () => {
    expect((await who('Bearer service-key')).kind).toBe('service')
  })

  it('separates customers from admins', async () => {
    expect(isAdmin(await who('Bearer someone'))).toBe(false)
    expect(isAdmin(await who('Bearer boss'))).toBe(true)
    expect(isSuperAdmin(await who('Bearer boss'))).toBe(true)
  })
})

describe('untrusted input', () => {
  it('never lets a visitor sign up as admin', () => {
    expect(signupRole('admin')).toBe('customer')
    expect(signupRole(undefined)).toBe('customer')
    expect(signupRole('painter')).toBe('painter')
  })

  it('removes markup from nested values', () => {
    expect(withoutMarkup({ name: '<a href=x>Ana</a>', tags: ['<b>'], n: 2 })).toEqual({ name: 'a href=xAna/a', tags: ['b'], n: 2 })
  })
})
