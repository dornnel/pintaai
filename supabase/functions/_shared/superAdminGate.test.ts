import { describe, it, expect } from 'vitest'
import { superAdminGate } from './superAdminGate'

const users = async (token: string) => (token === 'anon-key' ? null : token)
const supers = async (id: string) => id === 'boss'

describe('superAdminGate', () => {
  it('rejects a missing header and the public anon key', async () => {
    expect(await superAdminGate(null, users, supers)).toBe(401)
    expect(await superAdminGate('Bearer anon-key', users, supers)).toBe(401)
  })

  it('rejects a signed-in user who is not a super admin', async () => {
    expect(await superAdminGate('Bearer someone', users, supers)).toBe(403)
  })

  it('accepts a super admin', async () => {
    expect(await superAdminGate('Bearer boss', users, supers)).toBe(200)
  })
})
