import { describe, it, expect } from 'vitest'
import { DEFAULT_VISIT_RULES, evaluateVisit, parseVisitRules, areaNumber, type VisitRules } from './visitRules'

const check = (data: Record<string, unknown>, rules: VisitRules = DEFAULT_VISIT_RULES) => evaluateVisit(rules, data)

describe('evaluateVisit with the default rules', () => {
  it('does not require a visit for a small interior apartment', () => {
    const verdict = check({ property_type: 'Apartamento', service_type: 'Pintura interna', property_scope: 'Apenas interna', area_m2: '25–50 m²', wall_condition: 'Bom estado' })
    expect(verdict.required).toBe(false)
    expect(verdict.notice).toBeNull()
  })

  it.each([
    ['a house', { property_type: 'Casa', service_type: 'Pintura interna', property_scope: 'Apenas interna' }],
    ['a building', { property_type: 'Prédio / Edifício' }],
    ['an exterior job in an apartment', { property_type: 'Apartamento', service_type: 'Fachada / Externa' }],
    ['a large apartment with texture', { property_type: 'Apartamento', area_m2: 120, service_type: 'Textura / Grafiato' }],
    ['a large shop', { property_type: 'Loja / Comércio', area_m2: 'Acima de 125 m²' }],
  ])('requires a visit for %s', (_name, data) => {
    const verdict = check(data)
    expect(verdict.required).toBe(true)
    expect(verdict.reasons.length).toBeGreaterThan(0)
    expect(verdict.notice).toContain('visita técnica ou videochamada')
  })

  it('does not require a visit for a small interior shop', () => {
    expect(check({ property_type: 'Loja / Comércio', service_type: 'Pintura interna', property_scope: 'Apenas interna', area_m2: 'Até 25 m²' }).required).toBe(false)
  })

  it('adds up signals mentioned in the conversation', () => {
    const base = { property_type: 'Sala / Escritório', area_m2: 60 }
    expect(check(base).required).toBe(false)
    expect(check({ ...base, context_notes: ['pé direito alto, precisa de andaime'] }).required).toBe(true)
  })

  it('does not treat the contact name as a signal', () => {
    expect(check({ property_type: 'Apartamento', name: 'Casa Grande Fachada' }).required).toBe(false)
  })
})

describe('admin-edited rules', () => {
  const rules: VisitRules = {
    threshold: 2,
    rules: [
      { id: 'a', label: 'Mofo', field: 'wall_condition', op: 'contains', value: 'mofo', effect: 'points', points: 2 },
      { id: 'b', label: 'Obra grande', field: 'area_m2', op: 'gte', value: '80', effect: 'always', points: 0 },
      { id: 'c', label: 'Apartamento pequeno', field: 'property_type', op: 'equals', value: 'Apartamento', effect: 'never', points: 0 },
    ],
  }

  it('uses the edited points and threshold', () => {
    expect(check({ wall_condition: 'Mofo' }, rules).required).toBe(true)
    expect(check({ wall_condition: 'Bom estado' }, rules).required).toBe(false)
  })

  it('lets "always" force a visit and "never" win over everything', () => {
    expect(check({ area_m2: 90 }, rules)).toMatchObject({ required: true, decidedBy: 'always' })
    expect(check({ area_m2: 90, property_type: 'Apartamento' }, rules)).toMatchObject({ required: false, decidedBy: 'never' })
  })

  it('falls back to the defaults when the stored value is unusable', () => {
    expect(parseVisitRules(null)).toBe(DEFAULT_VISIT_RULES)
    expect(parseVisitRules('{broken')).toBe(DEFAULT_VISIT_RULES)
    expect(parseVisitRules({ threshold: 0, rules: [{ field: 'x', value: 'y' }] }).threshold).toBe(3)
  })
})

describe('areaNumber', () => {
  it('reads buttons and typed values', () => {
    expect(areaNumber('50–75 m²')).toBe(62.5)
    expect(areaNumber('Acima de 125 m²')).toBe(125)
    expect(areaNumber('80,5')).toBe(80.5)
    expect(areaNumber('não sei')).toBeNull()
  })
})
