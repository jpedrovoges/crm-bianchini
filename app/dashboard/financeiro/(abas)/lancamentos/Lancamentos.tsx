'use client'

import { useState, useEffect } from 'react'
import { listarLancamentosFinanceiro } from '@/app/actions/financeiro'
import { MESES, FORMAS, fmt, toISO, type Lancamento } from '../../_components/shared'

type Periodo = 'mes' | 'ano'

export default function Lancamentos() {
  const hoje = new Date()
  const [periodo, setPeriodo] = useState<Periodo>('mes')
  const [mes, setMes] = useState(hoje.getMonth())
  const [ano, setAno] = useState(hoje.getFullYear())

  // lançamentos gerais
  const [lancamentos, setLancamentos] = useState<Lancamento[]>([])
  const [loading, setLoading] = useState(true)
  // Filtro por forma de pagamento: clicar numa linha de "Receitas por Forma"
  // mostra só as receitas daquela forma em "Lançamentos do Período".
  const [formaFiltro, setFormaFiltro] = useState<string | null>(null)

  useEffect(() => {
    setLoading(true)
    const inicio = periodo === 'mes' ? toISO(ano, mes, 1) : `${ano}-01-01`
    const fim    = periodo === 'mes' ? toISO(ano, mes, new Date(ano, mes + 1, 0).getDate()) : `${ano}-12-31`
    // Receitas sem filtro de dentista: o faturamento da clínica é tudo que
    // entrou, inclusive o lançado em nome de cada dentista. Repasses e
    // pagamentos a dentistas ficam em tabelas próprias e não entram aqui.
    // Despesas só as sem dentista_id: as com dentista_id são as cotas
    // internas do fechamento do Rateio (forma 'Interno'), que repetiriam
    // despesas já contadas.
    listarLancamentosFinanceiro(inicio, fim).then(r => {
      if (r.ok) setLancamentos(r.data as unknown as Lancamento[])
      setLoading(false)
    })
  }, [mes, ano, periodo])

  function mesAnterior() {
    if (mes === 0) { setMes(11); setAno(a => a - 1) } else setMes(m => m - 1)
  }
  function proximoMes() {
    if (mes === 11) { setMes(0); setAno(a => a + 1) } else setMes(m => m + 1)
  }

  // ── Computed — lançamentos ──
  const receitas = lancamentos.filter(l => l.tipo === 'receita')
  const despesas = lancamentos.filter(l => l.tipo === 'despesa')
  const totalRec  = receitas.reduce((s, l) => s + l.valor, 0)
  const totalDesp = despesas.reduce((s, l) => s + l.valor, 0)

  // Formas vindas dos próprios lançamentos (receitas de dentista usam formas
  // fora da lista fixa, ex.: Elo Saúde).
  const formasReceita = Array.from(new Set([...FORMAS, ...receitas.map(l => l.forma)]))
  const porForma = formasReceita.map(forma => {
    const movs  = receitas.filter(l => l.forma === forma)
    const total = movs.reduce((s, l) => s + l.valor, 0)
    const count = movs.length
    return { forma, total, count }
  }).filter(f => f.count > 0)

  const porDentista = Object.values(receitas.reduce<Record<string, { nome: string; total: number; count: number }>>((acc, l) => {
    const nome = l.dentistas?.nome ?? 'Clínica (sem dentista)'
    acc[nome] ??= { nome, total: 0, count: 0 }
    acc[nome].total += l.valor
    acc[nome].count += 1
    return acc
  }, {})).sort((a, b) => b.total - a.total)

  // Derivado (sem effect): se a forma filtrada some ao trocar de mês, o
  // filtro deixa de valer sozinho.
  const formaAtiva = porForma.some(f => f.forma === formaFiltro) ? formaFiltro : null
  const lancamentosVisiveis = formaAtiva
    ? lancamentos.filter(l => l.tipo === 'receita' && l.forma === formaAtiva)
    : lancamentos

  const porData = lancamentosVisiveis.reduce<Record<string, Lancamento[]>>((acc, l) => {
    acc[l.data] = acc[l.data] ? [...acc[l.data], l] : [l]
    return acc
  }, {})
  const datas = Object.keys(porData).sort((a, b) => b.localeCompare(a))

  const porMes = Array.from({ length: 12 }, (_, i) => {
    const mesStr = String(i + 1).padStart(2, '0')
    const movs   = lancamentos.filter(l => l.data.startsWith(`${ano}-${mesStr}`))
    const rec    = movs.filter(l => l.tipo === 'receita').reduce((s, l) => s + l.valor, 0)
    const desp   = movs.filter(l => l.tipo === 'despesa').reduce((s, l) => s + l.valor, 0)
    return { mes: i, rec, desp, saldo: rec - desp }
  })

  const titulo = periodo === 'mes' ? `${MESES[mes]} ${ano}` : String(ano)

  return (
    <>
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <button onClick={periodo === 'mes' ? mesAnterior : () => setAno(a => a - 1)} className="btn-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6"/></svg>
          </button>
          <span className="page-title text-sm">{titulo}</span>
          <button onClick={periodo === 'mes' ? proximoMes : () => setAno(a => a + 1)} className="btn-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18l6-6-6-6"/></svg>
          </button>
        </div>
        <div
          className="flex gap-1 rounded-lg p-1 border border-[var(--border)]"
          style={{ backgroundColor: 'var(--surface-muted)' }}
        >
          {(['mes', 'ano'] as Periodo[]).map(p => (
            <button
              key={p}
              onClick={() => setPeriodo(p)}
              className={`px-3 py-1 text-xs rounded-md transition-colors ${
                periodo === p
                  ? 'bg-[var(--surface)] text-[var(--text-1)] font-medium'
                  : 'text-[var(--text-2)] hover:text-[var(--text-1)]'
              }`}
            >
              {p === 'mes' ? 'Mensal' : 'Anual'}
            </button>
          ))}
        </div>
      </div>

      {loading ? <p className="page-subtitle">Carregando...</p> : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
            <div className="card-p5">
              <p className="card-label">Faturamento</p>
              <p className="card-value text-receita">R$ {fmt(totalRec)}</p>
              <p className="card-sub">{receitas.length} lançamento(s)</p>
            </div>
            <div className="card-p5">
              <p className="card-label">Despesas</p>
              <p className="card-value text-despesa">R$ {fmt(totalDesp)}</p>
              <p className="card-sub">{despesas.length} lançamento(s)</p>
            </div>
            <div className="card-p5">
              <p className="card-label">Saldo</p>
              <p className={`card-value ${totalRec - totalDesp >= 0 ? 'text-receita' : 'text-despesa'}`}>
                R$ {fmt(totalRec - totalDesp)}
              </p>
              <p className="card-sub">{lancamentos.length} no total</p>
            </div>
          </div>

          {/* ── Visão anual: cards por mês ── */}
          {periodo === 'ano' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {porMes.map(({ mes: m, rec, desp, saldo }) => (
                <div key={m} className="card-p5">
                  <p className="text-sm font-medium mb-3" style={{ color: 'var(--text-1)' }}>{MESES[m]}</p>
                  <div className="flex flex-col gap-2">
                    <div className="flex justify-between items-center">
                      <span className="text-xs" style={{ color: 'var(--text-3)' }}>Entrada</span>
                      <span className="text-sm font-medium text-receita">R$ {fmt(rec)}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-xs" style={{ color: 'var(--text-3)' }}>Saída</span>
                      <span className="text-sm font-medium text-despesa">R$ {fmt(desp)}</span>
                    </div>
                    <div className="flex justify-between items-center pt-2" style={{ borderTop: '1px solid var(--border)' }}>
                      <span className="text-xs font-medium" style={{ color: 'var(--text-2)' }}>Saldo</span>
                      <span className={`text-sm font-semibold ${saldo >= 0 ? 'text-receita' : 'text-despesa'}`}>
                        R$ {fmt(saldo)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="card-p5">
              <h2 className="widget-title">Receitas por Forma</h2>
              {porForma.length === 0 ? (
                <p className="empty-text">Sem receitas no período</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {porForma.sort((a, b) => b.total - a.total).map(f => (
                    <button
                      key={f.forma}
                      type="button"
                      onClick={() => setFormaFiltro(formaAtiva === f.forma ? null : f.forma)}
                      className="movimento-item w-full text-left cursor-pointer transition-opacity"
                      style={{
                        opacity: formaAtiva && formaAtiva !== f.forma ? 0.45 : 1,
                        outline: formaAtiva === f.forma ? '1px solid rgb(52 211 153 / 0.6)' : undefined,
                        borderRadius: 8,
                      }}
                      title={formaAtiva === f.forma ? 'Remover filtro' : `Mostrar só ${f.forma}`}
                    >
                      <div className="dot-receita" />
                      <div className="flex-1 min-w-0">
                        <p className="mov-desc">{f.forma}</p>
                        <p className="mov-meta">{f.count} lançamento(s)</p>
                      </div>
                      <div className="w-10 flex-shrink-0">
                        <div className="w-full h-1 rounded-full" style={{ backgroundColor: 'var(--surface-muted)' }}>
                          <div
                            className="h-1 rounded-full bg-emerald-400"
                            style={{ width: `${totalRec > 0 ? (f.total / totalRec) * 100 : 0}%` }}
                          />
                        </div>
                      </div>
                      <span className="text-sm font-medium text-receita flex-shrink-0">R$ {fmt(f.total)}</span>
                    </button>
                  ))}
                  <div className="flex justify-between items-center pt-2 mt-1" style={{ borderTop: '1px solid var(--border)' }}>
                    <div>
                      <p className="text-xs font-medium" style={{ color: 'var(--text-2)' }}>Faturamento total</p>
                      <p className="mov-meta">{receitas.length} lançamento(s)</p>
                    </div>
                    <span className="text-sm font-semibold text-receita">R$ {fmt(totalRec)}</span>
                  </div>
                </div>
              )}

              {porDentista.length > 0 && (
                <>
                  <h2 className="widget-title mt-6">Faturamento por Dentista</h2>
                  <div className="flex flex-col gap-2">
                    {porDentista.map(d => (
                      <div key={d.nome} className="movimento-item">
                        <div className="dot-receita" />
                        <div className="flex-1 min-w-0">
                          <p className="mov-desc">{d.nome}</p>
                          <p className="mov-meta">{d.count} lançamento(s)</p>
                        </div>
                        <span className="text-sm font-medium text-receita flex-shrink-0">R$ {fmt(d.total)}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="lg:col-span-2 card-p5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="widget-title">Lançamentos do Período</h2>
                {formaAtiva && (
                  <button
                    type="button"
                    onClick={() => setFormaFiltro(null)}
                    className="text-xs px-2 py-1 rounded-full inline-flex items-center gap-1 mb-3"
                    style={{ backgroundColor: 'rgb(34 197 94 / 0.15)', color: 'rgb(74 222 128)' }}
                    title="Remover filtro"
                  >
                    Só {formaAtiva}
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg>
                  </button>
                )}
              </div>
              {lancamentos.length === 0 ? (
                <p className="empty-text">Nenhum lançamento em {titulo}</p>
              ) : (
                <div className="flex flex-col gap-5">
                  {datas.map(data => {
                    const movs = porData[data]
                    const [a, m, d] = data.split('-')
                    const r  = movs.filter(l => l.tipo === 'receita').reduce((s, l) => s + l.valor, 0)
                    const dp = movs.filter(l => l.tipo === 'despesa').reduce((s, l) => s + l.valor, 0)
                    return (
                      <div key={data}>
                        <div className="flex items-center justify-between mb-2">
                          <p className="text-xs font-semibold text-[var(--text-3)] uppercase tracking-widest">{d}/{m}/{a}</p>
                          <div className="flex gap-3">
                            {r  > 0 && <span className="text-xs text-receita">+R$ {fmt(r)}</span>}
                            {dp > 0 && <span className="text-xs text-despesa">-R$ {fmt(dp)}</span>}
                          </div>
                        </div>
                        <div className="flex flex-col gap-2">
                          {movs.map(l => {
                            const vinculo = l.tipo === 'receita'
                              ? (l.pacientes?.nome ?? null)
                              : (l.destinatarios?.nome ?? null)
                            // Despesa com dentista responsável é descontada dele;
                            // as demais entram no Rateio.
                            const destino = l.tipo === 'despesa'
                              ? (l.dentista_responsavel_id ? `Dentista: ${l.dentistas_responsavel?.nome ?? '—'}` : 'Rateio')
                              : null
                            const catLabel = l.categoria === 'venda' ? 'Venda' : l.categoria === 'procedimento' ? 'Procedimento' : null
                            return (
                              <div key={l.id} className="movimento-item">
                                <div className={l.tipo === 'receita' ? 'dot-receita' : 'dot-despesa'} />
                                <div className="flex-1 min-w-0">
                                  <p className="mov-desc">
                                    {l.descricao}
                                    {destino && (
                                      <span
                                        className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full align-middle"
                                        style={l.dentista_responsavel_id
                                          ? { backgroundColor: 'rgb(139 92 246 / 0.15)', color: 'rgb(167 139 250)' }
                                          : { backgroundColor: 'rgb(56 189 248 / 0.15)', color: 'rgb(56 189 248)' }}
                                      >
                                        {destino}
                                      </span>
                                    )}
                                  </p>
                                  <p className="mov-meta">
                                    {l.forma}
                                    {catLabel ? ` · ${catLabel}` : ''}
                                    {vinculo ? ` · ${vinculo}` : ''}
                                    {l.tipo === 'receita' && l.dentistas?.nome ? ` · ${l.dentistas.nome}` : ''}
                                    {l.observacao ? ` · ${l.observacao}` : ''}
                                    {l.nota_fiscal ? ` · NF${l.numero_nf ? ` ${l.numero_nf}` : ' a emitir'}` : ''}
                                  </p>
                                </div>
                                <p className={`text-sm font-medium flex-shrink-0 ${l.tipo === 'receita' ? 'text-receita' : 'text-despesa'}`}>
                                  {l.tipo === 'receita' ? '+' : '-'} R$ {fmt(l.valor)}
                                </p>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
          )}
        </>
      )}
    </>
  )
}
