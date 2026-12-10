import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { corsHeaders } from '../_shared/cors.ts'
import { signupRole, withoutMarkup } from '../_shared/untrusted.ts'
import { APP_URL, sendEmail } from '../_shared/email.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || ''
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })

  try {
    const { email, password, name, role, checkOnly } = await req.json()
    if (!email) {
      return new Response(JSON.stringify({ error: 'Email obrigatório' }), {
        status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    // ── checkOnly: verify if email exists + which providers are linked ──
    if (checkOnly) {
      const sbPintae = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { db: { schema: 'pintae' } })
      const { data: userData } = await sbPintae.from('users')
        .select('id, auth_user_id')
        .eq('email', email.toLowerCase().trim())
        .maybeSingle()

      if (!userData) {
        return new Response(JSON.stringify({ exists: false }), {
          status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }

      let providers: string[] = []
      if (userData.auth_user_id) {
        const { data: authUser } = await sb.auth.admin.getUserById(userData.auth_user_id)
        if (authUser?.user?.identities) {
          providers = (authUser.user.identities as { provider: string }[]).map(i => i.provider)
        }
      }

      return new Response(JSON.stringify({
        exists: true,
        providers,
        hasPasswordLogin: providers.includes('email'),
        hasGoogleLogin: providers.includes('google'),
      }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
    }

    if (!password) {
      return new Response(JSON.stringify({ error: 'Senha obrigatória' }), {
        status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const { data: claimed } = await createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { db: { schema: 'pintae' } })
      .from('users').select('role, roles, is_super_admin').eq('email', email.toLowerCase().trim())
    // sign-up does not prove ownership of the address, so it must not take over a privileged profile
    if (claimed?.some((u) => u.is_super_admin || u.role === 'admin' || u.roles?.includes('admin'))) {
      return new Response(JSON.stringify({ error: 'Este email já tem conta. Entre com o Google.' }), {
        status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const address = email.toLowerCase().trim()
    const { data: authData, error: authErr } = await sb.auth.admin.generateLink({
      type: 'signup',
      email: address,
      password,
      options: { data: { name: name || '', role: signupRole(role) } },
    })

    if (authErr) {
      const msg = authErr.message?.includes('already been registered')
        ? 'Este email já tem conta. Faça login.'
        : authErr.message || 'Erro ao criar conta'
      return new Response(JSON.stringify({ error: msg }), {
        status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (!authData.user) {
      return new Response(JSON.stringify({ error: 'Erro ao criar usuário' }), {
        status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const link = `${APP_URL}/confirmar?token=${encodeURIComponent(authData.properties.hashed_token)}`
    const sent = await sendEmail(address, withoutMarkup(String(name || '')), 'Confirme seu e-mail | Pinte Rápido Floripa',
      `<p>Para ativar sua conta na Pinte Rápido, confirme seu e-mail:</p><p><a href="${link}">Confirmar e-mail</a></p><p>Se não foi você, ignore esta mensagem.</p>`)
    if (!sent) {
      await sb.auth.admin.deleteUser(authData.user.id)
      return new Response(JSON.stringify({ error: 'Não conseguimos enviar o e-mail de confirmação. Tente novamente ou entre com o Google.' }), {
        status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Create pintae.users record
    const sbPintae = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { db: { schema: 'pintae' } })
    const trimmedEmail = email.toLowerCase().trim()

    const { data: existing } = await sbPintae.from('users')
      .select('id').eq('email', trimmedEmail).maybeSingle()

    if (existing) {
      await sbPintae.from('users').update({
        auth_user_id: authData.user.id,
        name: name || undefined,
        status: 'pending',
        terms_accepted_at: new Date().toISOString(),
      }).eq('id', existing.id)
    } else {
      await sbPintae.from('users').insert({
        auth_user_id: authData.user.id,
        role: signupRole(role),
        roles: [signupRole(role)],
        name: name || '',
        email: trimmedEmail,
        phone: `auto_${authData.user.id.slice(0, 8)}`,
        status: 'pending',
        terms_accepted_at: new Date().toISOString(),
      })
    }

    return new Response(JSON.stringify({
      ok: true,
      user_id: authData.user.id,
      email: authData.user.email,
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('register-user error:', err)
    return new Response(JSON.stringify({ error: 'Erro interno. Tente novamente.' }), {
      status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
