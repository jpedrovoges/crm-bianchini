import { exigirPagina, GESTAO } from '@/lib/server/sessao'
import Lancamentos from './Lancamentos'

export default async function Page() {
  await exigirPagina(GESTAO, '/dashboard/financeiro')
  return <Lancamentos />
}
