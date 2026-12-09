'use client'

import { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { buscarTodos } from '@/lib/celos'
import BarrasMensais from '@/components/BarrasMensais'

const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']

// Faturamento = tudo que entrou: todas as receitas de `lancamentos`, da
// clínica e de cada dentista. Repasses e pagamentos a dentistas ficam em
// tabelas próprias e não abatem daqui (mesma regra da aba Lançamentos do
// Financeiro).
type Receita = {
  data: string
  valor: number
  forma: string
  dentista_id: string | null
  dentistas: { nome: string } | null
}

function fmt(v: number) {
  return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function agrupar<K extends string>(itens: Receita[], chave: (r: Receita) => K) {
  return Object.entries(itens.reduce<Record<string, { total: number; count: number }>>((acc, r) => {
    const k = chave(r)
    acc[k] ??= { total: 0, count: 0 }
    acc[k].total += r.valor
    acc[k].count++
    return acc
  }, {})).map(([nome, v]) => ({ nome, ...v })).sort((a, b) => b.total - a.total)
}

export default function FaturamentoPage() {
  const hoje = new Date()
  const [ano, setAno] = useState(hoje.getFullYear())
  const [mes, setMes] = useState(hoje.getMonth())

  const [dados, setDados] = useState<{ ano: number; receitas: Receita[]; totalAnoAnterior: number; erro: string | null } | null>(null)
  const carregando = dados?.ano !== ano

  useEffect(() => {
    let cancelado = false
    Promise.all([
      buscarTodos<Receita>((de, ate) => supabase.from('lancamentos')
        .select('data, valor, forma, dentista_id, dentistas:dentistas!dentista_id(nome)')
        .eq('tipo', 'receita').gte('data', `${ano}-01-01`).lte('data', `${ano}-12-31`)
        .order('data').range(de, ate) as unknown as PromiseLike<{ data: Receita[] | null; error: { message: string } | null }>),
      buscarTodos<{ valor: number }>((de, ate) => supabase.from('lancamentos')
        .select('valor')
        .eq('tipo', 'receita').gte('data', `${ano - 1}-01-01`).lte('data', `${ano - 1}-12-31`)
        .range(de, ate)),
    ])
      .then(([receitas, anterior]) => {
        if (cancelado) return
        setDados({
          ano,
          receitas: receitas.map(r => ({ ...r, valor: Number(r.valor) })),
          totalAnoAnterior: anterior.reduce((s, r) => s + Number(r.valor), 0),
          erro: null,
        })
      })
      .catch((e: Error) => { if (!cancelado) setDados({ ano, receitas: [], totalAnoAnterior: 0, erro: e.message }) })
    return () => { cancelado = true }
  }, [ano])

  const receitas = carregando ? [] : dados!.receitas
  const porMes = Array.from({ length: 12 }, (_, i) => {
    const pref = `${ano}-${String(i + 1).padStart(2, '0')}`
    const doMes = receitas.filter(r => r.data.startsWith(pref))
    return { total: doMes.reduce((s, r) => s + r.valor, 0), count: doMes.length }
  })
  const totalAno = porMes.reduce((s, m) => s + m.total, 0)
  const mesesComFat = porMes.filter(m => m.count > 0).length
  const media = mesesComFat ? totalAno / mesesComFat : 0
  const totalAnoAnterior = dados?.totalAnoAnterior ?? 0
  const variacao = totalAnoAnterior > 0 ? ((totalAno - totalAnoAnterior) / totalAnoAnterior) * 100 : null

  const prefMes = `${ano}-${String(mes + 1).padStart(2, '0')}`
  const receitasMes = receitas.filter(r => r.data.startsWith(prefMes))
  const porDentista = agrupar(receitasMes, r => r.dentistas?.nome ?? 'Clínica (sem dentista)')
  const porForma = agrupar(receitasMes, r => r.forma)
  const totalMes = porMes[mes].total

  const lista = (titulo: string, itens: { nome: string; total: number; count: number }[]) => (
    <div className="card-p5">
      <h2 className="widget-title">{titulo}</h2>
      {itens.length === 0 ? <p className="empty-text">Sem faturamento em {MESES[mes]}</p> : (
        <div className="flex flex-col gap-2">
          {itens.map(i => (
            <div key={i.nome} className="movimento-item">
              <div className="dot-receita" />
              <div className="flex-1 min-w-0">
                <p className="mov-desc">{i.nome}</p>
                <p className="mov-meta">{i.count} lançamento(s) · {totalMes > 0 ? ((i.total / totalMes) * 100).toFixed(1).replace('.', ',') : 0}%</p>
              </div>
              <span className="text-sm font-medium text-receita flex-shrink-0">R$ {fmt(i.total)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )

  return (
    <div>
      <div className="page-header-row mb-6">
        <div>
          <h1 className="page-title">Faturamento</h1>
          <p className="page-subtitle">Tudo que entrou na clínica, mês a mês</p>
        </div>
      </div>

      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => setAno(a => a - 1)} className="btn-icon">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
        <span className="page-title text-sm">{ano}</span>
        <button onClick={() => setAno(a => a + 1)} className="btn-icon">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18l6-6-6-6"/></svg>
        </button>
      </div>

      {dados?.erro && <p className="text-sm text-red-400 mb-4">Erro ao carregar: {dados.erro}</p>}

      {carregando ? <p className="page-subtitle">Carregando...</p> : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
            <div className="card-p5">
              <p className="card-label">Faturamento anual {ano}</p>
              <p className="card-value text-receita">R$ {fmt(totalAno)}</p>
              <p className="card-sub">
                {variacao === null
                  ? `${receitas.length} lançamento(s)`
                  : `${variacao >= 0 ? '+' : ''}${variacao.toFixed(1).replace('.', ',')}% vs ${ano - 1} (R$ ${fmt(totalAnoAnterior)})`}
              </p>
            </div>
            <div className="card-p5">
              <p className="card-label">Faturamento de {MESES[mes]}</p>
              <p className="card-value text-receita">R$ {fmt(totalMes)}</p>
              <p className="card-sub">{porMes[mes].count} lançamento(s)</p>
            </div>
            <div className="card-p5">
              <p className="card-label">Média mensal</p>
              <p className="card-value">R$ {fmt(media)}</p>
              <p className="card-sub">{mesesComFat} mês(es) com faturamento</p>
            </div>
          </div>

          <div className="card-p5 mb-6">
            <h2 className="widget-title">Faturamento mensal — {ano}</h2>
            <BarrasMensais
              valores={porMes.map(m => m.total)}
              selecionado={mes}
              onSelect={setMes}
              detalhe={i => `${porMes[i].count} lançamento(s)`}
            />
            <p className="mov-meta mt-2">Clique numa barra para ver o detalhe do mês.</p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {lista(`Por dentista — ${MESES[mes]}`, porDentista)}
            {lista(`Por forma — ${MESES[mes]}`, porForma)}

            <div className="card-p5">
              <h2 className="widget-title">Mês a mês</h2>
              <div className="flex flex-col">
                {porMes.map((m, i) => (
                  <button key={i} type="button" onClick={() => setMes(i)}
                    className="flex justify-between items-center py-2 px-2 rounded-md text-sm text-left transition-colors"
                    style={{
                      backgroundColor: i === mes ? 'var(--surface-muted)' : 'transparent',
                      borderBottom: '1px solid var(--border)',
                    }}>
                    <span style={{ color: i === mes ? 'var(--text-1)' : 'var(--text-2)' }}>{MESES[i]}</span>
                    <span className={m.total > 0 ? 'text-receita font-medium' : ''} style={m.total > 0 ? undefined : { color: 'var(--text-3)' }}>
                      R$ {fmt(m.total)}
                    </span>
                  </button>
                ))}
                <div className="flex justify-between items-center pt-3 px-2 text-sm font-semibold">
                  <span style={{ color: 'var(--text-1)' }}>Total {ano}</span>
                  <span className="text-receita">R$ {fmt(totalAno)}</span>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
