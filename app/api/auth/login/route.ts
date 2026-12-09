export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { signToken, type SessionPayload } from '@/lib/auth'
import { ipDaRequisicao, loginBloqueado, registrarTentativa, MENSAGEM_BLOQUEIO } from '@/lib/server/limiteLogin'

// Hash de uma senha qualquer: quando o usuário não existe, compara contra
// ele mesmo assim, pra resposta levar o mesmo tempo (não revela, pelo tempo,
// quais usernames existem).
const HASH_FALSO = bcrypt.hashSync('senha-que-nao-existe', 10)

const COOKIE_OPTS = {
  httpOnly: false,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  maxAge: 60 * 60 * 24 * 7,
  path: '/',
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function usuarios() { return getSupabaseAdmin().from('usuarios' as any) as any }

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase().slice(0, 100) : ''
  const password = typeof body?.password === 'string' ? body.password.slice(0, 200) : ''

  if (!username || !password) {
    return NextResponse.json({ error: 'Preencha usuário e senha' }, { status: 400 })
  }

  const ip = ipDaRequisicao(req)
  if (await loginBloqueado(username, ip)) {
    return NextResponse.json({ error: MENSAGEM_BLOQUEIO }, { status: 429 })
  }

  const { data: user } = await usuarios()
    .select('*')
    .eq('username', username)
    .eq('active', true)
    .maybeSingle()

  const ok = await bcrypt.compare(password, user?.password_hash ?? HASH_FALSO)
  if (!user || !ok) {
    await registrarTentativa(username, ip, false)
    // Mesma mensagem nos dois casos: não revela quais usernames existem.
    return NextResponse.json({ error: 'Usuário ou senha inválidos' }, { status: 401 })
  }
  await registrarTentativa(username, ip, true)

  const payload: SessionPayload = {
    userId: user.id,
    username: user.username,
    role: user.role,
    dentistaId: user.dentista_id ?? null,
    forcePasswordChange: user.force_password_change,
  }

  const token = await signToken(payload)

  let redirect = '/dashboard'
  if (user.force_password_change) redirect = '/dashboard/change-password'
  else if (user.role === 'dentista' && user.dentista_id) redirect = `/dashboard/financeiro/${user.dentista_id}`

  const res = NextResponse.json({ redirect })

  res.cookies.set('auth_token', token, { ...COOKIE_OPTS, httpOnly: true })
  res.cookies.set('session_info', encodeURIComponent(JSON.stringify({
    username: user.username,
    role: user.role,
    dentistaId: user.dentista_id ?? null,
    forcePasswordChange: user.force_password_change,
  })), COOKIE_OPTS)

  return res
}
