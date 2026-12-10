import OpenAI from 'npm:openai@4'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders } from '../_shared/cors.ts'
import { identifyCaller, isAdmin, supabaseSources } from '../_shared/caller.ts'
import { withoutMarkup } from '../_shared/untrusted.ts'
import { sendEmail, getAdminEmails } from '../_shared/email.ts'

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { db: { schema: 'pintae' } },
)


const EVENTS: Record<string, { subject: (d: Record<string, string>) => string; html: (d: Record<string, string>) => string }> = {
  new_lead: {
    subject: d => `[Pinte Rápido] 🎨 Novo lead — ${d.name} · ${d.neighborhood}`,
    html: d => `<h2>Nova solicitação recebida</h2><p><b>Cliente:</b> ${d.name}<br><b>Bairro:</b> ${d.neighborhood}<br><b>Serviço:</b> ${d.service_interest}<br><b>Protocolo:</b> ${d.protocol}</p><a href="https://pintai.agenscia.com/admin/leads">Ver no admin →</a>`,
  },
  lead_confirmed: {
    subject: d => `[Pinte Rápido] ✅ Pedido confirmado — ${d.protocol}`,
    html: d => `<h2>Pedido confirmado pelo cliente</h2><p><b>Protocolo:</b> ${d.protocol}<br><b>Cliente:</b> ${d.name}</p><a href="https://pintai.agenscia.com/admin/leads">Ver no admin →</a>`,
  },
  payment_received: {
    subject: d => `[Pinte Rápido] 💰 Pagamento recebido — R$ ${d.amount}`,
    html: d => `<h2>Pagamento confirmado pela Asaas</h2><p><b>Valor:</b> R$ ${d.amount}<br><b>Serviço:</b> ${d.service_request_id}</p><a href="https://pintai.agenscia.com/admin/payments">Ver pagamentos →</a>`,
  },
  new_painter: {
    subject: d => `[Pinte Rápido] 🖌️ Novo pintor cadastrado — ${d.name}`,
    html: d => `<h2>Novo pintor aguarda validação</h2><p><b>Nome:</b> ${d.name}<br><b>Especialidades:</b> ${d.specialties || '—'}</p><a href="https://pintai.agenscia.com/admin/painters">Revisar cadastro →</a>`,
  },
  high_severity_flag: {
    subject: d => `[Pinte Rápido] 🚨 Flag de moderação HIGH — ${d.flag_type}`,
    html: d => `<h2>Alerta de moderação</h2><p><b>Tipo:</b> ${d.flag_type}<br><b>Severidade:</b> HIGH<br><b>Mensagem:</b> ${d.message}</p><a href="https://pintai.agenscia.com/admin/moderation">Revisar →</a>`,
  },
  new_ad_pending: {
    subject: d => `[Pinte Rápido] 📢 Novo anúncio aguardando aprovação — ${d.partner}`,
    html: d => `<h2>Anúncio enviado por parceiro</h2><p><b>Parceiro:</b> ${d.partner}<br><b>Título:</b> ${d.title}</p><a href="https://pintai.agenscia.com/admin/ads">Aprovar →</a>`,
  },
  subscription_canceled: {
    subject: d => `[Pinte Rápido] ❌ Assinatura cancelada — ${d.user_name}`,
    html: d => `<h2>Assinatura cancelada</h2><p><b>Usuário:</b> ${d.user_name}<br><b>Plano:</b> ${d.plan_name}</p><a href="https://pintai.agenscia.com/admin/subscriptions">Ver assinaturas →</a>`,
  },
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const caller = await identifyCaller(req.headers.get('Authorization'), supabaseSources(supabase, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!))
    if (caller.kind !== 'service' && !isAdmin(caller)) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const { event, data } = withoutMarkup(await req.json() as { event: string; data: Record<string, string> })

    const template = EVENTS[event]
    if (!template) {
      return new Response(JSON.stringify({ error: `Unknown event: ${event}` }), { status: 400, headers: corsHeaders })
    }

    const adminEmails = await getAdminEmails(supabase)
    const subject = template.subject(data)
    const html = template.html(data)
    const sent = await Promise.all(adminEmails.map((to) => sendEmail(to, 'Admin Pinte Rápido', subject, html)))
    const ok = sent.some(Boolean)

    return new Response(JSON.stringify({ ok, event, sent_to: adminEmails }), {
      status: ok ? 200 : 502,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('send-admin-notification error:', err)
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: corsHeaders })
  }
})
