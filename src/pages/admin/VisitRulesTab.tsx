import { useEffect, useState } from 'react'
import { CheckCircle, Loader2, Play, Plus, Save, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'

type Op = 'contains' | 'equals' | 'gte' | 'lt'
type Effect = 'points' | 'always' | 'never'

interface Rule {
  id: string
  label: string
  field: string
  op: Op
  value: string
  effect: Effect
  points: number
}

interface Verdict {
  required: boolean
  score: number
  reasons: string[]
  decidedBy: string
}

const SETTING_KEY = 'visit_rules'

const FIELDS = [
  { value: 'property_type', label: 'Tipo de imóvel' },
  { value: 'service_type', label: 'Tipo de serviço' },
  { value: 'property_scope', label: 'Área (interna/externa)' },
  { value: 'area_m2', label: 'Metragem (m²)' },
  { value: 'surfaces', label: 'Superfícies' },
  { value: 'wall_condition', label: 'Estado das paredes' },
  { value: 'extras', label: 'Extras' },
  { value: 'context', label: 'Observações da conversa' },
  { value: 'any', label: 'Qualquer resposta' },
]

const OPS: { value: Op; label: string }[] = [
  { value: 'contains', label: 'contém' },
  { value: 'equals', label: 'é igual a' },
  { value: 'gte', label: 'é maior ou igual a' },
  { value: 'lt', label: 'é menor que' },
]

const EFFECTS: { value: Effect; label: string }[] = [
  { value: 'points', label: 'Soma pontos' },
  { value: 'always', label: 'Sempre exige' },
  { value: 'never', label: 'Nunca exige' },
]

const SAMPLE = { property_type: 'Casa', service_type: 'Pintura interna', property_scope: 'Apenas interna', area_m2: '60', wall_condition: '', extras: '', context_notes: '' }

const inputClass = 'w-full px-2.5 py-1.5 text-sm border border-gray-200 rounded-lg bg-white focus:outline-none focus:border-brand'

export function VisitRulesTab() {
  const [rules, setRules] = useState<Rule[]>([])
  const [threshold, setThreshold] = useState(3)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [sample, setSample] = useState(SAMPLE)
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [simulating, setSimulating] = useState(false)

  useEffect(() => {
    supabase.from('platform_settings').select('value').eq('key', SETTING_KEY).maybeSingle().then(({ data }) => {
      const value = data?.value as { threshold?: number; rules?: Rule[] } | undefined
      if (value?.rules) { setRules(value.rules); setThreshold(Number(value.threshold) || 3) }
      setLoading(false)
    })
  }, [])

  function update(index: number, patch: Partial<Rule>) {
    setRules(prev => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
    setSaved(false)
  }

  function addRule() {
    setRules(prev => [...prev, { id: `r${Date.now()}`, label: 'Nova regra', field: 'property_type', op: 'contains', value: '', effect: 'points', points: 1 }])
    setSaved(false)
  }

  async function save() {
    setSaving(true); setError('')
    const clean = rules.filter(r => r.value.trim()).map(r => ({ ...r, points: Number(r.points) || 0 }))
    const { error: err } = await supabase.from('platform_settings').upsert(
      { key: SETTING_KEY, value: { threshold: Number(threshold) || 3, rules: clean }, updated_at: new Date().toISOString() },
      { onConflict: 'key' },
    )
    setSaving(false)
    if (err) { setError('Não foi possível salvar. Tente de novo.'); return }
    setRules(clean); setSaved(true)
  }

  async function simulate() {
    setSimulating(true); setVerdict(null)
    const { data } = await supabase.functions.invoke('agent-chat', {
      body: {
        session_id: 'simulador', message: '', history: [], action: 'evaluate_visit',
        collected_data: { ...sample, context_notes: sample.context_notes ? [sample.context_notes] : [] },
      },
    })
    setVerdict((data as Verdict) ?? null)
    setSimulating(false)
  }

  if (loading) return <div className="text-sm text-gray-400">Carregando...</div>

  return (
    <div className="space-y-5">
      <div className="text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 space-y-1">
        <p>O chat <strong>não pergunta</strong> se o cliente quer visita técnica ou videochamada. Ele soma os pontos das regras abaixo com base nas respostas e, se chegar ao limite, registra a necessidade no pedido e avisa o cliente. Você e o pintor escolhem depois o melhor meio.</p>
        <p>"Nunca exige" vence "Sempre exige", que vence a soma de pontos. Vale para as próximas conversas, depois de salvar.</p>
      </div>

      <div className="flex items-center gap-3">
        <label className="text-sm font-medium text-gray-700">Limite de pontos para exigir visita</label>
        <input type="number" min={1} value={threshold} onChange={e => { setThreshold(Number(e.target.value)); setSaved(false) }} className={`${inputClass} !w-20`} />
      </div>

      <div className="space-y-2">
        {rules.map((rule, index) => (
          <div key={rule.id} className="grid grid-cols-12 gap-2 items-center bg-white border border-gray-100 rounded-xl p-2.5">
            <input className={`${inputClass} col-span-12 md:col-span-3`} value={rule.label} onChange={e => update(index, { label: e.target.value })} placeholder="Nome da regra" />
            <select className={`${inputClass} col-span-6 md:col-span-2`} value={rule.field} onChange={e => update(index, { field: e.target.value })}>
              {FIELDS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
            </select>
            <select className={`${inputClass} col-span-6 md:col-span-2`} value={rule.op} onChange={e => update(index, { op: e.target.value as Op })}>
              {OPS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <input className={`${inputClass} col-span-12 md:col-span-3`} value={rule.value} onChange={e => update(index, { value: e.target.value })} placeholder="palavras separadas por vírgula, ou número" />
            <select className={`${inputClass} col-span-6 md:col-span-1`} value={rule.effect} onChange={e => update(index, { effect: e.target.value as Effect })}>
              {EFFECTS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <div className="col-span-5 md:col-span-1 flex items-center gap-1">
              {rule.effect === 'points' && (
                <input type="number" className={inputClass} value={rule.points} onChange={e => update(index, { points: Number(e.target.value) })} aria-label="Pontos" />
              )}
            </div>
            <button type="button" onClick={() => { setRules(prev => prev.filter((_, i) => i !== index)); setSaved(false) }}
              className="col-span-1 text-gray-400 hover:text-red-500 cursor-pointer" aria-label="Remover regra">
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
        <button type="button" onClick={addRule} className="flex items-center gap-1.5 text-sm font-medium text-brand cursor-pointer">
          <Plus className="w-4 h-4" /> Adicionar regra
        </button>
      </div>

      <div className="flex items-center gap-3">
        <button type="button" onClick={save} disabled={saving}
          className="flex items-center gap-2 px-4 py-2 bg-brand text-white text-sm font-semibold rounded-xl cursor-pointer disabled:opacity-60">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : saved ? <CheckCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          {saved ? 'Salvo!' : 'Salvar regras'}
        </button>
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>

      <div className="border-t border-gray-100 pt-5 space-y-3">
        <h3 className="text-sm font-semibold text-gray-900">Simulador (usa as regras salvas)</h3>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
          {([
            ['property_type', 'Tipo de imóvel'], ['service_type', 'Serviço'], ['property_scope', 'Área'],
            ['area_m2', 'Metragem (m²)'], ['wall_condition', 'Paredes'], ['extras', 'Extras'],
          ] as const).map(([key, label]) => (
            <label key={key} className="text-xs text-gray-500 space-y-1">
              {label}
              <input className={inputClass} value={sample[key]} onChange={e => setSample(prev => ({ ...prev, [key]: e.target.value }))} />
            </label>
          ))}
          <label className="text-xs text-gray-500 space-y-1 col-span-2 md:col-span-3">
            Observação da conversa
            <input className={inputClass} value={sample.context_notes} onChange={e => setSample(prev => ({ ...prev, context_notes: e.target.value }))} placeholder="ex.: pé direito alto, precisa de andaime" />
          </label>
        </div>
        <button type="button" onClick={simulate} disabled={simulating}
          className="flex items-center gap-2 px-3 py-2 border border-gray-200 text-sm font-medium rounded-xl cursor-pointer disabled:opacity-60">
          {simulating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Simular
        </button>
        {verdict && (
          <p className={`text-sm rounded-xl px-3 py-2 ${verdict.required ? 'bg-amber-50 text-amber-900' : 'bg-green-50 text-green-900'}`}>
            {verdict.required
              ? `Exige visita técnica ou videochamada (${verdict.score} pontos). Motivos: ${verdict.reasons.join('; ') || 'regra "sempre exige"'}.`
              : `Não exige visita (${verdict.score} de ${threshold} pontos).`}
          </p>
        )}
      </div>
    </div>
  )
}
