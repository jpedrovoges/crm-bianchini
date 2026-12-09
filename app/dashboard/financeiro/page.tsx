import { redirect } from 'next/navigation'
import { exigirPagina, EQUIPE } from '@/lib/server/sessao'
import { ABAS, BASE } from './_components/shared'

// /dashboard/financeiro não tem tela própria: manda para a aba padrão do
// perfil. Aceita o antigo ?aba=... para não quebrar links salvos.
const ABA_LEGADA: Record<string, string> = { 'despesas-comuns': 'rateio' }

export default async function FinanceiroIndex({ searchParams }: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const sessao = await exigirPagina(EQUIPE)
  if (sessao.role === 'recepcao') redirect(`${BASE}/nf-a-fazer`)

  const param = (await searchParams).aba
  const aba = typeof param === 'string' ? (ABA_LEGADA[param] ?? param) : null
  const destino = ABAS.some(a => a.slug === aba) ? aba : 'lancamentos'
  redirect(`${BASE}/${destino}`)
}
