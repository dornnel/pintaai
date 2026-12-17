export type VisitOp = 'contains' | 'equals' | 'gte' | 'lt'
export type VisitEffect = 'points' | 'always' | 'never'

export interface VisitRule {
  id: string
  label: string
  field: string
  op: VisitOp
  value: string
  effect: VisitEffect
  points: number
}

export interface VisitRules {
  threshold: number
  rules: VisitRule[]
}

export interface VisitVerdict {
  required: boolean
  score: number
  reasons: string[]
  decidedBy: 'never' | 'always' | 'score' | 'none'
  notice: string | null
}

export const VISIT_RULES_KEY = 'visit_rules'

export const VISIT_NOTICE = 'Pelo porte do serviço, o pintor vai combinar com você uma visita técnica ou videochamada para fechar o orçamento.'

export const DEFAULT_VISIT_RULES: VisitRules = {
  threshold: 3,
  rules: [
    { id: 'casa', label: 'Casa ou residência', field: 'property_type', op: 'contains', value: 'casa,residencia', effect: 'points', points: 3 },
    { id: 'predio', label: 'Prédio ou edifício', field: 'property_type', op: 'contains', value: 'predio,edificio', effect: 'points', points: 3 },
    { id: 'comercial', label: 'Imóvel comercial', field: 'property_type', op: 'contains', value: 'sala,escritorio,loja,comercio', effect: 'points', points: 1 },
    { id: 'externa', label: 'Pintura externa ou fachada', field: 'any', op: 'contains', value: 'fachada,extern,ambas', effect: 'points', points: 3 },
    { id: 'area100', label: 'Metragem grande (100 m² ou mais)', field: 'area_m2', op: 'gte', value: '100', effect: 'points', points: 2 },
    { id: 'area200', label: 'Metragem muito grande (200 m² ou mais)', field: 'area_m2', op: 'gte', value: '200', effect: 'points', points: 1 },
    { id: 'paredes', label: 'Paredes que precisam de reparo', field: 'wall_condition', op: 'contains', value: 'rachadura,mofo,descasc,infiltr', effect: 'points', points: 1 },
    { id: 'extras', label: 'Infiltração ou reparos', field: 'extras', op: 'contains', value: 'infiltra,reparo', effect: 'points', points: 1 },
    { id: 'textura', label: 'Textura ou grafiato', field: 'service_type', op: 'contains', value: 'textura,grafiato', effect: 'points', points: 1 },
    { id: 'contexto', label: 'Sinal de complexidade citado na conversa', field: 'context', op: 'contains', value: 'andaime,altura,pe direito,escada,acesso dificil,telhado,laje,estrutura,infiltra,rachadura', effect: 'points', points: 2 },
  ],
}

export const VISIT_FIELDS: { value: string; label: string }[] = [
  { value: 'property_type', label: 'Tipo de imóvel' },
  { value: 'service_type', label: 'Tipo de serviço' },
  { value: 'property_scope', label: 'Área (interna/externa)' },
  { value: 'area_m2', label: 'Metragem (m²)' },
  { value: 'surfaces', label: 'Superfícies' },
  { value: 'wall_condition', label: 'Estado das paredes' },
  { value: 'extras', label: 'Extras' },
  { value: 'neighborhood', label: 'Bairro' },
  { value: 'context', label: 'Observações da conversa' },
  { value: 'any', label: 'Qualquer resposta' },
]

const IGNORED_KEYS = new Set(['name', 'email', 'whatsapp', 'role', 'neighborhood', 'protocol', 'media_urls', 'notes_media_urls', 'tracking_data'])

function plain(text: unknown): string {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

export function areaNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const numbers = String(value ?? '').replace(/m²|m2/gi, '').replace(/,/g, '.').match(/\d+(\.\d+)?/g)?.map(Number)
  if (!numbers?.length) return null
  return numbers.length > 1 ? (numbers[0] + numbers[1]) / 2 : numbers[0]
}

function flatten(value: unknown): string {
  if (Array.isArray(value)) return value.map(flatten).join(' ')
  if (value && typeof value === 'object') return Object.values(value).map(flatten).join(' ')
  return String(value ?? '')
}

function fieldText(data: Record<string, unknown>, field: string): string {
  if (field === 'context') return plain(`${flatten(data.context_notes)} ${flatten(data.final_notes)}`)
  if (field === 'any') {
    const parts = Object.entries(data)
      .filter(([key]) => !key.startsWith('_') && !IGNORED_KEYS.has(key))
      .map(([, value]) => flatten(value))
    return plain(parts.join(' '))
  }
  return plain(flatten(data[field]))
}

function matches(rule: VisitRule, data: Record<string, unknown>): boolean {
  if (rule.op === 'gte' || rule.op === 'lt') {
    const actual = areaNumber(data[rule.field])
    const limit = Number(rule.value)
    if (actual === null || !Number.isFinite(limit)) return false
    return rule.op === 'gte' ? actual >= limit : actual < limit
  }
  const actual = fieldText(data, rule.field)
  if (!actual) return false
  const wanted = rule.value.split(',').map(plain).filter(Boolean)
  if (rule.op === 'equals') return wanted.includes(actual)
  return wanted.some(word => actual.includes(word))
}

export function parseVisitRules(raw: unknown): VisitRules {
  const value = (typeof raw === 'string' ? safeJson(raw) : raw) as Partial<VisitRules> | null
  if (!value || !Array.isArray(value.rules)) return DEFAULT_VISIT_RULES
  const rules = value.rules
    .filter(r => r && typeof r.field === 'string' && typeof r.value === 'string')
    .map((r, index): VisitRule => ({
      id: String(r.id ?? `r${index}`),
      label: String(r.label ?? r.field),
      field: r.field,
      op: (['contains', 'equals', 'gte', 'lt'] as const).includes(r.op) ? r.op : 'contains',
      value: r.value,
      effect: (['points', 'always', 'never'] as const).includes(r.effect) ? r.effect : 'points',
      points: Number.isFinite(Number(r.points)) ? Number(r.points) : 0,
    }))
  const threshold = Number(value.threshold)
  return { threshold: Number.isFinite(threshold) && threshold > 0 ? threshold : DEFAULT_VISIT_RULES.threshold, rules }
}

function safeJson(text: string): unknown {
  try { return JSON.parse(text) } catch { return null }
}

// "Nunca" vence "sempre", que vence a soma de pontos: o admin decide as exceções explicitamente.
export function evaluateVisit(rules: VisitRules, data: Record<string, unknown>): VisitVerdict {
  const hit = rules.rules.filter(rule => matches(rule, data))
  const reasons = hit.filter(r => r.effect !== 'never' && (r.effect === 'always' || r.points > 0)).map(r => r.label)
  const score = hit.filter(r => r.effect === 'points').reduce((sum, r) => sum + r.points, 0)

  const verdict = (required: boolean, decidedBy: VisitVerdict['decidedBy']): VisitVerdict => ({
    required, score, reasons: required ? reasons : [], decidedBy, notice: required ? VISIT_NOTICE : null,
  })
  if (hit.some(r => r.effect === 'never')) return verdict(false, 'never')
  if (hit.some(r => r.effect === 'always')) return verdict(true, 'always')
  if (score >= rules.threshold) return verdict(true, 'score')
  return verdict(false, hit.length ? 'score' : 'none')
}
