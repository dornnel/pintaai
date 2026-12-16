import { describe, it, expect } from 'vitest'
import {
  renderTemplate, inferPropertyScope, autoAdvance,
  correctionChoices, findClientStep, findMissingContactStep, findMissingServiceStep,
  isPainterIntent, matchQuickReply, toLeadPayload, applyCorrection, unrecognizedNeighborhood, isRestartRequest, RESTART,
  buildSummary,
  type FlowStep, type CollectedData,
} from './chatFlow'

function step(partial: Partial<FlowStep> & { step_key: string; field_key: string }): FlowStep {
  return {
    id: partial.step_key,
    branch: 'client',
    order_index: 0,
    active: true,
    enabled: true,
    editable: true,
    question_template: '',
    step_type: 'text',
    quick_replies: null,
    validation_type: 'none',
    skippable: false,
    use_ai_transition: false,
    is_core_field: true,
    multi_select: false,
    ...partial,
  }
}

describe('renderTemplate', () => {
  it('interpolates {{property_type}} instead of leaking the placeholder', () => {
    const s = step({
      step_key: 'property_scope',
      field_key: 'property_scope',
      question_template: 'É uma **{{property_type}}**! A pintura será interna, externa ou ambas? 🏡',
    })
    const out = renderTemplate(s, [s], { property_type: 'Casa' })
    expect(out).toBe('É uma **Casa**! A pintura será interna, externa ou ambas? 🏡')
    expect(out).not.toContain('{{')
  })

  it('converts DB-escaped \\n into real newlines', () => {
    const s = step({
      step_key: 'num_rooms',
      field_key: 'num_rooms',
      question_template: 'Quais cômodos?\\n\\nPode listar.',
    })
    expect(renderTemplate(s, [s], {})).toBe('Quais cômodos?\n\nPode listar.')
  })
})

describe('inferPropertyScope', () => {
  it('derives "Apenas externa" from a fachada service_type', () => {
    expect(inferPropertyScope({ service_type: 'Fachada / Externa' })).toBe('Apenas externa')
  })

  it('derives "Apenas interna" from an internal service_type', () => {
    expect(inferPropertyScope({ service_type: 'Pintura interna' })).toBe('Apenas interna')
  })

  it('returns "Ambas" when both are mentioned', () => {
    expect(inferPropertyScope({ service_type: 'Pintura interna', surfaces: 'Fachada' }))
      .toBe('Ambas (interna + externa)')
  })

  it('never overrides a scope the user already gave', () => {
    expect(inferPropertyScope({ service_type: 'Fachada / Externa', property_scope: 'Apenas interna' }))
      .toBe('Apenas interna')
  })

  it('returns undefined when the service_type says nothing about scope', () => {
    expect(inferPropertyScope({ service_type: 'Textura / Grafiato' })).toBeUndefined()
    expect(inferPropertyScope({})).toBeUndefined()
  })
})

describe('autoAdvance', () => {
  const flow = [
    step({ step_key: 'q_property', field_key: 'property_type', order_index: 1 }),
    step({ step_key: 'q_neighborhood', field_key: 'neighborhood', order_index: 2 }),
    step({ step_key: 'q_area', field_key: 'area_m2', order_index: 3 }),
  ]

  it('skips a step whose answer was volunteered mid-conversation, not prefilled', () => {
    const data: CollectedData = { property_type: 'Casa', neighborhood: 'Campeche' }
    const resolved = autoAdvance(flow, 'q_property', data, new Set())
    expect(resolved?.step_key).toBe('q_area')
  })

  it('still asks a step that has no collected value', () => {
    const resolved = autoAdvance(flow, 'q_property', { property_type: 'Casa' }, new Set())
    expect(resolved?.step_key).toBe('q_neighborhood')
  })

  it('returns null when every remaining step is already answered', () => {
    const data: CollectedData = { property_type: 'Casa', neighborhood: 'Campeche', area_m2: 80 }
    expect(autoAdvance(flow, 'q_property', data, new Set())).toBeNull()
  })

  it('does not treat an empty string as an answer', () => {
    const resolved = autoAdvance(flow, 'q_property', { property_type: '' }, new Set())
    expect(resolved?.step_key).toBe('q_property')
  })
})

describe('visit notice and conversation notes', () => {
  it('shows the visit line and the notes in the summary only when present', () => {
    const plain = buildSummary([], { property_type: 'Casa' })
    expect(plain).not.toContain('Visita técnica')
    const full = buildSummary([], { visit_notice: 'x', context_notes: ['Casa antiga', 'Tem cachorro'] })
    expect(full).toContain('Visita técnica: o pintor vai combinar com você')
    expect(full).toContain('Anotado na conversa: Casa antiga; Tem cachorro')
  })

  it('sends notes as a custom field and keeps UI-only keys out of the lead', () => {
    const { data, custom_fields } = toLeadPayload({ name: 'Ana', context_notes: ['Casa antiga'], visit_notice: 'x', visit_reasons: ['Casa'] })
    expect(custom_fields.observacoes_conversa).toBe('Casa antiga')
    expect(data).not.toHaveProperty('context_notes')
    expect(data).not.toHaveProperty('visit_notice')
    expect(data).not.toHaveProperty('visit_reasons')
  })
})

describe('isRestartRequest', () => {
  it.each(['reiniciar', 'reinicar', 'Reiniciar!', 'recomeçar', 'começar de novo', 'quero começar do zero', 'novo orçamento', RESTART])(
    'restarts on "%s"', text => expect(isRestartRequest(text)).toBe(true))

  it.each(['oi', 'Rio Tavares', 'quero reiniciar a pintura da casa', 'é um imóvel novo', 'sim'])(
    'keeps the conversation on "%s"', text => expect(isRestartRequest(text)).toBe(false))
})

describe('unrecognizedNeighborhood', () => {
  it('offers to confirm a place the assistant did not understand', () => {
    expect(unrecognizedNeighborhood({}, {}, ' Costa de Dentro ')).toBe('Costa de Dentro')
  })

  it('stays quiet when the answer filled something else, or is not a name', () => {
    expect(unrecognizedNeighborhood({}, { surfaces: 'Portas' }, 'portas')).toBeNull()
    expect(unrecognizedNeighborhood({}, { neighborhood: 'Campeche' }, 'Campeche')).toBeNull()
    expect(unrecognizedNeighborhood({}, {}, 'oi')).toBeNull()
    expect(unrecognizedNeighborhood({}, {}, 'vocês atendem aqui?')).toBeNull()
  })
})

describe('correction and submission guards', () => {
  const area = step({ step_key: 'property_scope', field_key: 'property_scope', condition_key: 'property_type', condition_value: 'Casa' })
  const steps = [area]
  const data: CollectedData = { property_type: 'Casa', property_scope: 'Apenas externa' }

  it('can correct conditional fields (Área)', () => {
    for (const { field } of correctionChoices(steps, data)) expect(findClientStep(steps, field)).toBeDefined()
    expect(correctionChoices(steps, data).map(c => c.field)).toEqual(['property_scope'])
  })

  it('requires name and a valid e-mail before sending', () => {
    expect(findMissingContactStep([], {})?.field_key).toBe('name')
    expect(findMissingContactStep([], { name: 'Ana', email: 'ana@' })?.field_key).toBe('email')
    expect(findMissingContactStep([], { name: 'Ana', email: 'ana@x.com' })).toBeUndefined()
  })

  it('asks again for answers invalidated by a property type change', () => {
    const next = applyCorrection(data, { ...data, property_type: 'Apartamento' })
    expect(next.property_scope).toBeUndefined()
    expect(findMissingServiceStep(steps, applyCorrection(data, { ...data, property_type: 'Casa', service_type: 'Repintura' }))?.field_key)
      .toBe('property_scope')
  })

  it('never sends free text to numeric lead columns', () => {
    const { data: lead, custom_fields } = toLeadPayload({ area_m2: '25–50 m²', num_rooms: '2 quartos + sala' })
    expect(lead.area_m2).toBe(38)
    expect(lead.num_rooms).toBeNull()
    expect(custom_fields).toMatchObject({ metragem_informada: '25–50 m²', ambientes: '2 quartos + sala' })
  })

  it('accepts a typed number for the area buttons', () => {
    const s = step({ step_key: 'area_m2', field_key: 'area_m2', step_type: 'quick_reply', quick_replies: ['Até 25 m²'] })
    expect(matchQuickReply(s, '60')).toBe('60')
    expect(matchQuickReply(s, 'banana')).toBeNull()
  })

  it('does not treat a client looking for a painter as a painter', () => {
    expect(isPainterIntent('preciso de um pintor')).toBe(false)
    expect(isPainterIntent('Quero ser pintor cadastrado')).toBe(true)
    expect(isPainterIntent('Sou pintor')).toBe(true)
  })
})
