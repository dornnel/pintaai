export type Caller =
  | { kind: 'service' }
  | { kind: 'anonymous' }
  | { kind: 'user'; userId: string | null; roles: string[]; isSuperAdmin: boolean }

export interface Profile {
  id: string
  role: string | null
  roles: string[] | null
  is_super_admin: boolean | null
}

export interface CallerSources {
  serviceKey: string
  getAuthUserId(token: string): Promise<string | null>
  getProfile(authUserId: string): Promise<Profile | null>
}

export async function identifyCaller(authorization: string | null, sources: CallerSources): Promise<Caller> {
  const token = authorization?.replace(/^Bearer\s+/i, '')
  if (!token) return { kind: 'anonymous' }
  if (sources.serviceKey && token === sources.serviceKey) return { kind: 'service' }
  const authUserId = await sources.getAuthUserId(token)
  if (!authUserId) return { kind: 'anonymous' }
  const profile = await sources.getProfile(authUserId)
  const roles = [profile?.role, ...(profile?.roles ?? [])].filter((r): r is string => !!r)
  return { kind: 'user', userId: profile?.id ?? null, roles, isSuperAdmin: profile?.is_super_admin === true }
}

export const isAdmin = (caller: Caller) => caller.kind === 'user' && caller.roles.includes('admin')
export const isSuperAdmin = (caller: Caller) => caller.kind === 'user' && caller.isSuperAdmin

interface AuthClient {
  auth: { getUser(token: string): PromiseLike<{ data: { user: { id: string } | null } }> }
  from(table: string): unknown
}

export function supabaseSources(client: unknown, serviceKey: string): CallerSources {
  const sb = client as AuthClient
  return {
    serviceKey,
    getAuthUserId: async (token) => (await sb.auth.getUser(token)).data.user?.id ?? null,
    getProfile: async (authUserId) => {
      const query = sb.from('users') as {
        select(columns: string): { eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: Profile | null }> } }
      }
      return (await query.select('id, role, roles, is_super_admin').eq('auth_user_id', authUserId).maybeSingle()).data
    },
  }
}
