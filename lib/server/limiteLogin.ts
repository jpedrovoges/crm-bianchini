import type { NextRequest } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

// Limite de tentativas de login (tabela login_tentativas). Conta só as
// FALHAS na janela: 5 por usuário ou 20 por IP em 15 minutos bloqueiam novas
// tentativas até a janela passar. Login certo não zera o contador do IP, mas
// zera o do usuário (as falhas anteriores ao sucesso deixam de contar).

const JANELA_MIN = 15
const MAX_POR_USUARIO = 5
const MAX_POR_IP = 20

export function ipDaRequisicao(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for')
  return (fwd?.split(',')[0] || req.headers.get('x-real-ip') || 'desconhecido').trim().slice(0, 64)
}

const db = () => getSupabaseAdmin()

export async function loginBloqueado(username: string, ip: string): Promise<boolean> {
  const desde = new Date(Date.now() - JANELA_MIN * 60_000).toISOString()

  // Falhas do usuário contam só depois do último login certo dele.
  const { data: ultimoOk } = await db().from('login_tentativas').select('criado_em')
    .eq('username', username).eq('sucesso', true).gte('criado_em', desde)
    .order('criado_em', { ascending: false }).limit(1).maybeSingle()
  const desdeUsuario = (ultimoOk as { criado_em: string } | null)?.criado_em ?? desde

  const [porUsuario, porIp] = await Promise.all([
    db().from('login_tentativas').select('id', { count: 'exact', head: true })
      .eq('username', username).eq('sucesso', false).gt('criado_em', desdeUsuario),
    db().from('login_tentativas').select('id', { count: 'exact', head: true })
      .eq('ip', ip).eq('sucesso', false).gte('criado_em', desde),
  ])
  return (porUsuario.count ?? 0) >= MAX_POR_USUARIO || (porIp.count ?? 0) >= MAX_POR_IP
}

export async function registrarTentativa(username: string, ip: string, sucesso: boolean) {
  await db().from('login_tentativas').insert({ username: username.slice(0, 100), ip, sucesso })
  // Faxina: o histórico só importa dentro da janela.
  if (Math.random() < 0.05) {
    await db().from('login_tentativas').delete().lt('criado_em', new Date(Date.now() - 24 * 3600_000).toISOString())
  }
}

export const MENSAGEM_BLOQUEIO = `Muitas tentativas de login. Aguarde ${JANELA_MIN} minutos e tente de novo.`
