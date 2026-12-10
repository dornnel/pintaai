import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'

export function ConfirmEmailPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const token = params.get('token')
  const [failed, setFailed] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    // the token works once, and StrictMode runs effects twice
    if (!token || started.current) return
    started.current = true
    supabase.auth.verifyOtp({ token_hash: token, type: 'signup' }).then(({ error }) => {
      if (error) setFailed(true)
      else navigate('/auth/callback', { replace: true })
    })
  }, [token, navigate])

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 text-center gap-4">
      {failed || !token ? (
        <>
          <h1 className="text-xl font-bold text-gray-900">Este link não é mais válido</h1>
          <p className="text-gray-500">Se você já confirmou, é só entrar. Se não, faça o cadastro novamente.</p>
          <Link to="/login" className="px-6 py-3 bg-brand text-white font-semibold rounded-2xl">Ir para o login</Link>
        </>
      ) : (
        <p className="text-gray-500">Confirmando seu e-mail…</p>
      )}
    </div>
  )
}
