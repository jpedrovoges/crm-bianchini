import { exigirPagina, EQUIPE } from '@/lib/server/sessao'
import NfAFazer from './NfAFazer'

export default async function Page() {
  await exigirPagina(EQUIPE)
  return <NfAFazer />
}
