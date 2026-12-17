import { test, expect, type Page } from '@playwright/test'

// Todo o Supabase é interceptado: nada é gravado no banco real.
const base = {
  branch: 'client', active: true, enabled: true, editable: true, quick_replies: null as string[] | null,
  step_type: 'quick_reply', validation_type: 'none', skippable: false, use_ai_transition: false,
  is_core_field: true, multi_select: false, condition_key: null as string | null, condition_value: null as string | null,
}
const row = (step_key: string, order_index: number, field_key: string, question_template: string, extra: Partial<typeof base> = {}) =>
  ({ ...base, id: step_key, step_key, order_index, field_key, question_template, ...extra })

const STEPS = [
  row('role_select', 0, 'role', 'Olá! Como posso te ajudar?', { step_type: 'text', quick_replies: ['🏠 Pintura interna'] }),
  row('neighborhood', 3, 'neighborhood', 'Qual **bairro**?', { quick_replies: ['Campeche', 'Rio Tavares', 'Outro bairro'] }),
  row('property_type', 4, 'property_type', 'Qual o **imóvel**?', { quick_replies: ['Apartamento', 'Casa'] }),
  row('property_scope', 4.5, 'property_scope', 'Interna, externa ou ambas?', { quick_replies: ['Apenas interna', 'Apenas externa'], condition_key: 'property_type', condition_value: 'Casa' }),
  row('lead_name', 12.5, 'name', 'Qual o seu nome?', { step_type: 'text', validation_type: 'name' }),
  row('lead_email', 13, 'email', 'Qual o seu e-mail?', { step_type: 'text', validation_type: 'email' }),
  row('painter_name', 1, 'name', 'Pintor, seu nome?', { branch: 'painter', step_type: 'text', validation_type: 'name' }),
  row('painter_email', 2, 'email', 'Pintor, seu e-mail?', { branch: 'painter', step_type: 'text', validation_type: 'email' }),
  row('painter_experience', 6, 'painter_experience', 'Experiência?', { branch: 'painter', quick_replies: ['1 a 3 anos'] }),
  row('confirmation', 15, 'confirmed', '{{summary}}\n\nPodemos enviar?', { quick_replies: ['✅ Confirmar e enviar', '✏️ Corrigir algum dado'] }),
]

const COLLECTED = {
  name: 'Maria Teste', neighborhood: 'Campeche', property_type: 'Casa', property_scope: 'Apenas externa',
  area_m2: '25–50 m²', context_notes: ['Casa antiga'],
}
const VISIT_NOTICE = 'Pelo porte do serviço, o pintor vai combinar com você uma visita técnica ou videochamada para fechar o orçamento.'

async function mockBackend(page: Page, saveResults: object[]) {
  const finalSaves: { data: Record<string, unknown> }[] = []
  await page.route(/supabase\.co/, async route => {
    const url = route.request().url()
    const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null
    const json = (value: unknown) => route.fulfill({ json: value, headers: { 'access-control-allow-origin': '*' } })
    if (route.request().method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    }
    if (url.includes('agent_flow_steps')) return json(STEPS)
    if (url.includes('/functions/v1/agent-chat')) {
      if (body.action === 'chat_turn') return json({ message: 'Já tenho tudo!', collected_data: COLLECTED, ready_for_summary: true })
      if (body.action === 'evaluate_visit') return json({ required: true, score: 3, reasons: ['Casa ou residência'], notice: VISIT_NOTICE })
      return json({})
    }
    if (url.includes('/functions/v1/save-lead')) {
      if (body.partial) return json({ protocol: 'PT-TEST' })
      finalSaves.push(body)
      return json(saveResults[finalSaves.length - 1])
    }
    if (url.includes('/functions/v1/send-notification-email')) return json({ ok: true, client_sent: true })
    return json([])
  })
  return finalSaves
}

test('visitor is told about the visit without being asked, gives only an e-mail, and only sees success after saving', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  const saves = await mockBackend(page, [{ protocol: 'PT-TEST', error: 'insert failed' }, { protocol: 'PT-TEST' }])

  const click = (name: string) => page.getByRole('button', { name, exact: true }).last().click()
  const sees = (text: string | RegExp) => expect(page.getByText(text).last()).toBeVisible({ timeout: 10_000 })
  const type = async (value: string) => {
    await page.locator('textarea').fill(value)
    await expect(page.locator('textarea')).toHaveValue(value)
    await page.locator('textarea').press('Enter')
    await expect(page.locator('textarea')).toHaveValue('')
  }

  await page.addInitScript(() => localStorage.setItem('pintae_cookie_consent', 'essential'))
  await page.goto('/chat')
  await click('🏠 Pintura interna')
  await sees('Resumo da sua solicitação')
  await sees(/Visita técnica: o pintor vai combinar com você/)
  await sees('Anotado na conversa: Casa antiga')

  await click('✏️ Corrigir algum dado')
  await expect(page.getByRole('button', { name: '🏡 Visita técnica', exact: true })).toHaveCount(0)
  await click('🏗️ Área')
  await sees('Interna, externa ou ambas?')
  await click('Apenas interna')
  await sees('Resumo da sua solicitação')

  await click('✅ Está certo, continuar')
  await expect(page.getByText('Qual o seu nome?')).toHaveCount(0)
  await sees('Qual o seu e-mail?')
  await type('email-errado')
  await sees(/não parece um e-mail válido/)
  await type('Maria@Teste.com')
  await expect(page.getByText('E o seu WhatsApp?')).toHaveCount(0)
  await sees('Podemos enviar?')

  await click('✏️ Corrigir algum dado')
  await click('📍 Bairro')
  await click('Rio Tavares')
  await sees('Podemos enviar?')

  await click('✅ Confirmar e enviar')
  await sees('Seu pedido ainda não foi enviado.')
  await expect(page.getByText('Pedido enviado com sucesso!')).toHaveCount(0)

  await click('🔄 Tentar enviar novamente')
  await sees('Pedido enviado com sucesso!')
  await sees('maria@teste.com')
  await sees(/uma visita técnica ou videochamada/)

  expect(saves).toHaveLength(2)
  expect(saves[1].data).toMatchObject({ name: 'Maria Teste', email: 'maria@teste.com', neighborhood: 'Rio Tavares', area_m2: 38 })
  expect(saves[1].data).not.toHaveProperty('context_notes')
  expect((saves[1] as unknown as { custom_fields: Record<string, string> }).custom_fields.observacoes_conversa).toBe('Casa antiga')
  expect(errors).toEqual([])
})

test('painter signup reaches the final registration link', async ({ page }) => {
  await mockBackend(page, [])
  await page.addInitScript(() => localStorage.setItem('pintae_cookie_consent', 'essential'))
  await page.goto('/chat')
  const send = async (value: string, expected: string) => {
    await page.locator('textarea').fill(value)
    await page.locator('textarea').press('Enter')
    await expect(page.getByText(expected).last()).toBeVisible({ timeout: 10_000 })
  }
  await expect(page.getByText('Olá! Como posso te ajudar?')).toBeVisible()
  await send('Quero ser pintor cadastrado', 'Pintor, seu nome?')
  await send('João Pintor', 'Pintor, seu e-mail?')
  await send('joao@teste.com', 'Experiência?')
  await page.getByRole('button', { name: '1 a 3 anos' }).click()
  await expect(page.getByRole('link', { name: /Finalizar cadastro de pintor/ })).toBeVisible()
})

test('shows an error with retry when the assistant is unavailable', async ({ page }) => {
  await mockBackend(page, [])
  let calls = 0
  await page.route(/functions\/v1\/agent-chat/, route => {
    if (route.request().method() === 'POST' && ++calls === 1) {
      return route.fulfill({ status: 500, json: {}, headers: { 'access-control-allow-origin': '*' } })
    }
    return route.fallback()
  })
  await page.addInitScript(() => localStorage.setItem('pintae_cookie_consent', 'essential'))
  await page.goto('/chat')
  await page.getByRole('button', { name: '🏠 Pintura interna' }).click()
  await expect(page.getByText('Não consegui processar sua resposta')).toBeVisible()
  await page.getByRole('button', { name: '🔄 Tentar novamente' }).click()
  await expect(page.getByText('Resumo da sua solicitação')).toBeVisible({ timeout: 10_000 })
})

test('returning visitor starts from zero instead of inheriting the previous conversation', async ({ page }) => {
  await mockBackend(page, [])
  const memory = new Map<string, object>()
  const sessions: string[] = []
  await page.route(/functions\/v1\/agent-chat/, route => {
    const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null
    if (body?.action !== 'chat_turn') return route.fallback()
    sessions.push(body.session_id)
    const collected = { ...memory.get(body.session_id), ...(body.message === 'Oi' ? {} : COLLECTED) }
    memory.set(body.session_id, collected)
    const ready = Object.keys(collected).length > 0
    return route.fulfill({
      json: { message: ready ? 'Já tenho tudo!' : 'Em qual bairro?', collected_data: collected, ready_for_summary: ready },
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  await page.addInitScript(() => localStorage.setItem('pintae_cookie_consent', 'essential'))

  await page.goto('/chat')
  await page.getByRole('button', { name: '🏠 Pintura interna' }).click()
  await expect(page.getByText('Resumo da sua solicitação')).toBeVisible({ timeout: 10_000 })

  await page.reload()
  await expect(page.getByText('Olá! Como posso te ajudar?')).toBeVisible()
  await page.locator('textarea').fill('Oi')
  await page.locator('textarea').press('Enter')
  await expect(page.getByText('Em qual bairro?')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('Resumo da sua solicitação')).toHaveCount(0)
  expect(new Set(sessions).size).toBe(2)
})

for (const [name, choose] of [['confirms a typed', 'confirm'], ['picks "Outro bairro" and types a', 'other']] as const) {
  test(`visitor ${name} neighborhood the assistant does not know without getting stuck`, async ({ page }) => {
    await mockBackend(page, [])
    await page.route(/functions\/v1\/agent-chat/, route => {
      const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null
      if (body?.action !== 'chat_turn') return route.fallback()
      const known = body.collected_data.neighborhood
      return route.fulfill({
        json: known
          ? { message: `Anotado: ${known}`, collected_data: body.collected_data, ready_for_summary: false }
          : { message: 'Em qual bairro?', quick_replies: ['Campeche', 'Outro bairro'], collected_data: body.collected_data, ready_for_summary: false },
        headers: { 'access-control-allow-origin': '*' },
      })
    })
    await page.addInitScript(() => localStorage.setItem('pintae_cookie_consent', 'essential'))
    const type = async (value: string) => {
      await page.locator('textarea').fill(value)
      await page.locator('textarea').press('Enter')
    }

    await page.goto('/chat')
    await expect(page.getByText('Olá! Como posso te ajudar?')).toBeVisible()
    await type('Oi')
    await expect(page.getByText('Em qual bairro?')).toBeVisible({ timeout: 10_000 })
    if (choose === 'other') {
      await page.getByRole('button', { name: 'Outro bairro', exact: true }).click()
      await expect(page.getByText('Qual é o nome do')).toBeVisible()
      await type('Costa de Dentro')
    } else {
      await type('Costa de Dentro')
      await page.getByRole('button', { name: '✅ É Costa de Dentro' }).click()
    }
    await expect(page.getByText('Anotado: Costa de Dentro')).toBeVisible({ timeout: 10_000 })
  })
}

for (const how of ['types "reinicar"', 'taps the restart button', 'comes back after a long break'] as const) {
  test(`visitor who ${how} gets a new conversation instead of the old summary`, async ({ page }) => {
    await page.clock.install()
    await mockBackend(page, [])
    await page.addInitScript(() => localStorage.setItem('pintae_cookie_consent', 'essential'))
    const type = async (value: string) => {
      await page.locator('textarea').fill(value)
      await page.locator('textarea').press('Enter')
    }

    await page.goto('/chat')
    await page.getByRole('button', { name: '🏠 Pintura interna' }).click()
    await expect(page.getByText('Resumo da sua solicitação')).toBeVisible({ timeout: 10_000 })

    if (how === 'types "reinicar"') await type('reinicar')
    else if (how === 'taps the restart button') await page.getByRole('button', { name: '🔄 Começar de novo' }).click()
    else {
      await page.clock.fastForward('31:00')
      await type('Oi')
    }

    await expect(page.getByText('Olá! Como posso te ajudar?')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText('Resumo da sua solicitação')).toHaveCount(0)
  })
}
