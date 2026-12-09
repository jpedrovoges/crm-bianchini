'use client'

import { useState, useEffect } from 'react'
import { listarNotasFiscais, emitirNotaFiscal, buscarFichaPaciente } from '@/app/actions/financeiro'
import { fmt, type NfItem, type PacienteFicha } from '../../_components/shared'
import FichaPacienteModal from '../../_components/FichaPacienteModal'
import { useSetPendentesNF } from '../../_components/AbasFinanceiro'

export default function NfAFazer() {
  const setBadge = useSetPendentesNF()
  // NF a fazer
  const [pendentesNF, setPendentesNF] = useState<NfItem[]>([])
  const [loadingNF, setLoadingNF] = useState(true)
  const [editandoNF, setEditandoNF] = useState<string | null>(null)
  const [expandidoNF, setExpandidoNF] = useState<string | null>(null)
  const [numeroNFEdit, setNumeroNFEdit] = useState('')
  const [salvandoNF, setSalvandoNF] = useState(false)
  const [fichaAberta, setFichaAberta] = useState(false)
  const [fichaPaciente, setFichaPaciente] = useState<PacienteFicha | null>(null)
  const [carregandoFicha, setCarregandoFicha] = useState(false)

  useEffect(() => {
    listarNotasFiscais(false).then(r => {
      if (r.ok) setPendentesNF(r.data as unknown as NfItem[])
      setLoadingNF(false)
    })
  }, [])

  // Mantém o badge da barra de abas em dia.
  useEffect(() => { setBadge(pendentesNF.length) }, [pendentesNF.length, setBadge])

  async function emitirNF(id: string) {
    if (!numeroNFEdit.trim()) return
    setSalvandoNF(true)
    const numero = numeroNFEdit.trim()
    // O servidor replica o número pras parcelas-irmãs (a nota é uma só).
    const r = await emitirNotaFiscal(id, numero)
    if (!r.ok) { setSalvandoNF(false); return }
    setPendentesNF(prev => prev.filter(l => l.id !== id))
    setEditandoNF(null)
    setNumeroNFEdit('')
    setSalvandoNF(false)
  }

  async function abrirFichaPaciente(id: string) {
    setFichaAberta(true)
    setCarregandoFicha(true)
    setFichaPaciente(null)
    const r = await buscarFichaPaciente(id)
    setFichaPaciente(r.ok ? (r.data as PacienteFicha | null) : null)
    setCarregandoFicha(false)
  }

  function fecharFicha() {
    setFichaAberta(false)
    setFichaPaciente(null)
  }

  return (
    <>
      <div>
        <p className="page-subtitle mb-6">
          Lançamentos que precisam de nota fiscal — emita e registre o número abaixo.
        </p>

        {loadingNF ? (
          <p className="page-subtitle">Carregando...</p>
        ) : pendentesNF.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="nav-icon">
                <path d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 0 0 1.946-.806 3.42 3.42 0 0 1 4.438 0 3.42 3.42 0 0 0 1.946.806 3.42 3.42 0 0 1 3.138 3.138 3.42 3.42 0 0 0 .806 1.946 3.42 3.42 0 0 1 0 4.438 3.42 3.42 0 0 0-.806 1.946 3.42 3.42 0 0 1-3.138 3.138 3.42 3.42 0 0 0-1.946.806 3.42 3.42 0 0 1-4.438 0 3.42 3.42 0 0 0-1.946-.806 3.42 3.42 0 0 1-3.138-3.138 3.42 3.42 0 0 0-.806-1.946 3.42 3.42 0 0 1 0-4.438 3.42 3.42 0 0 0 .806-1.946 3.42 3.42 0 0 1 3.138-3.138z"/>
              </svg>
            </div>
            <p className="page-subtitle text-sm">Nenhuma NF pendente</p>
            <p className="card-sub mt-1">Todas as notas fiscais foram emitidas</p>
          </div>
        ) : (
          <div className="card-p5 flex flex-col gap-2">
            {pendentesNF.map(l => {
              const expandido = expandidoNF === l.id
              const emitindo  = editandoNF === l.id
              const catLabel  = l.categoria === 'venda' ? 'Venda' : l.categoria === 'procedimento' ? 'Procedimento' : null
              return (
                <div key={l.id} className="flex flex-col gap-2">
                  <div
                    className="movimento-item cursor-pointer"
                    onClick={() => { if (!emitindo) setExpandidoNF(expandido ? null : l.id) }}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="mov-desc">{l.descricao}</p>
                      <p className="mov-meta">
                        {l.data.split('-').reverse().join('/')}
                        {l.pacientes ? ` · ${l.pacientes.nome}` : ''}
                        {` · ${l.forma}`}
                      </p>
                    </div>
                    <p className="text-sm font-medium text-receita flex-shrink-0">R$ {fmt(l.valorTotal)}</p>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                      className={`nav-icon flex-shrink-0 transition-transform ${expandido ? 'rotate-180' : ''}`}>
                      <path d="M6 9l6 6 6-6"/>
                    </svg>
                  </div>

                  {expandido && (
                    <div className="pl-4 flex flex-col gap-3 pb-2" style={{ borderLeft: '2px solid var(--border)' }}>
                      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
                        {catLabel && (
                          <><span style={{ color: 'var(--text-3)' }}>Categoria</span><span style={{ color: 'var(--text-1)' }}>{catLabel}</span></>
                        )}
                        {l.pacientes && (
                          <><span style={{ color: 'var(--text-3)' }}>Paciente</span><span style={{ color: 'var(--text-1)' }}>{l.pacientes.nome}</span></>
                        )}
                        {l.dentistas && (
                          <><span style={{ color: 'var(--text-3)' }}>Profissional</span><span style={{ color: 'var(--text-1)' }}>{l.dentistas.nome}</span></>
                        )}
                        <><span style={{ color: 'var(--text-3)' }}>Forma</span><span style={{ color: 'var(--text-1)' }}>{l.forma}</span></>
                        <>
                          <span style={{ color: 'var(--text-3)' }}>Valor</span>
                          <span className="text-receita font-medium">
                            R$ {fmt(l.valorTotal)}
                            {l.idsIrmaos.length > 0 && ` (total — ${l.idsIrmaos.length + 1}x)`}
                          </span>
                        </>
                        {l.observacao && (
                          <><span style={{ color: 'var(--text-3)' }}>Procedimento</span><span style={{ color: 'var(--text-1)' }}>{l.observacao}</span></>
                        )}
                      </div>

                      {emitindo ? (
                        <div className="flex gap-2">
                          <input type="text" value={numeroNFEdit} onChange={e => setNumeroNFEdit(e.target.value)}
                            placeholder="Número da NF" className="form-input flex-1" autoFocus />
                          <button onClick={() => emitirNF(l.id)} disabled={!numeroNFEdit.trim() || salvandoNF}
                            className="btn-primary px-4 py-2 flex-shrink-0">
                            {salvandoNF ? '...' : 'Confirmar'}
                          </button>
                          <button onClick={() => { setEditandoNF(null); setNumeroNFEdit('') }}
                            className="btn-secondary px-3 py-2 flex-shrink-0">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                          </button>
                        </div>
                      ) : (
                        <div className="flex gap-2">
                          <button onClick={() => { setEditandoNF(l.id); setNumeroNFEdit('') }}
                            className="btn-primary px-3 py-1.5 text-xs self-start">
                            Emitir NF
                          </button>
                          {l.paciente_id && (
                            <button onClick={() => abrirFichaPaciente(l.paciente_id as string)}
                              className="btn-secondary px-3 py-1.5 text-xs self-start">
                              Ver ficha do paciente
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
      {fichaAberta && (
        <FichaPacienteModal carregando={carregandoFicha} paciente={fichaPaciente} onFechar={fecharFicha} />
      )}
    </>
  )
}
