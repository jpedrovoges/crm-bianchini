export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { randomInt } from 'crypto'
import bcrypt from 'bcryptjs'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

// Setup inicial (cria os usuários com a tabela vazia). Rota pública, então
// fica DESLIGADA: só responde com PERMITIR_SETUP=1 no ambiente — ligue só
// pra montar um banco novo e desligue em seguida. Cada usuário ganha uma
// senha temporária aleatória (mostrada uma vez na resposta) e é obrigado a
// trocá-la no 1º login.
function senhaTemporaria() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
  return Array.from({ length: 10 }, () => chars[randomInt(chars.length)]).join('')
}

const USUARIOS = [
  { username: 'admin',               role: 'admin',     nomes: [] as string[] },
  { username: 'neia.andrade',        role: 'gestor',    nomes: ['neia', 'andrade'] },
  { username: 'recepcao',            role: 'recepcao',  nomes: [] as string[] },
  { username: 'marco.bianchini',     role: 'dentista',  nomes: ['marco', 'bianchini'] },
  { username: 'raissa.curtarelli',   role: 'dentista',  nomes: ['raissa', 'curtarelli'] },
  { username: 'nicole.lucca',        role: 'dentista',  nomes: ['nicole', 'lucca'] },
  { username: 'guilherme.biezus',    role: 'dentista',  nomes: ['guilherme', 'biezus'] },
  { username: 'jose.moises',         role: 'dentista',  nomes: ['jose', 'moises', 'moisés'] },
  { username: 'bruna.mueller',       role: 'dentista',  nomes: ['bruna', 'mueller', 'müller'] },
]

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function db() { return getSupabaseAdmin() as any }

export async function GET() {
  if (process.env.PERMITIR_SETUP !== '1') {
    return NextResponse.json({ error: 'Não encontrado' }, { status: 404 })
  }
  const { count } = await db().from('usuarios').select('*', { count: 'exact', head: true })
  if (count && count > 0) {
    return NextResponse.json({ error: 'Setup já foi executado. Usuários já existem.' }, { status: 400 })
  }

  const { data: dentistas } = await db().from('dentistas').select('id, nome')

  function matchDentista(nomes: string[]): string | null {
    if (!nomes.length || !dentistas) return null
    const d = dentistas.find((d: any) => // eslint-disable-line @typescript-eslint/no-explicit-any
      nomes.every(n => d.nome.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(
        n.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      ))
    )
    return d?.id ?? null
  }

  const senhas = USUARIOS.map(() => senhaTemporaria())
  const hashes = await Promise.all(senhas.map(s => bcrypt.hash(s, 10)))
  const rows = USUARIOS.map((u, i) => ({
    username: u.username,
    password_hash: hashes[i],
    role: u.role,
    dentista_id: matchDentista(u.nomes),
    force_password_change: true,
    active: true,
  }))

  const { error } = await db().from('usuarios').insert(rows)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true, senhasTemporarias: Object.fromEntries(USUARIOS.map((u, i) => [u.username, senhas[i]])) })
}
