// Motor de jornada do agente Koke — tipos e funções puras.
// A configuração dos passos vem da tabela `agent_flow_steps` (Supabase),
// carregada e cacheada pelo hook `useChat`.

export interface FlowStep {
  id: string
  step_key: string
  branch: 'client' | 'painter'
  order_index: number
  active: boolean
  enabled: boolean
  editable: boolean
  question_template: string
  step_type: 'text' | 'quick_reply' | 'media'
  quick_replies: string[] | null
  field_key: string
  validation_type: 'none' | 'name' | 'email' | 'phone' | 'area_m2' | 'min3'
  skippable: boolean
  use_ai_transition: boolean
  is_core_field: boolean
  multi_select: boolean
  condition_key?: string | null
  condition_value?: string | null
}

export interface CollectedData {
  name?: string
  email?: string
  whatsapp?: string
  role?: 'client' | 'painter'
  neighborhood?: string
  property_type?: string
  property_scope?: string
  service_type?: string
  surfaces?: string
  area_m2?: number | string
  num_rooms?: string
  final_notes?: string
  notes_media_urls?: string[]
  wall_condition?: string
  extras?: string
  deadline?: string
  material?: string
  preferred_professional?: string
  estimated_budget?: string
  current_color?: string
  confirmed?: string
  painter_neighborhoods?: string
  painter_specialties?: string
  painter_experience?: string
  site_visit_preference?: string
  media_urls?: string[]
  custom_fields?: Record<string, string>
  _partialProtocol?: string
}

// Resultado do motor de orçamento (calculatePaintingBudget), retornado pela edge function save-lead
export interface BudgetCalc {
  estimated_min: number
  estimated_max: number
  confidence_label: 'baixa' | 'média' | 'alta'
  explanation: string
}

// ─── Mapa de chips da home → service_type pré-preenchido ─────────────────────
export const CHIP_TO_SERVICE: Record<string, string> = {
  'pintar sala e quartos': 'Pintura interna',
  'sala e quartos': 'Pintura interna',
  'fachada externa': 'Fachada / Externa',
  'fachada': 'Fachada / Externa',
  'pintura pós-obra': '1ª pintura (imóvel novo)',
  'pós-obra': '1ª pintura (imóvel novo)',
  'pos-obra': '1ª pintura (imóvel novo)',
  'mural artístico': 'Textura / Grafiato',
  'mural': 'Textura / Grafiato',
  'parede com mofo': 'Pintura interna',
  'enviar fotos': 'Pintura interna',
}

// Bairros conhecidos para fuzzy match em texto livre
export const KNOWN_NEIGHBORHOODS = ['Campeche', 'Rio Tavares', 'Armação', 'Morro das Pedras', 'Pântano do Sul', 'Costeira', 'Ribeirão da Ilha', 'Tapera']

// Valores que indicam "pular" em campos skippable (texto livre)
export const SKIP_VALUES = new Set(['pular', 'pular por agora', 'não sei estimar', 'nao sei estimar', 'não sei', 'nao sei'])

// ─── Validação de nome ────────────────────────────────────────────────────────
const NAME_NOISE_SINGLE = /^(oi|ola|olá|ok|sim|nao|não|hey|hi|opa|bom|dia|boa|tarde|noite|tudo|bem|obrigado|obrigada|tchau|vai|vamos|pode|claro|certo|isso|exato|quero|preciso|sou|como|que|eu|me|meu|minha|aqui|please|yes|no|hello|help|ai|ia|teste|test)$/i
const NAME_NOISE_PHRASE = /\b(voce|você|pinta|pintor|quero|preciso|tenho|sou|como|que|nao|não|eu|me|meu|minha)\b/i

export function validateName(v: string): { ok: boolean; hint?: string } {
  const t = v.trim()
  if (t.length < 2) return { ok: false, hint: 'Pode me dizer seu nome completo?' }
  if (/^\d+$/.test(t)) return { ok: false, hint: 'Isso parece um número, não um nome. Como você se chama?' }
  if (/[?!@#$%^&*()+=<>{}[\]/\\]/.test(t)) return { ok: false, hint: 'Hmm, isso não parece um nome. Como você se chama?' }
  const words = t.split(/\s+/)
  if (words.length === 1 && NAME_NOISE_SINGLE.test(t)) {
    return { ok: false, hint: `"${t}" parece uma saudação, não um nome. Como você se chama de verdade? 😊` }
  }
  if (words.length > 6) return { ok: false, hint: 'Por favor, informe só o seu nome.' }
  if (NAME_NOISE_PHRASE.test(t) && words.length > 2) {
    return { ok: false, hint: 'Parece que você digitou uma frase. Qual é o seu nome? 😊' }
  }
  return { ok: true }
}

// ─── Validadores por validation_type ─────────────────────────────────────────
export const VALIDATORS: Record<FlowStep['validation_type'], (v: string) => { ok: boolean; hint?: string }> = {
  none: () => ({ ok: true }),
  name: validateName,
  email: (v) => ({
    ok: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()),
    hint: 'Hmm, esse não parece um e-mail válido. Ex: joao@gmail.com',
  }),
  phone: (v) => ({
    ok: v.replace(/\D/g, '').length >= 10,
    hint: 'Informe um número com DDD. Ex: 48 9 9999-9999',
  }),
  area_m2: (v) => {
    const t = v.trim().toLowerCase()
    if (t.includes('não sei') || t.includes('nao sei') || t === 'pular') return { ok: true }
    // Accept range quick-reply options (e.g. "25–50 m²", "Até 25 m²", "Acima de 125 m²")
    if (/até|acima|m²|m2|–|-/.test(t)) return { ok: true }
    const n = Number(t.replace(',', '.').replace(/[^\d.]/g, ''))
    if (!n || n < 1 || n > 2000) return { ok: false, hint: 'Escolha uma opção ou digite um número aproximado em m². Ex: 60' }
    return { ok: true }
  },
  min3: (v) => ({ ok: v.trim().length >= 3, hint: 'Pode me dar um pouco mais de detalhe?' }),
}

// Validation_types cujo texto livre pode ser extraído via LLM antes de rejeitar
export const EXTRACTABLE_VALIDATIONS = new Set<FlowStep['validation_type']>(['name', 'email', 'phone'])

// ─── Acesso a steps ───────────────────────────────────────────────────────────
export function branchSteps(steps: FlowStep[], branch: 'client' | 'painter'): FlowStep[] {
  // condition_key steps are synthetic/conditional — excluded from sequential resolution.
  // They remain in DB for admin visibility but are handled by dedicated state handlers in useChat.
  return steps.filter(s => s.branch === branch && s.enabled !== false && !s.condition_key).sort((a, b) => a.order_index - b.order_index)
}

export function getStep(steps: FlowStep[], stepKey: string): FlowStep | undefined {
  return steps.find(s => s.step_key === stepKey)
}

// ─── Leitura/escrita de campos (core ou custom) ──────────────────────────────
export function getFieldValue(step: FlowStep, data: CollectedData): unknown {
  if (step.is_core_field) {
    return (data as unknown as Record<string, unknown>)[step.field_key]
  }
  return data.custom_fields?.[step.field_key]
}

export function setFieldValue(data: CollectedData, step: FlowStep, value: unknown): CollectedData {
  if (step.is_core_field) {
    return { ...data, [step.field_key]: value } as CollectedData
  }
  const custom_fields = { ...(data.custom_fields || {}) }
  if (value === undefined || value === null || value === '') {
    delete custom_fields[step.field_key]
  } else {
    custom_fields[step.field_key] = String(value)
  }
  return { ...data, custom_fields }
}

// ─── Interpolação de {{campo}} em templates ──────────────────────────────────
export function interpolate(template: string, data: CollectedData, userName?: string): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    if (key === 'name') return data.name || userName || ''
    const value = (data as unknown as Record<string, unknown>)[key] ?? data.custom_fields?.[key]
    return value !== undefined && value !== null ? String(value) : ''
  })
}

// ─── Resumo dinâmico da confirmação ──────────────────────────────────────────
export const FIELD_LABELS: Record<string, string> = {
  name: '👤 Nome',
  email: '📧 Email',
  whatsapp: '📱 WhatsApp',
  neighborhood: '📍 Bairro',
  property_type: '🏠 Imóvel',
  property_scope: '🏗️ Área',
  site_visit_preference: '🏡 Visita técnica',
  service_type: '🎨 Serviço',
  surfaces: '🖼️ Superfícies',
  area_m2: '📐 Metragem',
  num_rooms: '🚪 Ambientes',
  wall_condition: '🧱 Estado das paredes',
  extras: '⚙️ Extras',
  deadline: '⏱ Prazo',
  material: '🪣 Material',
  preferred_professional: '🤝 Profissional preferido',
  estimated_budget: '💰 Orçamento esperado',
  current_color: '🎨 Cor atual',
  final_notes: '📝 Observações',
}

// Campos sintéticos (não vêm de DB steps) incluídos no resumo de confirmação
export const SYNTHETIC_SUMMARY_FIELDS: (keyof CollectedData)[] = ['property_scope', 'site_visit_preference']

export function prettifyFieldKey(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

export function buildSummary(steps: FlowStep[], data: CollectedData): string {
  const lines: string[] = []

  // Synthetic fields first (property_scope goes right after property_type)
  for (const key of SYNTHETIC_SUMMARY_FIELDS) {
    const val = (data as unknown as Record<string, unknown>)[key]
    if (val !== undefined && val !== null && val !== '') {
      lines.push(`${FIELD_LABELS[key] || prettifyFieldKey(key)}: ${String(val)}`)
    }
  }

  for (const step of branchSteps(steps, 'client')) {
    if (step.field_key === 'role' || step.field_key === 'confirmed') continue
    const value = getFieldValue(step, data)
    if (value === undefined || value === null || value === '') continue

    if (step.field_key === 'media_urls') {
      const n = (value as string[]).length
      if (n > 0) lines.push(`📎 Mídias: ${n} arquivo(s)`)
      continue
    }

    const label = FIELD_LABELS[step.field_key] || `📌 ${prettifyFieldKey(step.field_key)}`
    const isNumericArea = step.field_key === 'area_m2' && typeof value === 'number'
    const displayValue = isNumericArea ? `${value} m²` : String(value)
    lines.push(`${label}: ${displayValue}`)
  }
  if (data.notes_media_urls?.length) {
    lines.push(`📎 Mídias extras: ${data.notes_media_urls.length} arquivo(s)`)
  }
  return lines.join('\n')
}

export function renderTemplate(step: FlowStep, steps: FlowStep[], data: CollectedData, userName?: string): string {
  // Convert literal \n sequences (stored escaped in DB) to real newlines
  let template = step.question_template.replace(/\\n/g, '\n')
  if (template.includes('{{summary}}')) {
    template = template.replace('{{summary}}', buildSummary(steps, data))
  }
  return interpolate(template, data, userName)
}

// Deriva property_scope a partir do service_type já informado, para não repetir
// uma pergunta cuja resposta o usuário já deu (ex.: "quero pintar a fachada").
export function inferPropertyScope(data: CollectedData): string | undefined {
  if (data.property_scope) return String(data.property_scope)
  const svc = `${data.service_type ?? ''} ${data.surfaces ?? ''}`.toLowerCase()
  if (!svc.trim()) return undefined
  const external = /fachada|extern|muro|telhad/.test(svc)
  const internal = /interna|interior/.test(svc)
  if (external && internal) return 'Ambas (interna + externa)'
  if (external) return 'Apenas externa'
  if (internal) return 'Apenas interna'
  return undefined
}

// ─── Valor computado a partir da resposta crua do usuário ────────────────────
export function computeFieldValue(step: FlowStep, rawText: string): unknown {
  const normalized = rawText.trim().toLowerCase()

  if (step.skippable && (
    SKIP_VALUES.has(normalized) ||
    (step.field_key === 'area_m2' && (normalized.includes('não sei') || normalized.includes('nao sei')))
  )) {
    return undefined
  }

  if (step.field_key === 'role') {
    return isPainterIntent(rawText) ? 'painter' : 'client'
  }

  if (step.field_key === 'area_m2') {
    // Accept range quick-replies (e.g. "25–50 m²") — store as string
    if (/até|acima|–|-/.test(normalized)) return rawText.trim()
    const n = Number(normalized.replace(',', '.').replace(/[^\d.]/g, ''))
    return n > 0 ? n : undefined
  }

  if (step.validation_type === 'email') return rawText.trim().toLowerCase()

  return rawText.trim()
}

// ─── Resolução do próximo step ───────────────────────────────────────────────
export function resolveNext(steps: FlowStep[], fromStep: FlowStep, answeredValue: string, data: CollectedData): string {
  // Regra 1: troca de branch ao responder role_select
  if (fromStep.field_key === 'role') {
    if (data.role === 'painter') {
      const first = branchSteps(steps, 'painter')[0]
      return first ? first.step_key : 'painter_done'
    }
    const first = branchSteps(steps, 'client').find(s => s.field_key !== 'role')
    return first ? first.step_key : 'generating_briefing'
  }

  // Regra 2: confirmação final do branch client
  if (fromStep.field_key === 'confirmed') {
    if (answeredValue.includes('Confirmar')) return 'generating_briefing'
    if (answeredValue.includes('Corrigir')) return 'correction_select'
    return 'confirmation' // texto livre → permanece na confirmação
  }

  // Regra 3: próximo step por order_index, dentro do mesmo branch
  const list = branchSteps(steps, fromStep.branch)
  const idx = list.findIndex(s => s.step_key === fromStep.step_key)
  const next = list[idx + 1]
  if (next) return next.step_key
  return fromStep.branch === 'painter' ? 'painter_done' : 'generating_briefing'
}

// ─── Auto-skip de steps pré-preenchidos (perfil logado / chip da home) ───────
// IMPORTANTE: só pula steps cujo field_key está em `prefilledFields` — campos
// já respondidos durante a própria conversa NÃO são pulados (necessário para
// "✏️ Corrigir algum dado" voltar a perguntar tudo normalmente).
export function autoAdvance(steps: FlowStep[], fromKey: string, data: CollectedData, prefilledFields: Set<string>): FlowStep | null {
  let step = getStep(steps, fromKey)
  let guard = 0
  while (step && guard < 30) {
    guard++
    if (step.field_key === 'confirmed') return step
    // Nunca repetir uma pergunta cuja resposta já foi coletada — seja por extração
    // da mensagem inicial (prefilledFields) ou por informação dada espontaneamente
    // no meio da conversa.
    if (step.is_core_field || prefilledFields.has(step.field_key)) {
      const value = getFieldValue(step, data)
      if (value !== undefined && value !== null && value !== '') {
        const nextKey = resolveNext(steps, step, String(value), data)
        if (nextKey === 'generating_briefing' || nextKey === 'painter_done') return null
        step = getStep(steps, nextKey)
        continue
      }
    }
    return step
  }
  return step ?? null
}

export function isPainterIntent(text: string): boolean {
  return /🖌|\b(sou|ser)\s+(um\s+)?pintor|cadastr\w*\s+(como\s+)?pintor|pintor\s+cadastrado/i.test(text)
}

export function normalizeAnswer(text: string): string {
  return text
    .normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function isSkipAnswer(text: string): boolean {
  const n = normalizeAnswer(text)
  return ['pular', 'pular por agora', 'nao sei', 'nao sei estimar'].includes(n)
}

// Devolve o valor a gravar para uma resposta a um step de botões, ou null se não casar
export function matchQuickReply(step: FlowStep, text: string): string | null {
  const answer = normalizeAnswer(text)
  if (!answer) return null
  if (!step.quick_replies?.length || step.multi_select) return text.trim()

  const options = step.quick_replies.map(raw => ({ raw, norm: normalizeAnswer(raw) }))
  const exact = options.find(o => o.norm === answer)
  if (exact) return exact.raw
  if (step.field_key === 'area_m2') return /\d/.test(answer) ? text.trim() : null

  const partial = options.filter(o =>
    ` ${answer} `.includes(` ${o.norm} `) || (answer.length >= 4 && ` ${o.norm} `.includes(` ${answer} `)),
  )
  return partial.length === 1 ? partial[0].raw : null
}

export const OTHER_NEIGHBORHOOD = 'Outro bairro'
export const CONFIRM_NEIGHBORHOOD = '✅ É '

export function unrecognizedNeighborhood(before: CollectedData, after: CollectedData, text: string): string | null {
  const name = text.trim()
  if (after.neighborhood || name.length < 3 || name.length > 40 || name.includes('?')) return null
  const learnedSomething = Object.entries(after).some(
    ([key, value]) => !key.startsWith('_') && JSON.stringify(value) !== JSON.stringify(before[key as keyof CollectedData]),
  )
  return learnedSomething ? null : name
}

export function stepReplies(step: FlowStep): string[] | undefined {
  const replies = step.quick_replies ?? []
  const canSkip = step.skippable && !step.multi_select && !replies.some(isSkipAnswer)
  const all = canSkip ? [...replies, 'Pular'] : replies
  return all.length ? all : undefined
}

// Inclui os steps condicionais, que branchSteps() deixa de fora da sequência
export function findClientStep(steps: FlowStep[], fieldKey: string): FlowStep | undefined {
  return steps.find(s => s.branch === 'client' && s.enabled !== false && s.field_key === fieldKey)
}

function conditionApplies(step: FlowStep, data: CollectedData): boolean {
  if (!step.condition_key) return true
  const actual = String((data as Record<string, unknown>)[step.condition_key] ?? '').toLowerCase()
  if (!actual) return false
  const isExteriorApartment = step.field_key === 'site_visit_preference'
    && actual.includes('apart') && /extern|ambas/i.test(data.property_scope ?? '')
  if (isExteriorApartment) return true
  const clauses = (step.condition_value ?? '').split(',').map(c => c.trim().toLowerCase()).filter(Boolean)
  if (clauses.includes(`!${actual}`)) return false
  const positives = clauses.filter(c => !c.startsWith('!'))
  return positives.length === 0 || positives.includes(actual)
}

const CONTACT_FIELDS = ['name', 'email']

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

export function findMissingServiceStep(steps: FlowStep[], data: CollectedData): FlowStep | undefined {
  return steps
    .filter(s => s.branch === 'client' && s.enabled !== false)
    .filter(s => !s.skippable && s.step_type !== 'media')
    .filter(s => !['role', 'confirmed', 'whatsapp', ...CONTACT_FIELDS].includes(s.field_key))
    .sort((a, b) => a.order_index - b.order_index)
    .find(s => conditionApplies(s, data) && isEmpty(getFieldValue(s, data)))
}

// Nome e e-mail são obrigatórios para enviar, independentemente da config do admin
export function findMissingContactStep(steps: FlowStep[], data: CollectedData): FlowStep | undefined {
  for (const field of CONTACT_FIELDS) {
    const value = String((data as Record<string, unknown>)[field] ?? '').trim()
    const valid = field === 'email' ? VALIDATORS.email(value).ok : value.length >= 2
    if (!valid) return findClientStep(steps, field) ?? fallbackContactStep(field as 'name' | 'email')
  }
  return undefined
}

function fallbackContactStep(field: 'name' | 'email'): FlowStep {
  return {
    id: `fallback_${field}`, step_key: `lead_${field}`, branch: 'client', order_index: 0,
    active: true, enabled: true, editable: false,
    question_template: field === 'name' ? 'Qual é o seu **nome**?' : 'Qual é o seu **e-mail**?',
    step_type: 'text', quick_replies: null, field_key: field, validation_type: field,
    skippable: false, use_ai_transition: false, is_core_field: true, multi_select: false,
  }
}

export function correctionChoices(steps: FlowStep[], data: CollectedData): { field: string; label: string }[] {
  return Object.entries(FIELD_LABELS)
    .filter(([field]) => !isEmpty((data as Record<string, unknown>)[field]) && findClientStep(steps, field))
    .map(([field, label]) => ({ field, label }))
}

// Limpa respostas que deixam de valer quando o dado do qual dependem muda
export function applyCorrection(previous: CollectedData, next: CollectedData): CollectedData {
  const result = { ...next }
  if (previous.property_type !== next.property_type) {
    delete result.property_scope
    delete result.site_visit_preference
  } else if (previous.service_type !== next.service_type) {
    delete result.property_scope
  }
  const scope = inferPropertyScope(result)
  if (scope) result.property_scope = scope
  return result
}

function areaToNumber(value: CollectedData['area_m2']): number | null {
  if (typeof value === 'number') return value
  const numbers = String(value ?? '').replace(/m²|m2/gi, '').replace(/,/g, '.').match(/\d+(\.\d+)?/g)?.map(Number)
  if (!numbers?.length) return null
  if (numbers.length > 1) return Math.round((numbers[0] + numbers[1]) / 2)
  return numbers[0]
}

// leads.area_m2 é NUMERIC e leads.num_rooms é INTEGER: texto livre faz o insert inteiro falhar
export function toLeadPayload(data: CollectedData) {
  const clean = Object.fromEntries(
    Object.entries(data).filter(([key]) => !key.startsWith('_')),
  ) as CollectedData
  const rooms = String(data.num_rooms ?? '').trim()
  const extra: Record<string, string | undefined> = {
    property_scope: data.property_scope,
    site_visit_preference: data.site_visit_preference,
    surfaces: data.surfaces,
    extras: data.extras,
    ambientes: rooms || undefined,
    metragem_informada: isEmpty(data.area_m2) ? undefined : String(data.area_m2),
  }
  const custom_fields: Record<string, string> = { ...(data.custom_fields ?? {}) }
  for (const [key, value] of Object.entries(extra)) if (value) custom_fields[key] = value

  return {
    data: { ...clean, area_m2: areaToNumber(data.area_m2), num_rooms: /^\d{1,3}$/.test(rooms) ? Number(rooms) : null },
    custom_fields,
  }
}
