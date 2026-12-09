import { exigirPagina, GESTAO } from '@/lib/server/sessao'
import NotasFiscais from './NotasFiscais'

export default async function Page() {
  await exigirPagina(GESTAO, '/dashboard/financeiro')
  return <NotasFiscais />
}
