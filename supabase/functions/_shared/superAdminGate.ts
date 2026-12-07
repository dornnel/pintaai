export async function superAdminGate(
  authorization: string | null,
  getAuthUserId: (token: string) => Promise<string | null>,
  isSuperAdmin: (authUserId: string) => Promise<boolean>,
): Promise<200 | 401 | 403> {
  const token = authorization?.replace(/^Bearer\s+/i, '')
  const authUserId = token ? await getAuthUserId(token) : null
  if (!authUserId) return 401
  return (await isSuperAdmin(authUserId)) ? 200 : 403
}
