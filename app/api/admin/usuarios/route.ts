export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { randomInt } from 'crypto'
import bcrypt from 'bcryptjs'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { exigirSessao, SemPermissao, type Sessao } from '@/lib/server/sessao'
import type { Role } from '@/lib/auth'

const ROLES: Role[] = ['admin', 'gestor', 'recepcao', 'dentista']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Só admin. A sessão é conferida no banco (ativo + perfil), não só pelo cookie.
async function getAdmin(): Promise<Sessao | null> {
  try { return await exigirSessao(['admin']) }
  catch (e) { if (e instanceof SemPermissao) return null; throw e }
}

function usuarios() { return getSupabaseAdmin().from('usuarios') }

function erro(msg: string, status = 400) { return NextResponse.json({ error: msg }, { status }) }

// Senha temporária aleatória pro reset (sem caracteres que se confundem:
// 0/O, 1/l/I). O usuário é obrigado a trocar no próximo login.
function senhaTemporaria() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 10 }, () => chars[randomInt(chars.length)]).join('')
}

async function dentistaExiste(id: string) {
  const { data } = await getSupabaseAdmin().from('dentistas').select('id').eq('id', id).maybeSingle()
  return !!data
}

export async function GET() {
  if (!await getAdmin()) return erro('Sem permissão', 403)
  const { data } = await usuarios()
    .select('id, username, role, dentista_id, force_password_change, active, created_at')
    .order('username')
  return NextResponse.json(data)
}

export async function POST(req: NextRequest) {
  if (!await getAdmin()) return erro('Sem permissão', 403)
  const body = await req.json().catch(() => ({}))
  const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : ''
  const role = body?.role as Role
  const senha = typeof body?.senha === 'string' ? body.senha : ''
  const dentista_id = body?.dentista_id || null

  if (!username || !role || !senha) return erro('Campos obrigatórios faltando')
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) return erro('Usuário deve ter 3 a 40 caracteres: letras minúsculas, números, ponto, hífen ou sublinhado')
  if (!ROLES.includes(role)) return erro('Perfil inválido')
  if (senha.length < 6) return erro('Senha deve ter no mínimo 6 caracteres')
  if (senha.length > 200) return erro('Senha longa demais')
  if (role === 'dentista') {
    if (!dentista_id || !UUID.test(dentista_id) || !await dentistaExiste(dentista_id)) return erro('Vincule o usuário dentista a um dentista cadastrado')
  } else if (dentista_id) {
    return erro('Só usuários com perfil dentista são vinculados a um dentista')
  }

  const hash = await bcrypt.hash(senha, 10)
  const { data, error } = await usuarios()
    .insert({ username, password_hash: hash, role, dentista_id, force_password_change: false, active: true })
    .select('id, username, role, dentista_id, force_password_change, active')
    .single()

  if (error) return erro(error.code === '23505' ? 'Já existe um usuário com esse nome' : error.message, error.code === '23505' ? 400 : 500)
  return NextResponse.json({ usuario: data })
}

export async function PATCH(req: NextRequest) {
  const admin = await getAdmin()
  if (!admin) return erro('Sem permissão', 403)
  const body = await req.json().catch(() => ({}))
  const { id, action, dentista_id } = body ?? {}
  if (typeof id !== 'string' || !UUID.test(id)) return erro('Usuário inválido')

  const { data: alvo } = await usuarios().select('id, role, active').eq('id', id).maybeSingle()
  if (!alvo) return erro('Usuário não encontrado', 404)

  if (action === 'reset_password') {
    const senha = senhaTemporaria()
    const hash = await bcrypt.hash(senha, 10)
    const { error } = await usuarios().update({ password_hash: hash, force_password_change: true }).eq('id', id)
    if (error) return erro(error.message, 500)
    // Mostrada uma vez pro admin repassar; não fica guardada em lugar nenhum.
    return NextResponse.json({ ok: true, senhaTemporaria: senha })
  }
  if (action === 'toggle_active') {
    if (id === admin.userId) return erro('Você não pode desativar o próprio usuário')
    const { error } = await usuarios().update({ active: !alvo.active }).eq('id', id)
    if (error) return erro(error.message, 500)
    return NextResponse.json({ ok: true })
  }
  if (action === 'force_change') {
    const { error } = await usuarios().update({ force_password_change: true }).eq('id', id)
    if (error) return erro(error.message, 500)
    return NextResponse.json({ ok: true })
  }
  if (action === 'set_dentista') {
    const novo = dentista_id || null
    if (alvo.role !== 'dentista') return erro('Só usuários com perfil dentista são vinculados a um dentista')
    // null = desvincular (o usuário dentista sem vínculo não consegue entrar).
    if (novo && (!UUID.test(novo) || !await dentistaExiste(novo))) return erro('Escolha um dentista cadastrado')
    const { error } = await usuarios().update({ dentista_id: novo }).eq('id', id)
    if (error) return erro(error.message, 500)
    return NextResponse.json({ ok: true })
  }

  return erro('Ação inválida')
}
