/**
 * WhatsApp Webhook — wraps agent-chat and returns only the `message` text.
 *
 * Supports multiple gateway formats:
 *   - Z-API: POST body { "body": "...", "from": "+55...", "phone": "..." }
 *   - Evolution API: POST body { "data": { "message": { "conversation": "..." }, "key": { "remoteJid": "..." } } }
 *   - Generic: POST body { "message": "...", "from": "..." }
 *   - Twilio: POST form-encoded with Body= and From= fields
 *
 * Set WHATSAPP_GATEWAY to one of: "zapi" | "evolution" | "twilio" | "generic"
 * Set ZAPI_INSTANCE_ID and ZAPI_TOKEN for Z-API
 * Set EVOLUTION_API_URL and EVOLUTION_API_KEY for Evolution API
 * Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN for Twilio
 */

import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from '../_shared/cors.ts'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { db: { schema: 'pintae' } },
)

const GATEWAY = (Deno.env.get('WHATSAPP_GATEWAY') || 'zapi').toLowerCase()
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

// Z-API config
const ZAPI_INSTANCE_ID = Deno.env.get('ZAPI_INSTANCE_ID') || ''
const ZAPI_TOKEN = Deno.env.get('ZAPI_TOKEN') || ''
const ZAPI_CLIENT_TOKEN = Deno.env.get('ZAPI_CLIENT_TOKEN') || ''

// Evolution API config
const EVOLUTION_API_URL = Deno.env.get('EVOLUTION_API_URL') || ''
const EVOLUTION_API_KEY = Deno.env.get('EVOLUTION_API_KEY') || ''
const EVOLUTION_INSTANCE = Deno.env.get('EVOLUTION_INSTANCE') || ''

// Twilio config
const TWILIO_SID = Deno.env.get('TWILIO_ACCOUNT_SID') || ''
const TWILIO_TOKEN = Deno.env.get('TWILIO_AUTH_TOKEN') || ''
const TWILIO_FROM = Deno.env.get('TWILIO_WHATSAPP_FROM') || ''

// ─── Parse incoming message from gateway ──────────────────────────────────────

interface ParsedMessage {
  from: string       // phone number with country code
  text: string       // message text
  sessionId: string  // unique session identifier
}

async function parseMessage(req: Request): Promise<ParsedMessage | null> {
  const contentType = req.headers.get('content-type') || ''

  if (GATEWAY === 'zapi') {
    const body = await req.json() as Record<string, unknown>
    const text = (body.body as string) || (body.text as string) || ''
    const from = (body.phone as string) || (body.from as string) || ''
    if (!text || !from || body.fromMe) return null
    return { from, text, sessionId: `whatsapp_${from.replace(/\D/g, '')}` }
  }

  if (GATEWAY === 'evolution') {
    const body = await req.json() as Record<string, unknown>
    const data = body.data as Record<string, unknown> | undefined
    if (!data) return null
    const msgData = data.message as Record<string, unknown> | undefined
    const keyData = data.key as Record<string, unknown> | undefined
    const text = (msgData?.conversation as string) || (msgData?.extendedTextMessage as Record<string, unknown>)?.text as string || ''
    const from = (keyData?.remoteJid as string)?.replace('@s.whatsapp.net', '') || ''
    const fromMe = keyData?.fromMe as boolean
    if (!text || !from || fromMe) return null
    return { from, text, sessionId: `whatsapp_${from.replace(/\D/g, '')}` }
  }

  if (GATEWAY === 'twilio') {
    const formText = await req.text()
    const params = new URLSearchParams(formText)
    const text = params.get('Body') || ''
    const from = (params.get('From') || '').replace('whatsapp:', '')
    if (!text || !from) return null
    return { from, text, sessionId: `whatsapp_${from.replace(/\D/g, '')}` }
  }

  // Generic fallback
  const body = await req.json() as Record<string, unknown>
  const text = (body.message as string) || (body.text as string) || (body.body as string) || ''
  const from = (body.from as string) || (body.phone as string) || ''
  if (!text || !from) return null
  return { from, text, sessionId: `whatsapp_${from.replace(/\D/g, '')}` }
}

// ─── Call agent-chat's unified conversational engine (same brain as the web chat) ──

interface ChatTurnResult {
  message: string
  collected_data: Record<string, unknown>
  ready_for_summary: boolean
  out_of_scope: boolean
  role?: string
}

async function callChatTurn(sessionId: string, userMessage: string): Promise<ChatTurnResult> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/agent-chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}`,
    },
    body: JSON.stringify({ session_id: sessionId, message: userMessage, action: 'chat_turn', channel: 'whatsapp' }),
  })

  if (!res.ok) {
    const err = await res.text()
    console.error('agent-chat error:', err)
    return { message: 'Desculpe, tive um problema. Pode repetir? 🙏', collected_data: {}, ready_for_summary: false, out_of_scope: false }
  }

  return await res.json() as ChatTurnResult
}

async function extractName(sessionId: string, text: string): Promise<string | null> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/agent-chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}` },
    body: JSON.stringify({ session_id: sessionId, message: '', history: [], action: 'extract_field', collected: { field: 'name', text } }),
  })
  if (!res.ok) return null
  const data = await res.json() as { extracted: string | null }
  return data.extracted
}

async function finalizeLead(sessionId: string, phone: string, data: Record<string, unknown>): Promise<{ protocol?: string }> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/save-lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${SUPABASE_SERVICE_KEY}` },
    body: JSON.stringify({ partial: false, role: 'client', data: { ...data, whatsapp: phone } }),
  })
  if (!res.ok) return {}
  const result = await res.json() as { protocol?: string; error?: string }
  if (result.error || !result.protocol) return {}
  await supabase.rpc('merge_session_collected_data', { p_session_id: sessionId, p_patch: { _phase: 'done', protocol: result.protocol } })
  return result
}

// ─── Send reply via gateway ────────────────────────────────────────────────────

async function sendReply(to: string, message: string, quickReplies: string[] | null): Promise<void> {
  // Format message with quick replies as numbered options (WhatsApp doesn't support buttons)
  let text = message
  if (quickReplies && quickReplies.length > 0) {
    text += '\n\n' + quickReplies.map((r, i) => `${i + 1}. ${r}`).join('\n')
  }

  if (GATEWAY === 'zapi' && ZAPI_INSTANCE_ID && ZAPI_TOKEN) {
    await fetch(`https://api.z-api.io/instances/${ZAPI_INSTANCE_ID}/token/${ZAPI_TOKEN}/send-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Client-Token': ZAPI_CLIENT_TOKEN },
      body: JSON.stringify({ phone: to, message: text }),
    })
    return
  }

  if (GATEWAY === 'evolution' && EVOLUTION_API_URL && EVOLUTION_INSTANCE) {
    await fetch(`${EVOLUTION_API_URL}/message/sendText/${EVOLUTION_INSTANCE}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': EVOLUTION_API_KEY },
      body: JSON.stringify({ number: to, text }),
    })
    return
  }

  if (GATEWAY === 'twilio' && TWILIO_SID) {
    const auth = btoa(`${TWILIO_SID}:${TWILIO_TOKEN}`)
    const body = new URLSearchParams({
      From: TWILIO_FROM || `whatsapp:${to}`,
      To: `whatsapp:${to}`,
      Body: text,
    })
    await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    return
  }

  console.warn(`[whatsapp-webhook] No gateway configured to send reply to ${to}`)
}

// ─── Main handler ─────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  // Webhook verification (some gateways do GET with challenge)
  if (req.method === 'GET') {
    const url = new URL(req.url)
    const challenge = url.searchParams.get('hub.challenge')
    if (challenge) return new Response(challenge, { status: 200 })
    return new Response('WhatsApp Webhook OK', { status: 200 })
  }

  const secret = Deno.env.get('WHATSAPP_WEBHOOK_TOKEN')
  if (!secret || new URL(req.url).searchParams.get('token') !== secret) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }

  try {
    const parsed = await parseMessage(req)
    if (!parsed) {
      return new Response(JSON.stringify({ ok: true, skipped: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const { from, text, sessionId } = parsed
    console.log(`[whatsapp-webhook] ${sessionId}: ${text.substring(0, 80)}`)

    const { data: session } = await supabase
      .from('conversation_sessions')
      .select('collected_data')
      .eq('session_id', sessionId)
      .maybeSingle()
    const sessionData = (session?.collected_data as Record<string, unknown>) || {}

    // Já finalizado nesta sessão — não reabre o fluxo, só agradece
    if (sessionData._phase === 'done') {
      await sendReply(from, 'Seu pedido já foi registrado — um pintor da região vai te chamar em breve! Para um novo pedido, é só me chamar de novo mais tarde. 🎨', null)
      return new Response(JSON.stringify({ ok: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // Estávamos esperando o nome para fechar o pedido — esta mensagem é a resposta
    if (sessionData._phase === 'awaiting_name') {
      const name = (await extractName(sessionId, text)) || text.trim()
      const dataForLead = { ...sessionData, name }
      const result = await finalizeLead(sessionId, from, dataForLead)
      await sendReply(
        from,
        result.protocol
          ? `Perfeito, ${name}! 🎉 Seu pedido foi registrado (protocolo ${result.protocol}). Um pintor da região vai avaliar e te enviar uma proposta em breve!`
          : `${name}, não consegui registrar seu pedido agora. 😕 Me mande seu nome novamente em alguns minutos para eu tentar de novo.`,
        null,
      )
      return new Response(JSON.stringify({ ok: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    // Resolve quick replies by number (usuário pode digitar "1" em vez do texto completo)
    let resolvedText = text
    const numMatch = text.trim().match(/^(\d+)$/)
    if (numMatch) {
      const lastReplies = sessionData.last_quick_replies as string[] | undefined
      if (lastReplies) {
        const idx = parseInt(numMatch[1]) - 1
        if (idx >= 0 && idx < lastReplies.length) resolvedText = lastReplies[idx]
      }
    }

    const turn = await callChatTurn(sessionId, resolvedText)
    let replyMessage = turn.message

    if (turn.ready_for_summary) {
      if (turn.collected_data.name) {
        const result = await finalizeLead(sessionId, from, turn.collected_data)
        replyMessage = result.protocol
          ? `${replyMessage}\n\nPerfeito, ${turn.collected_data.name}! 🎉 Seu pedido foi registrado (protocolo ${result.protocol}). Um pintor da região vai te enviar uma proposta em breve!`
          : `${replyMessage}\n\nNão consegui registrar seu pedido agora. 😕 Me mande "enviar" em alguns minutos para eu tentar de novo.`
      } else {
        await supabase.rpc('merge_session_collected_data', { p_session_id: sessionId, p_patch: { _phase: 'awaiting_name' } })
        replyMessage = `${replyMessage}\n\nAntes de eu enviar para os pintores, qual é o seu nome? 😊`
      }
    }

    await sendReply(from, replyMessage, null)

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('[whatsapp-webhook] error:', err)
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
