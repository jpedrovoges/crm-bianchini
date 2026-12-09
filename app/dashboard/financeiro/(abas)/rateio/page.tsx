import { exigirPagina, GESTAO } from '@/lib/server/sessao'
import DespesasComuns from './DespesasComuns'

export default async function Page() {
  await exigirPagina(GESTAO, '/dashboard/financeiro')
  return <DespesasComuns />
}
