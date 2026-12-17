import { test, expect, type Page } from '@playwright/test'

// Todo o Supabase é interceptado: nada é lido nem gravado no banco real.
const PUBLIC = ['/', '/chat', '/login', '/marketplace', '/visualizar-cor', '/pintura/campeche',
  '/termos', '/privacidade', '/calculadora', '/ferramentas', '/clube', '/pintores']

const CUSTOMER = ['', '/pedidos', '/contratos', '/avaliacoes', '/perfil'].map(p => `/minha-area${p}`)
const PAINTER = ['', '/solicitacoes', '/propostas', '/pedidos', '/avaliacoes', '/perfil', '/ferramentas', '/assinatura']
  .map(p => `/portal/pintor${p}`)
const ADMIN = ['', '/requests', '/requests/x', '/painters', '/painters/x', '/moderation', '/payments', '/users', '/reviews', '/permissions',
  '/cms', '/crm', '/leads', '/leads/x', '/conversations', '/products', '/promotions', '/subscriptions', '/ads', '/ia', '/agent', '/ai',
  '/audit', '/settings'].map(p => `/admin${p}`)

const PROFILE = {
  id: 'u1', auth_user_id: 'auth1', role: 'admin', roles: ['admin', 'painter', 'customer'], name: 'Teste Interno',
  phone: '48999999999', cpf: null, status: 'active', email: 'teste@example.com', is_super_admin: true, created_at: '2026-01-01T12:00:00Z',
}

const PAINTER_ROW = {
  id: 'p1', user_id: 'u1', verification_status: 'verified', availability_status: 'available', service_types: [], neighborhoods: [],
  created_at: '2026-01-01T12:00:00Z', user: PROFILE,
}

async function mockBackend(page: Page, signedIn: boolean) {
  await page.route(/supabase\.co/, async route => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const url = request.url()
    const single = (request.headers()['accept'] ?? '').includes('vnd.pgrst.object')
    if (url.includes('/auth/v1/user')) return route.fulfill({ json: { id: 'auth1', email: PROFILE.email, aud: 'authenticated' }, headers })
    if (url.includes('/rest/v1/users') && signedIn) return route.fulfill({ json: single ? PROFILE : [PROFILE], headers })
    if (url.includes('/rest/v1/painters') && signedIn) return route.fulfill({ json: single ? PAINTER_ROW : [PAINTER_ROW], headers })
    if (single) return route.fulfill({ status: 406, json: { code: 'PGRST116', message: 'no rows' }, headers })
    return route.fulfill({ json: [], headers: { ...headers, 'content-range': '0-0/0' } })
  })
  await page.routeWebSocket(/supabase\.co/, () => {})
  await page.addInitScript(([session, withSession]) => {
    localStorage.setItem('pintae_cookie_consent', 'essential')
    if (withSession) localStorage.setItem('sb-tuhdvinudqcfvevirfth-auth-token', session as string)
  }, [JSON.stringify({
    access_token: 'e30.eyJzdWIiOiJhdXRoMSIsImV4cCI6NDEwMDAwMDAwMH0.x', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4100000000,
    user: { id: 'auth1', email: PROFILE.email, aud: 'authenticated' },
  }), signedIn] as const)
}

async function visitAll(page: Page, routes: string[]) {
  const failures: string[] = []
  let current = ''
  page.on('pageerror', e => failures.push(`${current}: ${e.message}`))
  for (const route of routes) {
    current = route
    await page.goto(route)
    await page.waitForTimeout(700)
    const path = new URL(page.url()).pathname
    if (path !== route) failures.push(`${route}: redirected to ${path}`)
    if ((await page.locator('#root').innerText()).trim().length < 10) failures.push(`${route}: blank screen`)
  }
  expect(failures).toEqual([])
}

test('public screens render for a visitor', async ({ page }) => {
  await mockBackend(page, false)
  await visitAll(page, PUBLIC)
})

for (const [area, routes] of Object.entries({ customer: CUSTOMER, painter: PAINTER, admin: ADMIN })) {
  test(`${area} screens render for a signed-in user`, async ({ page }) => {
    test.setTimeout(120_000)
    await mockBackend(page, true)
    await visitAll(page, routes)
  })
}

test('painter directory renders for a visitor who cannot read painter names', async ({ page }) => {
  await mockBackend(page, false)
  await page.route(/rest\/v1\/painters/, route => route.fulfill({
    json: [{ ...PAINTER_ROW, user: null, specialties: [], score: null }],
    headers: { 'access-control-allow-origin': '*' },
  }))
  await page.goto('/pintores')
  await expect(page.getByText('Pintor parceiro').first()).toBeVisible()
})

test('admin can open the visit rules tab, edit a rule and save it', async ({ page }) => {
  await mockBackend(page, true)
  const saved: unknown[] = []
  await page.route(/rest\/v1\/platform_settings/, async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (route.request().method() === 'POST') { saved.push(route.request().postDataJSON()); return route.fulfill({ status: 201, headers }) }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const rules = { threshold: 3, rules: [{ id: 'casa', label: 'Casa', field: 'property_type', op: 'contains', value: 'casa', effect: 'points', points: 3 }] }
    return route.fulfill({ json: { value: rules }, headers })
  })
  await page.route(/rest\/v1\/agent_configs/, route => route.fulfill({
    json: { id: 'c1', name: 'Agente', version: 1, active: true, system_prompt: 'x', model: 'gpt-4o', temperature: 0.7, max_tokens: 500, tools_enabled: [], skills_enabled: [] },
    headers: { 'access-control-allow-origin': '*' },
  }))
  await page.goto('/admin/agent')
  await page.getByRole('button', { name: 'Visita técnica' }).click()
  await expect(page.getByText('não pergunta')).toBeVisible()
  await page.getByLabel('Pontos').fill('5')
  await page.getByRole('button', { name: 'Salvar regras' }).click()
  await expect(page.getByRole('button', { name: 'Salvo!' }).last()).toBeVisible()
  expect(JSON.stringify(saved)).toContain('"points":5')
})
