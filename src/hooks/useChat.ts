import { useState, useRef, useEffect } from 'react'
import type { ChatMessage, BriefingData } from '../lib/types'
import { generateSessionId } from '../lib/utils'
import { supabase, uploadMedia } from '../lib/supabase'
import { captureTracking } from '../lib/tracking'
import { useAuth } from '../lib/auth'
import {
  type FlowStep, type CollectedData, type BudgetCalc,
  KNOWN_NEIGHBORHOODS, VALIDATORS, EXTRACTABLE_VALIDATIONS,
  branchSteps, getStep, setFieldValue, renderTemplate, computeFieldValue,
  resolveNext, autoAdvance, buildSummary,
  isPainterIntent, isSkipAnswer, matchQuickReply, stepReplies, findClientStep,
  findMissingServiceStep, findMissingContactStep, correctionChoices, applyCorrection, toLeadPayload,
  unrecognizedNeighborhood, OTHER_NEIGHBORHOOD, CONFIRM_NEIGHBORHOOD, isRestartRequest, RESTART,
} from './chatFlow'

const SESSION_KEY = 'pintae_session_id'

// Never reuse a stored id: the server merges what it already collected for it, while the screen starts empty.
function startSession(): string {
  const id = generateSessionId()
  localStorage.setItem(SESSION_KEY, id)
  return id
}

function getBrowserMetadata() {
  return {
    user_agent: navigator.userAgent,
    referrer: document.referrer || null,
    url: window.location.href,
    language: navigator.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    screen: `${window.screen.width}x${window.screen.height}`,
    platform: navigator.platform,
  }
}

function delay(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms))
}

const RETRY = '🔄 Tentar novamente'
const RETRY_SEND = '🔄 Tentar enviar novamente'
const FIX_DATA = '✏️ Corrigir algum dado'
const BACK_TO_SUMMARY = '↩️ Voltar ao resumo'
const SUMMARY_OK = '✅ Está certo, continuar'
// Phones keep tabs alive for days, so an old conversation would otherwise still be there on return.
const IDLE_LIMIT_MS = 30 * 60 * 1000

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useChat() {
  const { user: authUser } = useAuth()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(false)
  const [currentState, setCurrentState] = useState<string>('init')
  const [collectedData, setCollectedData] = useState<CollectedData>({})
  const [busy, setBusy] = useState(false)
  const [firstSessionId] = useState(startSession)
  const sessionId = useRef(firstSessionId)
  const dataRef = useRef<CollectedData>({})
  const metadataRef = useRef(getBrowserMetadata())
  const prefilledFieldsRef = useRef<Set<string>>(new Set())
  const correctionModeRef = useRef(false)
  const reviewTargetRef = useRef<'show_summary' | 'confirmation'>('show_summary')
  const stepsPromiseRef = useRef<Promise<FlowStep[]> | null>(null)
  const loadedStepsRef = useRef<FlowStep[]>([])
  const currentStateRef = useRef('init')
  const busyRef = useRef(false)
  const neighborhoodRef = useRef({ asked: false, typingName: false })
  const lastActivityRef = useRef(0)
  const lastDiscoveryRef = useRef<{ text: string; mediaUrls?: string[] }>({ text: '' })

  function goTo(state: string) {
    currentStateRef.current = state
    setCurrentState(state)
  }

  const addMessage = (msg: ChatMessage) => setMessages((prev) => [...prev, msg])

  function agentMessage(content: string, quickReplies?: string[], extra?: Partial<ChatMessage>) {
    const msg: ChatMessage = {
      id: `agent_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      role: 'agent',
      content,
      quickReplies,
      timestamp: new Date(),
      ...extra,
    }
    addMessage(msg)
    return msg
  }

  function userMessage(content: string, mediaUrls?: string[]) {
    const msg: ChatMessage = {
      id: `user_${Date.now()}`,
      role: 'user',
      content: content || (mediaUrls?.length ? `[${mediaUrls.length} arquivo(s) enviado(s)]` : ''),
      mediaUrls,
      timestamp: new Date(),
    }
    addMessage(msg)
    return msg
  }

  // Carrega e cacheia os passos da jornada (agent_flow_steps) — uma única vez por sessão
  function getSteps(): Promise<FlowStep[]> {
    if (!stepsPromiseRef.current) {
      stepsPromiseRef.current = (async () => {
        const { data, error } = await supabase
          .from('agent_flow_steps')
          .select('*')
          .eq('active', true)
          .eq('enabled', true)
          .order('order_index')
        if (error || !data?.length) {
          stepsPromiseRef.current = null
          throw new Error(`agent_flow_steps unavailable: ${error?.message ?? 'empty'}`)
        }
        const steps = data as FlowStep[]
        loadedStepsRef.current = steps
        return steps
      })()
    }
    return stepsPromiseRef.current
  }

  useEffect(() => {
    getSteps().catch(console.error)
    saveSessionState('init', {}).catch(console.error)
  }, [])

  // Logging out or switching accounts must not leave the previous person's data on screen.
  const authUserIdRef = useRef<string | undefined>(authUser?.id)
  useEffect(() => {
    const prevId = authUserIdRef.current
    const nextId = authUser?.id
    authUserIdRef.current = nextId
    if (prevId !== nextId && prevId !== undefined) reset()
  }, [authUser?.id])

  // Gera mensagem de transição via IA: reage à resposta/valor anterior e emenda a próxima pergunta
  async function callTransition(params: {
    previous_field: string | null
    previous_value: string | null
    next_question: string
    collected_data: CollectedData
    user_name?: string
  }): Promise<string> {
    const { data, error } = await supabase.functions.invoke('agent-chat', {
      body: {
        session_id: sessionId.current,
        message: '',
        history: [],
        metadata: metadataRef.current,
        action: 'generate_transition',
        ...params,
      },
    })
    if (error || !data?.message) throw new Error('transition unavailable')
    return data.message as string
  }

  // Extrair dados de linguagem natural via LLM (gpt-4o-mini, barato)
  async function extractFieldWithLLM(field: string, text: string): Promise<string | null> {
    try {
      const { data } = await supabase.functions.invoke('agent-chat', {
        body: {
          session_id: sessionId.current,
          message: text,
          history: [],
          metadata: metadataRef.current,
          action: 'extract_field',
          collected: { field, text },
        },
      })
      const extracted = data?.extracted
      return extracted && extracted !== 'null' ? extracted : null
    } catch {
      return null
    }
  }

  // Salvar lead parcial quando email/WhatsApp é coletado (para follow-up de abandonados)
  async function savePartialLead(data: CollectedData, currentStep: string) {
    if (!data.email && !data.whatsapp) return
    try {
      const payload = toLeadPayload(data)
      const { data: result, error } = await supabase.functions.invoke('save-lead', {
        body: { protocol: dataRef.current._partialProtocol, partial: true, role: 'client', step: currentStep, ...payload },
      })
      if (error || result?.error) {
        console.warn('Partial lead save error:', error ?? result.error)
        return
      }
      if (result?.protocol) dataRef.current = { ...dataRef.current, _partialProtocol: result.protocol }
    } catch (err) {
      console.warn('Partial lead save error:', err)
    }
  }

  async function upsertSession(state: string, identifier: string | undefined, collected: object, role?: 'client' | 'painter') {
    const { error } = await supabase.rpc('save_chat_session', {
      p_session_id: sessionId.current,
      p_user_identifier: identifier || sessionId.current,
      p_state: state,
      p_data: { ...collected, _metadata: metadataRef.current },
      p_role: role ?? null,
    })
    if (error) console.error('Session save error:', error)
  }

  // Save session to DB (called early, updated as flow progresses)
  async function saveSessionState(state: string, collected: CollectedData) {
    try {
      await upsertSession(state, collected.whatsapp || collected.email || collected.name, collected)
    } catch (err) {
      console.error('Session save error:', err)
    }
  }

  async function askStep(step: FlowStep, fromStep?: FlowStep, fromValue?: string) {
    const steps = await getSteps()
    const data = dataRef.current
    goTo(step.step_key)
    saveSessionState(step.step_key, data).catch(console.error)

    let message = renderTemplate(step, steps, data, authUser?.name).trim()
    if (fromStep?.use_ai_transition) {
      setLoading(true)
      try {
        message = await callTransition({
          previous_field: fromStep.field_key,
          previous_value: fromValue ?? null,
          next_question: message,
          collected_data: data,
          user_name: authUser?.name,
        })
      } catch {
        // fallback: mantém a pergunta padrão
      } finally {
        setLoading(false)
      }
    }
    agentMessage(message, stepReplies(step), step.multi_select ? { multiSelect: true } : undefined)
  }

  async function showCorrectionMenu() {
    const steps = await getSteps()
    goTo('correction_select')
    agentMessage('Qual dado você quer corrigir? Escolha abaixo 👇', [
      ...correctionChoices(steps, dataRef.current).map(c => c.label),
      BACK_TO_SUMMARY,
    ])
  }

  async function askMissingServiceStep(): Promise<boolean> {
    const missing = findMissingServiceStep(await getSteps(), dataRef.current)
    if (!missing) return false
    correctionModeRef.current = true
    await askStep(missing)
    return true
  }

  // A visita técnica ou videochamada não é perguntada: o servidor decide pelas regras do admin e só avisamos.
  async function refreshVisitNotice() {
    try {
      const { data: verdict } = await supabase.functions.invoke('agent-chat', {
        body: { session_id: sessionId.current, message: '', history: [], action: 'evaluate_visit', collected_data: dataRef.current },
      })
      dataRef.current = { ...dataRef.current, visit_notice: verdict?.required ? verdict.notice : null, visit_reasons: verdict?.reasons ?? [] }
    } catch {
      dataRef.current = { ...dataRef.current, visit_notice: null, visit_reasons: [] }
    }
    setCollectedData(dataRef.current)
  }

  async function showSummary() {
    if (await askMissingServiceStep()) return
    await refreshVisitNotice()
    correctionModeRef.current = false
    reviewTargetRef.current = 'show_summary'
    goTo('show_summary')
    saveSessionState('show_summary', dataRef.current).catch(console.error)
    const summary = buildSummary(await getSteps(), dataRef.current)
    agentMessage(
      `📋 **Resumo da sua solicitação**\n\n${summary}\n\nTudo certo? Em seguida vou pedir seu e-mail para enviar o pedido aos pintores.`,
      [SUMMARY_OK, FIX_DATA, RESTART],
    )
  }

  async function showConfirmation() {
    if (await askMissingServiceStep()) return
    const steps = await getSteps()
    const missing = findMissingContactStep(steps, dataRef.current)
    if (missing) { await askStep(missing); return }
    correctionModeRef.current = false
    reviewTargetRef.current = 'confirmation'
    const step = findClientStep(steps, 'confirmed')
    if (!step) { await submitRequest(); return }
    await askStep(step)
  }

  async function startContact() {
    reviewTargetRef.current = 'confirmation'
    const nameStep = findClientStep(await getSteps(), 'name')
    await advanceToState(nameStep?.step_key ?? 'confirmation', dataRef.current)
  }

  // ── Avança para o próximo step (aplica auto-skip e transição via IA) ────────
  async function advanceToState(nextKey: string, data: CollectedData, opts?: { fromStep?: FlowStep; fromValue?: string }) {
    if (nextKey === 'correction_select') { await showCorrectionMenu(); return }
    if (nextKey === 'show_summary') { await showSummary(); return }
    if (nextKey === 'confirmation') { await showConfirmation(); return }
    if (nextKey === 'review') {
      if (reviewTargetRef.current === 'confirmation') await showConfirmation()
      else await showSummary()
      return
    }
    if (nextKey === 'generating_briefing') { await submitRequest(); return }
    if (nextKey === 'painter_done') { await finishPainter(data); return }

    const steps = await getSteps()
    const resolvedStep = autoAdvance(steps, nextKey, data, prefilledFieldsRef.current)
    if (!resolvedStep) {
      const branch = getStep(steps, nextKey)?.branch
      await advanceToState(branch === 'painter' ? 'painter_done' : 'confirmation', data)
      return
    }
    if (resolvedStep.field_key === 'confirmed') { await showConfirmation(); return }
    await askStep(resolvedStep, opts?.fromStep, opts?.fromValue)
  }

  async function finishPainter(data: CollectedData) {
    goTo('painter_done')
    await savePainterSession(data)
    const firstName = data.name?.split(' ')[0]
    agentMessage(
      `Perfeito${firstName ? `, **${firstName}**` : ''}! 🎉 Coletei suas informações.\n\nSeu cadastro **ainda não está concluído**: toque abaixo para finalizar e começar a receber pedidos.`,
      undefined,
      { cta: { label: '🖌️ Finalizar cadastro de pintor', href: '/seja-pintor' } },
    )
    const session = sessionId.current
    delay(2500).then(() => {
      if (sessionId.current !== session) return
      agentMessage(
        `🚀 **Turbine seus resultados com o Plano Pro**\n\nLeads ilimitados, PDF de orçamento profissional, perfil em destaque e Selo Verificado Pinte Rápido.\n\n**R$97/mês** · 30 dias grátis para começar`,
        undefined,
        { cta: { label: '⚡ Ver Plano Pro', href: '/portal/pintor/assinatura' } },
      )
    })
  }

  // ── Inicialização da conversa ───────────────────────────────────────────────
  // Motor conversacional único (mesmo endpoint usado pelo WhatsApp): conduz a
  // fase de descoberta ("o que a pessoa quer pintar") em linguagem livre.
  // A garantia de captar todos os campos da regra de negócio não depende do
  // texto do modelo — o servidor só devolve ready_for_summary quando o
  // checklist determinístico (agent_flow_steps) está 100% completo.
  async function runAiDiscoveryTurn(text: string, mediaUrls?: string[]) {
    goTo('ai_chat')
    lastDiscoveryRef.current = { text, mediaUrls }
    setLoading(true)
    try {
      const { data: turn, error } = await supabase.functions.invoke('agent-chat', {
        body: {
          session_id: sessionId.current,
          message: text || '__init__',
          action: 'chat_turn',
          channel: 'web',
          collected_data: dataRef.current,
          media_urls: mediaUrls?.length ? mediaUrls : undefined,
        },
      })
      if (error || !turn?.message) throw new Error('chat_turn failed')

      const before = dataRef.current
      const newData: CollectedData = { ...before, ...(turn.collected_data as CollectedData) }
      dataRef.current = newData
      setCollectedData(newData)
      setLoading(false)

      if (turn.role === 'painter') {
        newData.role = 'painter'
        agentMessage(turn.message as string)
        await delay(400)
        const steps = await getSteps()
        await advanceToState(branchSteps(steps, 'painter')[0]?.step_key ?? 'painter_done', newData)
        return
      }

      const replies = (turn.quick_replies as string[] | undefined) ?? undefined
      const asksNeighborhood = !!replies?.includes(OTHER_NEIGHBORHOOD)
      const unknownName = neighborhoodRef.current.asked && asksNeighborhood
        ? unrecognizedNeighborhood(before, newData, text)
        : null
      neighborhoodRef.current.asked = asksNeighborhood

      if (unknownName) {
        agentMessage(
          `Não reconheci **${unknownName}** como bairro. É esse mesmo? Se não for, digite o nome de novo.`,
          [`${CONFIRM_NEIGHBORHOOD}${unknownName}`, ...(replies ?? [])],
        )
      } else {
        agentMessage(turn.message as string, replies, turn.multi_select ? { multiSelect: true } : undefined)
      }

      if (turn.ready_for_summary) {
        await delay(700)
        await advanceToState('show_summary', newData)
      }
    } catch (err) {
      console.error('chat_turn error:', err)
      setLoading(false)
      agentMessage('⚠️ Não consegui processar sua resposta. Verifique sua conexão e tente novamente.', [RETRY])
    }
  }

  // ── Inicialização da conversa ───────────────────────────────────────────────
  async function handleInit(text: string) {
    const steps = await getSteps()
    const data: CollectedData = { ...dataRef.current }
    const prefilled = new Set<string>()

    if (authUser) {
      if (authUser.name) { data.name = authUser.name; prefilled.add('name') }
      if (authUser.email) { data.email = authUser.email; prefilled.add('email') }
      if (authUser.phone) { data.whatsapp = authUser.phone; prefilled.add('whatsapp') }
      if (authUser.activeRole === 'painter') {
        data.role = 'painter'
        prefilled.add('role')
      }
    }

    // Early painter intent detection from first message (before LLM extraction)
    const wantsPainter = text !== '__init__' && isPainterIntent(text)
    if (wantsPainter && !data.role) {
      data.role = 'painter'
      prefilled.add('role')
    }

    dataRef.current = data
    setCollectedData(data)
    prefilledFieldsRef.current = prefilled

    if (data.role === 'painter') {
      await advanceToState(branchSteps(steps, 'painter')[0]?.step_key ?? 'painter_done', data)
      return
    }

    // Ainda não sabemos se é cliente ou pintor — pergunta determinística e
    // instantânea (sem custo de LLM), como hoje.
    if (text === '__init__' && !data.role) {
      const roleStep = branchSteps(steps, 'client').find(s => s.field_key === 'role')
      if (roleStep) {
        goTo(roleStep.step_key)
        saveSessionState(roleStep.step_key, data).catch(console.error)
        agentMessage(renderTemplate(roleStep, steps, data, authUser?.name), roleStep.quick_replies ?? undefined)
        return
      }
    }

    if (!data.role) {
      data.role = 'client'
      prefilled.add('role')
      dataRef.current = data
      setCollectedData(data)
    }

    await runAiDiscoveryTurn(text === '__init__' ? '' : text)
  }

  // ── Steps de mídia (media_upload, final_notes, custom) ──────────────────────
  async function handleMediaStep(steps: FlowStep[], step: FlowStep, text: string, mediaUrls: string[]) {
    let newData: CollectedData = { ...dataRef.current }

    if (mediaUrls.length > 0) {
      if (step.field_key === 'media_urls') {
        newData = setFieldValue(newData, step, [...(newData.media_urls || []), ...mediaUrls])
      } else {
        newData = { ...newData, notes_media_urls: [...(newData.notes_media_urls || []), ...mediaUrls] }
      }
    }

    const isSkip = !text.trim() || isSkipAnswer(text)
    if (!isSkip && step.field_key !== 'media_urls') {
      newData = setFieldValue(newData, step, text.trim())
    }

    dataRef.current = newData
    setCollectedData(newData)

    if (mediaUrls.length > 0 && !isSkip) {
      agentMessage(`Recebido! 📸 ${mediaUrls.length} ${mediaUrls.length === 1 ? 'arquivo recebido' : 'arquivos recebidos'}. Anotado também! ✍️`)
    } else if (mediaUrls.length > 0) {
      agentMessage(`Recebido! 📸 ${mediaUrls.length} ${mediaUrls.length === 1 ? 'imagem recebida' : 'imagens recebidas'}.`)
    } else if (!isSkip) {
      agentMessage('Anotado! ✍️')
    } else {
      agentMessage('Ok, vou prosseguir.')
    }

    let nextKey = resolveNext(steps, step, text, newData)
    if (correctionModeRef.current) nextKey = 'review'
    else if (step.field_key === 'final_notes') nextKey = 'show_summary'
    await delay(600)
    await advanceToState(nextKey, newData, { fromStep: step, fromValue: text })
  }

  // ── Valida texto livre; em campos críticos, tenta extrair via LLM antes de rejeitar ──
  async function validateStep(step: FlowStep, text: string): Promise<{ ok: boolean; value?: string; hint?: string }> {
    const validator = VALIDATORS[step.validation_type]
    const result = validator(text)
    if (result.ok) return { ok: true, value: text }

    if (EXTRACTABLE_VALIDATIONS.has(step.validation_type)) {
      setLoading(true)
      const extracted = await extractFieldWithLLM(step.field_key, text)
      setLoading(false)
      if (extracted) {
        const revalidation = validator(extracted)
        if (revalidation.ok) return { ok: true, value: extracted }
      }
    }

    return { ok: false, hint: result.hint || 'Não entendi, pode tentar de novo? 😊' }
  }

  // ── Salva o campo respondido e avança para o próximo step ───────────────────
  async function commitFieldAndAdvance(steps: FlowStep[], step: FlowStep, rawText: string) {
    const fieldValue = computeFieldValue(step, rawText)
    let newData = setFieldValue(dataRef.current, step, fieldValue) as CollectedData
    if (correctionModeRef.current) newData = applyCorrection(dataRef.current, newData)

    dataRef.current = newData
    setCollectedData(newData)

    // role_select respondido com "cliente" → motor conversacional único cuida
    // do resto da descoberta (o que a pessoa quer pintar). Se a resposta foi
    // texto livre substancial (não só o clique no quick-reply), repassa: pode
    // já conter a descrição do serviço (ex.: "quero pintar meu carro").
    if (step.field_key === 'role' && fieldValue === 'client') {
      const isPlainClick = /^(✅\s*)?sou cliente$/i.test(rawText.trim())
      await runAiDiscoveryTurn(isPlainClick ? '' : rawText)
      return
    }

    const nextKey = correctionModeRef.current ? 'review' : resolveNext(steps, step, rawText, newData)

    if (step.branch === 'client' && (step.field_key === 'email' || step.field_key === 'whatsapp')) {
      await savePartialLead(newData, nextKey)
      newData = dataRef.current
    }

    setLoading(true)
    await delay(400)
    setLoading(false)

    // Verifica se o email já está cadastrado e informa o usuário
    if (step.field_key === 'email' && fieldValue) {
      try {
        const { data: userCheck } = await supabase.functions.invoke('agent-chat', {
          body: { session_id: sessionId.current, message: '', history: [], action: 'check_email', email: fieldValue },
        })
        if (userCheck?.exists) {
          const firstName = (newData.name || '').split(' ')[0]
          agentMessage(
            userCheck.has_account
              ? `Reconheci seu e-mail${firstName ? `, ${firstName}` : ''}! 😊 Você já tem uma conta na Pinte Rápido — ao final, é só fazer login para acompanhar as propostas diretamente.`
              : `Ótimo! Encontrei um cadastro com este e-mail. 😊`
          )
          await delay(500)
        }
      } catch { /* silencioso — fluxo continua normalmente */ }
    }

    await advanceToState(nextKey, newData, { fromStep: step, fromValue: rawText })
  }

  async function submitRequest() {
    const steps = await getSteps()
    if (await askMissingServiceStep()) return
    const missingContact = findMissingContactStep(steps, dataRef.current)
    if (missingContact) {
      agentMessage('Falta só um detalhe antes de enviar. 😊')
      await askStep(missingContact)
      return
    }

    const data = dataRef.current
    const payload = toLeadPayload(data)
    goTo('generating_briefing')
    saveSessionState('generating_briefing', data).catch(console.error)
    agentMessage('Enviando seu pedido...')
    setLoading(true)

    const saved = await saveLead(data)
    if (!saved) {
      setLoading(false)
      goTo('send_failed')
      saveSessionState('send_failed', data).catch(console.error)
      agentMessage(
        '❌ **Seu pedido ainda não foi enviado.**\n\nTivemos um problema ao registrar. Suas respostas continuam aqui: tente novamente em instantes.',
        [RETRY_SEND, FIX_DATA],
      )
      return
    }

    const { protocol, calc } = saved
    const emailSent = await sendConfirmationEmail(payload.data, protocol, calc)
    await logSubmission(payload.data, protocol)
    const briefingData = await buildBriefing(payload.data, calc)

    goTo('briefing_ready')
    const visitLine = data.visit_notice ? `\n\n🏡 ${data.visit_notice}` : ''
    const emailLine = emailSent
      ? `Quando um pintor enviar uma proposta, você será avisado pelo e-mail **${data.email}**.`
      : `⚠️ Não conseguimos enviar o e-mail de confirmação para **${data.email}**. Seu pedido está registrado: **guarde o protocolo**.`
    agentMessage(
      `✅ **Pedido enviado com sucesso!**\n\nProtocolo: **${protocol}**\n\nSeu pedido no ${data.neighborhood} foi registrado. ${emailLine}${visitLine}`,
      undefined,
      { briefing: briefingData },
    )
    setLoading(false)

    // Clube upsell — delayed so it doesn't compete with the success message
    const session = sessionId.current
    delay(3500).then(() => {
      if (sessionId.current !== session) return
      agentMessage(
        `💡 **Quer garantir o melhor resultado?**\n\nMembros do **Clube Pinte Rápido** têm:\n• Prévia da pintura com IA antes de contratar\n• Pintores parceiros certificados com prioridade\n• Acompanhamento exclusivo da nossa equipe durante a obra\n\n**R$49/mês** · 10 gerações de IA incluídas`,
        undefined,
        { cta: { label: '👑 Conhecer o Clube — R$49/mês', href: '/clube' } },
      )
    })
  }

  async function saveLead(data: CollectedData): Promise<{ protocol: string; calc: BudgetCalc | null } | null> {
    try {
      const payload = toLeadPayload(data)
      const trackingData = await captureTracking().catch(() => ({}))
      const { data: result, error } = await supabase.functions.invoke('save-lead', {
        body: {
          protocol: data._partialProtocol, partial: false, role: 'client',
          data: { ...payload.data, tracking_data: trackingData }, custom_fields: payload.custom_fields,
        },
      })
      // save-lead responde 200 mesmo quando o insert falha, com `error` no corpo
      if (error || result?.error || !result?.protocol) {
        console.error('save-lead error:', error ?? result?.error)
        return null
      }
      return { protocol: result.protocol, calc: result.calc ?? null }
    } catch (err) {
      console.error('save-lead error:', err)
      return null
    }
  }

  async function sendConfirmationEmail(data: ReturnType<typeof toLeadPayload>['data'], protocol: string, calc: BudgetCalc | null): Promise<boolean> {
    try {
      const { data: resp, error } = await supabase.functions.invoke('send-notification-email', {
        body: {
          to: data.email,
          name: data.name,
          protocol,
          neighborhood: data.neighborhood || '',
          service_type: data.service_type || '',
          summary: buildSummary(await getSteps(), dataRef.current),
          calc_price_min: calc?.estimated_min,
          calc_price_max: calc?.estimated_max,
          area_m2: data.area_m2,
          num_rooms: data.num_rooms,
        },
      })
      if (error || resp?.error || resp?.client_sent === false) {
        console.error('[Email] not sent:', error ?? resp)
        return false
      }
      await supabase.from('leads').update({ email_confirmation_sent: true }).eq('protocol', protocol)
      return true
    } catch (err) {
      console.error('[Email] error:', err)
      return false
    }
  }

  async function logSubmission(data: ReturnType<typeof toLeadPayload>['data'], protocol: string) {
    try {
      await upsertSession('briefing_ready', data.whatsapp || data.email, { ...data, protocol }, 'client')
      await supabase.from('messages').insert({
        session_id: sessionId.current,
        channel: 'web',
        direction: 'inbound',
        body: JSON.stringify({ ...data, protocol }),
        ai_intent: 'lead_captured:client',
        metadata: { collected: data, protocol, browser: metadataRef.current },
      })
    } catch (err) {
      console.error('Submission log error:', err)
    }
  }

  async function savePainterSession(data: CollectedData) {
    try {
      await upsertSession('painter_registered', data.whatsapp || data.email, data, 'painter')
    } catch (err) {
      console.error('Painter session save error:', err)
    }
  }

  async function buildBriefing(data: ReturnType<typeof toLeadPayload>['data'], calc: BudgetCalc | null): Promise<BriefingData> {
    let briefingData: BriefingData | null = null
    try {
      const { data: fnData } = await supabase.functions.invoke('agent-chat', {
        body: {
          session_id: sessionId.current,
          message: 'Gere um briefing técnico.',
          history: [],
          media_urls: data.media_urls,
          action: 'generate_briefing',
          collected: data,
          metadata: metadataRef.current,
        },
      })
      if (fnData?.briefing) briefingData = fnData.briefing as BriefingData
    } catch (err) {
      console.warn('Briefing AI indisponível, usando fallback local:', err)
    }

    briefingData ??= {
      resumo_cliente: `${data.service_type} em ${data.property_type} no ${data.neighborhood}.`,
      briefing_tecnico: `Serviço: ${data.service_type}. Local: ${data.property_type} no ${data.neighborhood}. Estado das paredes: ${data.wall_condition}. Prazo: ${data.deadline}. Material: ${data.material}.`,
      tipo_servico: data.service_type || 'residential',
      superficies: data.surfaces ? data.surfaces.split(' + ') : [],
      estado_parede: data.wall_condition || 'unknown',
      confianca_metragem: 'baixa',
      confianca_preco: 'baixa',
      materiais_recomendados: [],
      perguntas_faltantes: [],
      riscos: [],
      observacoes_para_pintor: `Prazo: ${data.deadline}. Material: ${data.material}.`,
    }

    // Estimativa calculada pelo motor de regras sobrepõe valores da IA/fallback
    if (calc) {
      briefingData.preco_min_estimado = calc.estimated_min
      briefingData.preco_max_estimado = calc.estimated_max
      briefingData.confianca_preco = calc.confidence_label === 'média' ? 'media' : calc.confidence_label
    }
    return briefingData
  }

  // ── Função principal: processa a resposta do usuário ────────────────────────
  async function handleInput(input: string, mediaUrls: string[]) {
    const state = currentStateRef.current
    let text = input

    if (text === '__init__' || state === 'init') {
      await handleInit(text === RETRY ? '__init__' : text)
      return
    }

    const steps = await getSteps()
    const step = getStep(steps, state)

    // Anexo sem texto fora das etapas de mídia: guarda o arquivo e repete a pergunta
    if (!text.trim() && state !== 'ai_chat' && step?.step_type !== 'media') {
      if (mediaUrls.length === 0) return
      dataRef.current = { ...dataRef.current, media_urls: [...(dataRef.current.media_urls ?? []), ...mediaUrls] }
      setCollectedData(dataRef.current)
      agentMessage('📸 Recebi e anexei ao seu pedido!')
      if (step) await askStep(step)
      else if (state === 'show_summary') await showSummary()
      else if (state === 'correction_select') await showCorrectionMenu()
      return
    }

    if (text === RETRY && state !== 'ai_chat') {
      if (state === 'generating_briefing') await submitRequest()
      else if (step) await askStep(step)
      else await advanceToState('review', dataRef.current)
      return
    }

    if (state === 'correction_select') {
      if (text === BACK_TO_SUMMARY) { await advanceToState('review', dataRef.current); return }
      const wanted = text.trim().toLowerCase()
      const choice = correctionChoices(steps, dataRef.current).find(c =>
        c.label === text.trim() || c.label.toLowerCase().includes(wanted),
      )
      const target = choice && findClientStep(steps, choice.field)
      if (!target) { await showCorrectionMenu(); return }
      correctionModeRef.current = true
      await askStep(target)
      return
    }

    if (state === 'ai_chat') {
      if (/^outro bairro$/i.test(text.trim())) {
        neighborhoodRef.current.typingName = true
        agentMessage('Qual é o nome do **bairro**?')
        return
      }
      const confirmed = text.startsWith(CONFIRM_NEIGHBORHOOD)
      if (confirmed || (neighborhoodRef.current.typingName && text.trim().length > 2 && !text.includes('?'))) {
        const neighborhood = confirmed ? text.slice(CONFIRM_NEIGHBORHOOD.length) : text.trim()
        neighborhoodRef.current = { asked: false, typingName: false }
        dataRef.current = { ...dataRef.current, neighborhood }
        await runAiDiscoveryTurn(neighborhood)
        return
      }
      if (text === RETRY) {
        const last = lastDiscoveryRef.current
        await runAiDiscoveryTurn(last.text, last.mediaUrls)
        return
      }
      await runAiDiscoveryTurn(text, mediaUrls)
      return
    }

    if (state === 'show_summary') {
      if (/corrig|✏|\bn[aã]o\b|errad/i.test(text)) { await showCorrectionMenu(); return }
      if (/certo|continuar|confirm|✅|\b(sim|ok|isso|pode)\b/i.test(text)) { await startContact(); return }
      agentMessage('Está tudo certo com o resumo?', [SUMMARY_OK, FIX_DATA])
      return
    }

    if (step?.field_key === 'confirmed' || state === 'send_failed') {
      if (/corrig|✏|errad/i.test(text)) {
        reviewTargetRef.current = 'confirmation'
        await showCorrectionMenu()
        return
      }
      if (!/\bn[aã]o\b/i.test(text) && /confirm|enviar|✅|🔄|\b(sim|ok|pode)\b/i.test(text)) {
        await submitRequest()
        return
      }
      agentMessage(
        'Posso enviar seu pedido para os pintores?',
        state === 'send_failed' ? [RETRY_SEND, FIX_DATA] : step?.quick_replies ?? undefined,
      )
      return
    }

    if (state === 'briefing_ready') {
      agentMessage(
        `Seu pedido já foi registrado! 🎉\n\nPara acompanhar as propostas, crie sua conta grátis ou faça login no quadro acima. Para um novo pedido, toque em "Nova solicitação".`,
      )
      return
    }

    if (state === 'painter_done') {
      agentMessage('Para concluir seu cadastro de pintor, toque no botão abaixo. 👇', undefined, {
        cta: { label: '🖌️ Finalizar cadastro de pintor', href: '/seja-pintor' },
      })
      return
    }

    if (!step) { await advanceToState('review', dataRef.current); return }

    if (step.step_type === 'media') {
      await handleMediaStep(steps, step, text, mediaUrls)
      return
    }

    if (step.skippable && isSkipAnswer(text)) {
      await commitFieldAndAdvance(steps, step, 'pular')
      return
    }

    if (step.field_key === 'neighborhood') {
      if (/^outro( bairro)?$/i.test(text.trim())) {
        agentMessage('Qual é o nome do **bairro**?')
        return
      }
      const known = KNOWN_NEIGHBORHOODS.find(b => text.toLowerCase().includes(b.toLowerCase()))
      const value = known ?? (text.trim().length > 2 && !text.includes('?') ? text.trim() : null)
      if (value) { await commitFieldAndAdvance(steps, step, value); return }
    }

    if (step.step_type === 'text' && step.validation_type !== 'none') {
      const validation = await validateStep(step, text)
      if (!validation.ok) {
        agentMessage(validation.hint || 'Não entendi, pode tentar de novo? 😊', stepReplies(step))
        return
      }
      text = validation.value ?? text
    }

    if (step.step_type === 'quick_reply') {
      const value = matchQuickReply(step, text)
      if (value === null) {
        agentMessage('Por favor, escolha uma das opções abaixo. 👇', stepReplies(step), step.multi_select ? { multiSelect: true } : undefined)
        return
      }
      text = value
    }

    await commitFieldAndAdvance(steps, step, text)
  }

  function isStale(): boolean {
    return currentStateRef.current !== 'init' && Date.now() - lastActivityRef.current > IDLE_LIMIT_MS
  }

  async function sendMessage(text: string, files?: File[]) {
    if (busyRef.current) return
    if (text !== '__init__' && (isStale() || (!files?.length && isRestartRequest(text)))) {
      reset()
      return
    }
    lastActivityRef.current = Date.now()
    busyRef.current = true
    setBusy(true)
    try {
      let mediaUrls: string[] = []
      if (files?.length) {
        setLoading(true)
        const results = await Promise.all(files.map((f) => uploadMedia(f, sessionId.current).catch(() => null)))
        mediaUrls = results.filter((url): url is string => Boolean(url))
        setLoading(false)
        const failed = files.length - mediaUrls.length
        if (failed > 0) {
          agentMessage(`⚠️ ${failed} arquivo(s) não foram enviados. Tente anexar novamente.`)
          if (mediaUrls.length === 0 && !text.trim()) return
        }
      }

      if (text !== '__init__') userMessage(text, mediaUrls.length > 0 ? mediaUrls : undefined)
      await handleInput(text, mediaUrls)
    } catch (err) {
      console.error('[Koke] flow error:', err)
      setLoading(false)
      agentMessage('⚠️ Algo deu errado por aqui. Verifique sua conexão e tente novamente.', [RETRY])
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  function reset() {
    if (busyRef.current) return
    sessionId.current = startSession()
    metadataRef.current = getBrowserMetadata()
    dataRef.current = {}
    prefilledFieldsRef.current = new Set()
    correctionModeRef.current = false
    reviewTargetRef.current = 'show_summary'
    neighborhoodRef.current = { asked: false, typingName: false }
    setCollectedData({})
    setMessages([])
    goTo('init')
    sendMessage('__init__')
  }

  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState === 'visible' && isStale()) reset()
    }
    document.addEventListener('visibilitychange', onReturn)
    return () => document.removeEventListener('visibilitychange', onReturn)
  })

  const currentStep = getStep(loadedStepsRef.current, currentState)

  return {
    messages,
    loading,
    busy,
    sendMessage,
    reset,
    sessionId: sessionId.current,
    collectedData,
    currentState,
    currentInputType: currentStep?.step_type ?? 'text',
    currentValidation: currentStep?.validation_type ?? 'none',
  }
}
