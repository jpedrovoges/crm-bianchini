import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { verifyToken, type Role, type SessionPayload } from '@/lib/auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

// Camada de acesso a dados no servidor (caminho A do SEGURANCA-PENDENTE):
// toda Server Action chama exigirSessao() antes de tocar no banco. O banco é
// acessado com a service role (só existe no servidor), então quem barra
// acesso indevido é esta checagem, não o RLS.
//
// Além de validar o cookie, confere no banco se o usuário continua ativo e
// com o mesmo perfil: o JWT vale 7 dias, e sem isso um usuário desativado
// ou rebaixado continuaria com acesso até o token expirar.

export class SemPermissao extends Error {
  constructor() { super('Sem permissão') }
}

export type Sessao = SessionPayload

export async function exigirSessao(roles?: Role[]): Promise<Sessao> {
  const token = (await cookies()).get('auth_token')?.value
  const sessao = token ? await verifyToken(token) : null
  if (!sessao) throw new SemPermissao()

  const { data } = await getSupabaseAdmin()
    .from('usuarios')
    .select('role, active, dentista_id')
    .eq('id', sessao.userId)
    .maybeSingle()
  const u = data as { role: Role; active: boolean; dentista_id: string | null } | null
  if (!u || !u.active || u.role !== sessao.role) throw new SemPermissao()
  if (roles && !roles.includes(u.role)) throw new SemPermissao()

  return { ...sessao, dentistaId: u.dentista_id }
}

// Guarda de página (Server Component): mesma checagem de exigirSessao(),
// mas redireciona em vez de lançar. Fica no page.tsx de cada rota, não no
// layout — layouts não re-renderizam na navegação entre rotas irmãs.
// redirect() lança internamente, por isso fica fora do try.
export async function exigirPagina(roles: Role[], destino = '/dashboard'): Promise<Sessao> {
  let sessao: Sessao | null = null
  try {
    sessao = await exigirSessao()
  } catch (e) {
    if (!(e instanceof SemPermissao)) throw e
  }
  if (!sessao) redirect('/login')
  if (!roles.includes(sessao.role)) redirect(destino)
  return sessao
}

export const EQUIPE: Role[] = ['admin', 'gestor', 'recepcao']
export const GESTAO: Role[] = ['admin', 'gestor']

// Retorno padrão das actions: erro como texto (em produção o Next esconde a
// mensagem de exceções lançadas em Server Actions).
export type Resultado<T> = { ok: true; data: T } | { ok: false; erro: string }

export async function executar<T>(fn: () => Promise<T>): Promise<Resultado<T>> {
  try {
    return { ok: true, data: await fn() }
  } catch (e) {
    if (e instanceof SemPermissao) return { ok: false, erro: 'Sem permissão para esta ação.' }
    return { ok: false, erro: e instanceof Error ? e.message : 'Erro inesperado.' }
  }
}

// Lança o erro do Supabase como exceção (capturada por executar()).
export function checar<T>(r: { data: T; error: { message: string; code?: string } | null }): T {
  if (r.error) {
    const err = new Error(r.error.message) as Error & { code?: string }
    err.code = r.error.code
    throw err
  }
  return r.data
}
