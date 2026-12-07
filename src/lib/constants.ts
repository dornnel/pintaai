export const ALLOWED_REGIONS = ['Sul da Ilha'] as const

export const REQUEST_STATUSES = {
  draft: { label: 'Rascunho', color: 'bg-gray-100 text-gray-600' },
  briefing_ready: { label: 'Briefing pronto', color: 'bg-blue-100 text-blue-700' },
  sent_to_pros: { label: 'Enviado aos pintores', color: 'bg-indigo-100 text-indigo-700' },
  quoting: { label: 'Cotando', color: 'bg-yellow-100 text-yellow-700' },
  options_sent: { label: 'Opções enviadas', color: 'bg-orange-100 text-orange-700' },
  connected: { label: 'Conectado', color: 'bg-green-100 text-green-700' },
  in_progress: { label: 'Em execução', color: 'bg-teal-100 text-teal-700' },
  completed: { label: 'Concluído', color: 'bg-emerald-100 text-emerald-700' },
  canceled: { label: 'Cancelado', color: 'bg-red-100 text-red-700' },
} as const

export const WHATSAPP_NUMBER = '5548991813090'
export const WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}`
