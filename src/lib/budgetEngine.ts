// Calcular divergência percentual entre estimativa IA e preço do pintor
export function calculateDivergence(
  ai_min: number,
  ai_max: number,
  painter_price: number,
): number {
  const ai_mid = (ai_min + ai_max) / 2
  if (ai_mid === 0) return 0
  return Math.round(((painter_price - ai_mid) / ai_mid) * 100)
}

// Categorias de erro para registro de divergências
export const BUDGET_ERROR_CATEGORIES = [
  { key: 'area_subestimada', label: 'Área subestimada' },
  { key: 'area_superestimada', label: 'Área superestimada' },
  { key: 'mofo_nao_detectado', label: 'Mofo não detectado' },
  { key: 'trinca_nao_detectada', label: 'Trinca não detectada' },
  { key: 'moveis_nao_considerados', label: 'Móveis não considerados' },
  { key: 'urgencia_nao_considerada', label: 'Urgência não considerada' },
  { key: 'material_subestimado', label: 'Material subestimado' },
  { key: 'mao_de_obra_subestimada', label: 'Mão de obra subestimada' },
  { key: 'clima_nao_considerado', label: 'Clima não considerado' },
  { key: 'deslocamento_nao_considerado', label: 'Deslocamento não considerado' },
  { key: 'dificuldade_acesso', label: 'Dificuldade de acesso' },
  { key: 'qualidade_material', label: 'Qualidade do material' },
]
