import Link from 'next/link'
import { exigirPagina, GESTAO } from '@/lib/server/sessao'
import { listarDentistasAtivos } from '@/app/actions/financeiro'
import { corAvatarD, iniciaisD } from '../../_components/shared'

export default async function DentistasPage() {
  await exigirPagina(GESTAO, '/dashboard/financeiro')
  const r = await listarDentistasAtivos()
  const dentistas = r.ok ? r.data : []

  return (
    <div>
      <p className="page-subtitle mb-6">
        Selecione um dentista para ver o movimento financeiro individual.
      </p>
      {dentistas.length === 0 ? (
        <div className="empty-state">
          <p className="page-subtitle text-sm">Nenhum dentista ativo</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {dentistas.map(d => (
            <Link key={d.id} href={`/dashboard/financeiro/${d.id}`}
              className="card-p5 block hover:border-[var(--border-hover)] transition-colors">
              <div className="flex items-center gap-3 mb-3">
                <div className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-semibold flex-shrink-0 ${corAvatarD(d.nome)}`}>
                  {iniciaisD(d.nome)}
                </div>
                <p className="patient-name">{d.nome}</p>
              </div>
              <p className="card-sub text-xs">Ver movimento →</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
