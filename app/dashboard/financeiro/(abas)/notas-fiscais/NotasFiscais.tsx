'use client'

import { useState, useEffect } from 'react'
import { listarNotasFiscais } from '@/app/actions/financeiro'
import { fmt, type NfItem } from '../../_components/shared'

export default function NotasFiscais() {
  const [emitidasNF, setEmitidasNF] = useState<NfItem[]>([])
  const [loadingEmitidas, setLoadingEmitidas] = useState(true)

  useEffect(() => {
    listarNotasFiscais(true).then(r => {
      if (r.ok) setEmitidasNF(r.data as unknown as NfItem[])
      setLoadingEmitidas(false)
    })
  }, [])

  return (
    <div>
      <p className="page-subtitle mb-6">
        Notas fiscais já emitidas.
      </p>

      {loadingEmitidas ? (
        <p className="page-subtitle">Carregando...</p>
      ) : emitidasNF.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="nav-icon">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
            </svg>
          </div>
          <p className="page-subtitle text-sm">Nenhuma nota fiscal emitida</p>
        </div>
      ) : (
        <div className="card-p5 flex flex-col gap-2">
          {emitidasNF.map(l => (
            <div key={l.id} className="movimento-item">
              <div className="flex-shrink-0 px-2 py-1 rounded text-xs font-mono font-semibold"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}>
                NF {l.numero_nf}
              </div>
              <div className="flex-1 min-w-0">
                <p className="mov-desc">{l.descricao}</p>
                <p className="mov-meta">
                  {l.data.split('-').reverse().join('/')}
                  {l.pacientes ? ` · ${l.pacientes.nome}` : ''}
                  {` · ${l.forma}`}
                </p>
              </div>
              <p className="text-sm font-medium text-receita flex-shrink-0">
                R$ {fmt(l.valorTotal)}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
