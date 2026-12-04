'use client'

import { useState, useEffect } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import ImportarCelos from './ImportarCelos'
import { useSession } from '@/app/dashboard/SessionProvider'
import { IMPOSTO_NF_PCT } from '@/lib/financeiro'
import {
  buscarFechamento, calcularFechamentoMensal, valorFinalFechamento,
  type FechamentoRegistro, type FechamentoMensalResultado,
} from '@/lib/fechamentoMensal'
import FechamentoBreakdown from './FechamentoBreakdown'
import { atualizarValorLancamento, parseParcela } from '@/lib/lancamentoValor'

const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']
const FORMAS = ['Pix', 'Dinheiro', 'Cartão Crédito', 'Cartão Débito', 'Convênio', 'Rateio', 'Desconto']

type Periodo = 'mes' | 'ano'

type Pagamento = {
  id: string
  dentista_id: string
  valor: number
  data: string
  forma: string
  descricao: string | null
  created_at: string
}

type Lancamento = {
  id: string
  data: string
  tipo: 'receita' | 'despesa'
  descricao: string
  valor: number
  forma: string
  nota_fiscal: boolean
  numero_nf: string | null
  categoria: string | null
  observacao: string | null
  pacientes: { nome: string } | null
  data_efetiva: string | null
  // Vêm do select('*'); usados pra achar as parcelas-irmãs ao editar o valor.
  dentista_id?: string | null
  paciente_id?: string | null
  destinatario_id?: string | null
  dentista_responsavel_id?: string | null
}

// Repasse saindo deste dentista (origem)
type Repasse = {
  id: string
  lancamento_id: string
  dentista_destino_id: string
  percentual: number
  valor: number
}

// Repasse chegando para este dentista (destino)
type RepasseRecebido = {
  id: string
  lancamento_id: string
  dentista_origem_id: string
  percentual: number
  valor: number
  lancamento: { data: string; descricao: string; forma: string } | null
  origem: { nome: string } | null
}

type DespesaResponsavel = {
  id: string
  data: string
  descricao: string
  valor: number
  forma: string
  data_efetiva: string | null
}

function fmt(v: number) {
  return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function toISO(ano: number, mes: number, dia: number) {
  return `${ano}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`
}

function addDias(dataISO: string, dias: number): string {
  const [ano, mes, dia] = dataISO.split('-').map(Number)
  const d = new Date(ano, mes - 1, dia + dias)
  return toISO(d.getFullYear(), d.getMonth(), d.getDate())
}

function diaSemana(dataISO: string): number {
  const [ano, mes, dia] = dataISO.split('-').map(Number)
  return new Date(ano, mes - 1, dia).getDay()
}

function proximoDiaUtil(dataISO: string): string {
  let d = addDias(dataISO, 1)
  while (diaSemana(d) === 0 || diaSemana(d) === 6) d = addDias(d, 1)
  return d
}

// Data em que o valor efetivamente cai na conta do dentista: no cartão de
// crédito a operadora só repassa 30 dias corridos depois, no débito cai no
// próximo dia útil (pula fim de semana, e vira mês se o dia útil seguinte
// cair no mês seguinte). As demais formas caem no mesmo dia do lançamento.
// Admin/gestor pode sobrescrever manualmente (l.data_efetiva) pra dentistas
// cujo pagamento não segue essa regra padrão.
// Usado só nesta página — Movimento Diário e as abas de Nota Fiscal em
// /financeiro continuam mostrando a data e o valor originais do lançamento.
function dataEfetiva(l: { data: string; forma: string; data_efetiva?: string | null }): string {
  if (l.data_efetiva) return l.data_efetiva
  if (l.forma === 'Cartão Crédito') return addDias(l.data, 30)
  if (l.forma === 'Cartão Débito') return proximoDiaUtil(l.data)
  return l.data
}

const AVATARES = [
  'bg-cyan-950/60 text-cyan-400',
  'bg-violet-950/60 text-violet-400',
  'bg-teal-950/60 text-teal-400',
  'bg-indigo-950/60 text-indigo-400',
  'bg-sky-950/60 text-sky-400',
]
function corAvatar(nome: string) { return AVATARES[nome.charCodeAt(0) % AVATARES.length] }
function iniciais(nome: string) {
  const p = nome.trim().split(' ')
  return p.length === 1 ? p[0][0].toUpperCase() : (p[0][0] + p[p.length - 1][0]).toUpperCase()
}

export default function DentistaFinanceiroPage() {
  const params = useParams<{ dentistaId: string }>()
  const dentistaId = params.dentistaId

  const hoje = new Date()
  const [dentistaNome, setDentistaNome] = useState<string | null>(null)
  const [periodo, setPeriodo]   = useState<Periodo>('mes')
  const [mes, setMes]           = useState(hoje.getMonth())
  const [ano, setAno]           = useState(hoje.getFullYear())
  const [lancamentos, setLancamentos] = useState<Lancamento[]>([])
  const [loading, setLoading]   = useState(true)
  const [confirmandoId, setConfirmandoId] = useState<string | null>(null)
  const [confirmarLimparData, setConfirmarLimparData] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  // Filtros da lista "Lançamentos do Período": forma (clicando em Receitas
  // por Forma) e busca livre por valor/descrição/paciente.
  const [filtroForma, setFiltroForma] = useState<string | null>(null)
  const [busca, setBusca]             = useState('')

  const session    = useSession()
  const soLeitura  = session?.role === 'dentista'
  const podeEditar = session?.role === 'admin' || session?.role === 'gestor'
  // Editar o valor de um lançamento já feito: só o admin.
  const podeEditarValor = session?.role === 'admin'
  const [editValor, setEditValor]         = useState<{ id: string; valor: string } | null>(null)
  const [salvandoValor, setSalvandoValor] = useState(false)
  const [erroValor, setErroValor]         = useState<string | null>(null)

  const [pagamentos, setPagamentos]   = useState<Pagamento[]>([])
  const [modalPagamento, setModalPagamento] = useState(false)
  const [formPag, setFormPag]         = useState({ valor: '', forma: 'Pix', descricao: '', data: '' })
  const [salvandoPag, setSalvandoPag] = useState(false)
  const [confirmandoPagId, setConfirmandoPagId] = useState<string | null>(null)

  // Repasses saindo (origem = este dentista)
  const [repasses, setRepasses]           = useState<Record<string, Repasse[]>>({})
  const [expandidoLancId, setExpandidoLancId] = useState<string | null>(null)
  const [listaDentistas, setListaDentistas]   = useState<{ id: string; nome: string }[]>([])
  const [formRepasse, setFormRepasse]     = useState<{ lancId: string; percentual: string; destinoId: string } | null>(null)
  const [salvandoRepasse, setSalvandoRepasse] = useState(false)

  // Repasses chegando (destino = este dentista)
  const [repassesRecebidos, setRepassesRecebidos] = useState<RepasseRecebido[]>([])

  // Despesas do movimento diário atribuídas a este dentista
  const [despesasResponsavel, setDespesasResponsavel] = useState<DespesaResponsavel[]>([])
  const [editDespesa, setEditDespesa]         = useState<{ id: string; descricao: string; valor: string; data: string } | null>(null)
  const [salvandoDespesa, setSalvandoDespesa] = useState(false)
  const [confirmandoDespId, setConfirmandoDespId] = useState<string | null>(null)
  const [erroDespesa, setErroDespesa]         = useState<string | null>(null)

  // Fechamento do mês (aviso pro dentista quando o admin/gestor já fechou)
  const [fechamento, setFechamento] = useState<FechamentoRegistro | null>(null)
  const [verFechamento, setVerFechamento] = useState(false)

  useEffect(() => {
    if (periodo !== 'mes') { setFechamento(null); return }
    setVerFechamento(false)
    buscarFechamento(dentistaId, mes, ano).then(setFechamento).catch(() => setFechamento(null))
  }, [dentistaId, mes, ano, periodo])

  // Valor a pagar/receber do mês, calculado ao vivo (não depende do mês
  // estar oficialmente fechado — atualiza sozinho a cada lançamento novo).
  const [fechamentoVivo, setFechamentoVivo] = useState<FechamentoMensalResultado | null>(null)
  const [carregandoFechVivo, setCarregandoFechVivo] = useState(false)

  useEffect(() => {
    if (periodo !== 'mes') { setFechamentoVivo(null); return }
    setCarregandoFechVivo(true)
    calcularFechamentoMensal(dentistaId, mes, ano)
      .then(setFechamentoVivo)
      .catch(() => setFechamentoVivo(null))
      .finally(() => setCarregandoFechVivo(false))
  }, [dentistaId, mes, ano, periodo, lancamentos, repasses])

  useEffect(() => {
    supabase.from('dentistas').select('nome').eq('id', dentistaId).single()
      .then(({ data }) => { if (data) setDentistaNome(data.nome) })
    supabase.from('pagamentos_dentistas').select('*').eq('dentista_id', dentistaId)
      .order('data', { ascending: false })
      .then(({ data }) => { if (data) setPagamentos(data as Pagamento[]) })
  }, [dentistaId])

  useEffect(() => {
    supabase.from('dentistas').select('id, nome').eq('ativo', true).order('nome')
      .then(({ data }) => { if (data) setListaDentistas(data) })
  }, [])

  useEffect(() => {
    setLoading(true)
    const inicio = periodo === 'mes' ? toISO(ano, mes, 1) : `${ano}-01-01`
    const fim    = periodo === 'mes' ? toISO(ano, mes, new Date(ano, mes + 1, 0).getDate()) : `${ano}-12-31`
    // Busca com folga antes do início: um lançamento em cartão de crédito
    // feito perto do fim do mês anterior (ou com data_efetiva sobrescrita
    // manualmente) só cai (dataEfetiva) dentro deste período, então precisa
    // ser buscado mesmo com data fora do range.
    const inicioBusca = addDias(inicio, -62)
    supabase.from('lancamentos')
      .select('*, pacientes(nome)')
      .eq('dentista_id', dentistaId)
      .gte('data', inicioBusca).lte('data', fim)
      .order('data', { ascending: false })
      .order('created_at', { ascending: false })
      .then(({ data }) => {
        if (data) {
          const doPeriodo = (data as Lancamento[]).filter(l => {
            const ef = dataEfetiva(l)
            return ef >= inicio && ef <= fim
          })
          setLancamentos(doPeriodo)
        }
        setLoading(false)
      })
  }, [dentistaId, mes, ano, periodo, refreshKey])

  // Repasses saindo: carrega para os lançamentos do período
  useEffect(() => {
    if (lancamentos.length === 0) { setRepasses({}); return }
    const ids = lancamentos.map(l => l.id)
    supabase.from('repasses').select('*').in('lancamento_id', ids)
      .then(({ data }) => {
        if (!data) return
        const grouped: Record<string, Repasse[]> = {}
        data.forEach(r => {
          if (!grouped[r.lancamento_id]) grouped[r.lancamento_id] = []
          grouped[r.lancamento_id].push(r as Repasse)
        })
        setRepasses(grouped)
      })
  }, [lancamentos])

  // Repasses chegando: todos onde este dentista é destino, filtrados pelo período
  useEffect(() => {
    const inicio = periodo === 'mes' ? toISO(ano, mes, 1) : `${ano}-01-01`
    const fim    = periodo === 'mes' ? toISO(ano, mes, new Date(ano, mes + 1, 0).getDate()) : `${ano}-12-31`
    supabase
      .from('repasses')
      .select('*, lancamento:lancamentos!lancamento_id(data, descricao, forma), origem:dentistas!dentista_origem_id(nome)')
      .eq('dentista_destino_id', dentistaId)
      .then(({ data }) => {
        if (!data) return
        const filtrado = (data as RepasseRecebido[]).filter(r => {
          if (!r.lancamento?.data || !r.lancamento?.forma) return false
          const ef = dataEfetiva(r.lancamento)
          return ef >= inicio && ef <= fim
        })
        setRepassesRecebidos(filtrado)
      })
  }, [dentistaId, mes, ano, periodo, refreshKey])

  // Despesas do movimento diário onde este dentista é o responsável
  useEffect(() => {
    const inicio = periodo === 'mes' ? toISO(ano, mes, 1) : `${ano}-01-01`
    const fim    = periodo === 'mes' ? toISO(ano, mes, new Date(ano, mes + 1, 0).getDate()) : `${ano}-12-31`
    // Mesmo critério do fechamento (lib/fechamentoMensal): conta pela data
    // efetiva, então busca com folga antes do início e filtra em memória.
    supabase.from('lancamentos')
      .select('id, data, descricao, valor, forma, data_efetiva')
      .eq('dentista_responsavel_id', dentistaId)
      .eq('tipo', 'despesa')
      .gte('data', addDias(inicio, -62)).lte('data', fim)
      .order('data', { ascending: false })
      .then(({ data }) => {
        if (data) setDespesasResponsavel((data as DespesaResponsavel[]).filter(d => {
          const ef = dataEfetiva(d)
          return ef >= inicio && ef <= fim
        }))
      })
  }, [dentistaId, mes, ano, periodo, refreshKey])

  function mesAnterior() { if (mes === 0) { setMes(11); setAno(a => a - 1) } else setMes(m => m - 1) }
  function proximoMes()  { if (mes === 11) { setMes(0); setAno(a => a + 1) } else setMes(m => m + 1) }

  // Despesas atribuídas: editar/excluir. Recarrega tudo (refreshKey) porque
  // a despesa entra no saldo e no fechamento do mês calculado ao vivo.
  async function salvarDespesa() {
    if (!editDespesa) return
    const valor = parseFloat(editDespesa.valor.replace(',', '.'))
    if (!editDespesa.descricao.trim() || !Number.isFinite(valor) || valor <= 0 || !editDespesa.data) return
    setSalvandoDespesa(true)
    setErroDespesa(null)
    const { error } = await supabase.from('lancamentos')
      .update({ descricao: editDespesa.descricao.trim(), valor, data: editDespesa.data })
      .eq('id', editDespesa.id)
    setSalvandoDespesa(false)
    if (error) { setErroDespesa('Não foi possível salvar a despesa. Tente novamente.'); return }
    setEditDespesa(null)
    setRefreshKey(k => k + 1)
  }

  async function excluirDespesa(id: string) {
    setErroDespesa(null)
    const { error } = await supabase.from('lancamentos').delete().eq('id', id)
    setConfirmandoDespId(null)
    if (error) { setErroDespesa('Não foi possível excluir a despesa. Tente novamente.'); return }
    setDespesasResponsavel(prev => prev.filter(d => d.id !== id))
    setRefreshKey(k => k + 1)
  }

  // Valor de lançamento (admin): atualiza o lançamento — o mesmo do
  // Movimento Diário —, as parcelas-irmãs e os repasses; o refreshKey
  // recarrega a lista, os repasses e o fechamento calculado ao vivo.
  async function salvarValor(l: Lancamento) {
    if (!editValor) return
    const valor = Math.round(parseFloat(editValor.valor.replace(',', '.')) * 100) / 100
    if (!Number.isFinite(valor) || valor <= 0) { setErroValor('Informe um valor maior que zero.'); return }
    setSalvandoValor(true)
    setErroValor(null)
    try {
      await atualizarValorLancamento(l, valor)
      setEditValor(null)
    } catch (e) {
      setErroValor(e instanceof Error ? `Não foi possível salvar: ${e.message}` : 'Não foi possível salvar.')
    }
    setSalvandoValor(false)
    setRefreshKey(k => k + 1)
  }

  async function salvarPagamento() {
    if (!formPag.valor || !formPag.data) return
    setSalvandoPag(true)
    const { data, error } = await supabase.from('pagamentos_dentistas').insert({
      dentista_id: dentistaId,
      valor: parseFloat(formPag.valor),
      forma: formPag.forma,
      descricao: formPag.descricao.trim() || null,
      data: formPag.data,
    }).select('*').single()
    if (!error && data) setPagamentos(prev => [data as Pagamento, ...prev])
    setFormPag({ valor: '', forma: 'Pix', descricao: '', data: '' })
    setModalPagamento(false)
    setSalvandoPag(false)
  }

  async function excluirPagamento(id: string) {
    await supabase.from('pagamentos_dentistas').delete().eq('id', id)
    setPagamentos(prev => prev.filter(p => p.id !== id))
    setConfirmandoPagId(null)
  }

  // Lançamento "Elo Saúde": a clínica recebe o valor bruto do procedimento,
  // mas o repasse pro dentista de destino sai já com o imposto de NF (11,33%)
  // descontado — o restante do valor líquido fica com quem lançou (Marco
  // Bianchini), que é a comissão da clínica.
  function baseRepasse(lanc: Pick<Lancamento, 'valor' | 'forma'>) {
    return lanc.forma === 'Elo Saúde' ? lanc.valor * (1 - IMPOSTO_NF_PCT / 100) : lanc.valor
  }

  async function adicionarRepasse(lancId: string) {
    if (!formRepasse?.percentual || !formRepasse?.destinoId) return
    const lanc = lancamentos.find(l => l.id === lancId)
    if (!lanc) return
    const pct = parseFloat(formRepasse.percentual)
    if (isNaN(pct) || pct <= 0 || pct > 100) return
    const valor = Math.round((baseRepasse(lanc) * pct / 100) * 100) / 100
    setSalvandoRepasse(true)
    const { data, error } = await supabase.from('repasses').insert({
      lancamento_id: lancId,
      dentista_origem_id: dentistaId,
      dentista_destino_id: formRepasse.destinoId,
      percentual: pct,
      valor,
    }).select('*').single()
    if (!error && data) {
      setRepasses(prev => ({ ...prev, [lancId]: [...(prev[lancId] ?? []), data as Repasse] }))
    }
    setFormRepasse(null)
    setSalvandoRepasse(false)
  }

  async function removerRepasse(lancId: string, repasseId: string) {
    await supabase.from('repasses').delete().eq('id', repasseId)
    setRepasses(prev => ({ ...prev, [lancId]: (prev[lancId] ?? []).filter(r => r.id !== repasseId) }))
  }

  const totalPago       = pagamentos.reduce((s, p) => s + p.valor, 0)
  const receitas        = lancamentos.filter(l => l.tipo === 'receita')
  const despesas        = lancamentos.filter(l => l.tipo === 'despesa')
  const totalRec        = receitas.reduce((s, l) => s + l.valor, 0)
  const totalDesp       = despesas.reduce((s, l) => s + l.valor, 0)
  const totalRepasses   = Object.values(repasses).flat().reduce((s, r) => s + r.valor, 0)
  const totalRecebidos  = repassesRecebidos.reduce((s, r) => s + r.valor, 0)
  const totalDespResp   = despesasResponsavel.reduce((s, l) => s + l.valor, 0)
  const saldoLiquido    = totalRec + totalRecebidos - totalDesp - totalRepasses - totalDespResp

  const porForma = FORMAS.map(forma => {
    const movs = receitas.filter(l => l.forma === forma)
    return { forma, total: movs.reduce((s, l) => s + l.valor, 0), count: movs.length }
  }).filter(f => f.count > 0)

  // Busca por valor aceita "150", "150,5" ou "1.500,00"; texto casa com
  // descrição, paciente ou observação (sem acento/caixa).
  const normalizar = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const termo = busca.trim()
  const termoNum = parseFloat(termo.replace(/\./g, '').replace(',', '.'))
  const filtrando = !!filtroForma || !!termo
  const lancamentosFiltrados = lancamentos.filter(l => {
    if (filtroForma && (l.tipo !== 'receita' || l.forma !== filtroForma)) return false
    if (!termo) return true
    if (/^[\d.,]+$/.test(termo) && Number.isFinite(termoNum)) {
      return fmt(l.valor).replace(/\./g, '').startsWith(termo.replace(/\./g, '')) || l.valor === termoNum
    }
    const t = normalizar(termo)
    return [l.descricao, l.pacientes?.nome, l.observacao].some(c => c && normalizar(c).includes(t))
  })

  const porData = lancamentosFiltrados.reduce<Record<string, Lancamento[]>>((acc, l) => {
    const ef = dataEfetiva(l)
    acc[ef] = acc[ef] ? [...acc[ef], l] : [l]; return acc
  }, {})
  const datas = Object.keys(porData).sort((a, b) => b.localeCompare(a))

  const porMes = Array.from({ length: 12 }, (_, i) => {
    const mesStr = String(i + 1).padStart(2, '0')
    const movs   = lancamentos.filter(l => dataEfetiva(l).startsWith(`${ano}-${mesStr}`))
    const rec    = movs.filter(l => l.tipo === 'receita').reduce((s, l) => s + l.valor, 0)
    const desp   = movs.filter(l => l.tipo === 'despesa').reduce((s, l) => s + l.valor, 0)
    const rep    = movs.flatMap(l => repasses[l.id] ?? []).reduce((s, r) => s + r.valor, 0)
    const receb  = repassesRecebidos
      .filter(r => r.lancamento?.data && r.lancamento?.forma && dataEfetiva(r.lancamento).startsWith(`${ano}-${mesStr}`))
      .reduce((s, r) => s + r.valor, 0)
    return { mes: i, rec, desp, rep, receb, saldo: rec + receb - desp - rep }
  })

  const titulo = periodo === 'mes' ? `${MESES[mes]} ${ano}` : String(ano)

  return (
    <div>
      {/* ── Header ── */}
      <div className="mb-6">
        <Link href="/dashboard/financeiro?aba=dentistas" className="text-xs nav-icon hover:text-[var(--text-2)] transition-colors inline-flex items-center gap-1 mb-3">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6"/></svg>
          Financeiro
        </Link>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            {dentistaNome && (
              <div className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-semibold flex-shrink-0 ${corAvatar(dentistaNome)}`}>
                {iniciais(dentistaNome)}
              </div>
            )}
            <div>
              <h1 className="page-title">{dentistaNome ?? '...'}</h1>
              <p className="page-subtitle">Movimento financeiro</p>
            </div>
          </div>
          {podeEditar && (
            <Link href={`/dashboard/financeiro/${dentistaId}/fechamento`} className="btn-secondary px-3 py-1.5 text-sm">
              Fechamento de Mês
            </Link>
          )}
        </div>
      </div>

      {/* ── Aviso de mês fechado ── */}
      {fechamento?.status === 'fechado' && (
        <div className="card-p5 mb-6" style={{ borderColor: 'rgb(234 179 8 / 0.4)', backgroundColor: 'rgb(234 179 8 / 0.08)' }}>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <p className="text-sm font-semibold" style={{ color: 'rgb(250 204 21)' }}>Mês Fechado — valores a acertar</p>
              <p className="text-xs mt-1" style={{ color: 'var(--text-3)' }}>
                {MESES[fechamento.mes]} {fechamento.ano} já foi fechado{fechamento.fechadoPor ? ` por ${fechamento.fechadoPor}` : ''}.
                Os valores abaixo são o que entrou e o que falta acertar nesse mês.
              </p>
            </div>
            <button onClick={() => setVerFechamento(v => !v)} className="btn-secondary px-3 py-1.5 text-xs flex-shrink-0">
              {verFechamento ? 'Ocultar' : 'Ver detalhes'}
            </button>
          </div>
          {verFechamento && (
            <div className="mt-5">
              <FechamentoBreakdown resultado={fechamento.resultado} />
            </div>
          )}
        </div>
      )}

      {/* ── Controles de período ── */}
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <button onClick={periodo === 'mes' ? mesAnterior : () => setAno(a => a - 1)} className="btn-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6"/></svg>
          </button>
          <span className="page-title text-sm">{titulo}</span>
          <button onClick={periodo === 'mes' ? proximoMes : () => setAno(a => a + 1)} className="btn-icon">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18l6-6-6-6"/></svg>
          </button>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex gap-1 rounded-lg p-1 border border-[var(--border)]" style={{ backgroundColor: 'var(--surface-muted)' }}>
            {(['mes', 'ano'] as Periodo[]).map(p => (
              <button key={p} onClick={() => setPeriodo(p)}
                className={`px-3 py-1 text-xs rounded-md transition-colors ${periodo === p ? 'bg-[var(--surface)] text-[var(--text-1)] font-medium' : 'text-[var(--text-2)] hover:text-[var(--text-1)]'}`}>
                {p === 'mes' ? 'Mensal' : 'Anual'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? <p className="page-subtitle">Carregando...</p> : (
        <>
          {/* ── Cards resumo ── */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <div className="card-p5">
              <p className="card-label">Receitas</p>
              <p className="card-value text-receita">R$ {fmt(totalRec)}</p>
              <p className="card-sub">{receitas.length} lançamento(s)</p>
            </div>
            <div className="card-p5">
              <p className="card-label">Repasses recebidos</p>
              <p className="card-value text-receita">R$ {fmt(totalRecebidos)}</p>
              <p className="card-sub">{repassesRecebidos.length} repasse(s)</p>
            </div>
            <div className="card-p5">
              <p className="card-label">Saídas</p>
              <p className="card-value text-despesa">R$ {fmt(totalDesp + totalRepasses + totalDespResp)}</p>
              <p className="card-sub">
                {totalDespResp > 0 ? `R$ ${fmt(totalDespResp)} atribuídas` : totalRepasses > 0 ? `R$ ${fmt(totalRepasses)} em repasses` : `${despesas.length} despesa(s)`}
              </p>
            </div>
            <div className="card-p5">
              <p className="card-label">Saldo líquido</p>
              <p className={`card-value ${saldoLiquido >= 0 ? 'text-receita' : 'text-despesa'}`}>
                R$ {fmt(saldoLiquido)}
              </p>
              <p className="card-sub">{lancamentos.length} lançamento(s)</p>
            </div>
          </div>

          {/* ── Fechamento do mês, calculado ao vivo (rateio/comissão/despesas comuns) ── */}
          {periodo === 'mes' && (carregandoFechVivo || fechamentoVivo) && (
            <div className="card-p5 mb-8">
              {carregandoFechVivo && !fechamentoVivo ? (
                <p className="page-subtitle text-sm">Calculando fechamento do mês...</p>
              ) : fechamentoVivo && (
                (() => {
                  const valor = valorFinalFechamento(fechamentoVivo)
                  const dentistaDeve = valor < 0
                  return (
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div>
                        <p className="card-label">{dentistaDeve ? 'Você deve à clínica este mês' : 'A clínica te deve este mês'}</p>
                        <p className="card-sub mt-0.5">Rateio, comissões e despesas comuns já descontados</p>
                      </div>
                      <p className={`card-value ${dentistaDeve ? 'text-despesa' : 'text-receita'}`}>
                        R$ {fmt(Math.abs(valor))}
                      </p>
                    </div>
                  )
                })()
              )}
            </div>
          )}

          {/* ── Visão anual: cards por mês ── */}
          {periodo === 'ano' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {porMes.map(({ mes: m, rec, desp, rep, receb, saldo }) => (
                <div key={m} className="card-p5">
                  <p className="text-sm font-medium mb-3" style={{ color: 'var(--text-1)' }}>{MESES[m]}</p>
                  <div className="flex flex-col gap-2">
                    <div className="flex justify-between items-center">
                      <span className="text-xs" style={{ color: 'var(--text-3)' }}>Entrada</span>
                      <span className="text-sm font-medium text-receita">R$ {fmt(rec)}</span>
                    </div>
                    {receb > 0 && (
                      <div className="flex justify-between items-center">
                        <span className="text-xs" style={{ color: 'var(--text-3)' }}>Rep. recebido</span>
                        <span className="text-sm font-medium text-receita">+R$ {fmt(receb)}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center">
                      <span className="text-xs" style={{ color: 'var(--text-3)' }}>Saída</span>
                      <span className="text-sm font-medium text-despesa">R$ {fmt(desp)}</span>
                    </div>
                    {rep > 0 && (
                      <div className="flex justify-between items-center">
                        <span className="text-xs" style={{ color: 'var(--text-3)' }}>Rep. pago</span>
                        <span className="text-sm font-medium text-despesa">-R$ {fmt(rep)}</span>
                      </div>
                    )}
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

          /* ── Visão mensal ── */
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Receitas por forma */}
            <div className="card-p5 flex flex-col" style={{ maxHeight: '32rem' }}>
              <h2 className="widget-title flex-shrink-0">Receitas por Forma</h2>
              <div className="overflow-y-auto flex-1" style={{ scrollbarWidth: 'thin' }}>
                {porForma.length === 0 ? (
                  <p className="empty-text">Sem receitas no período</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {porForma.sort((a, b) => b.total - a.total).map(f => (
                      <div key={f.forma} className="movimento-item cursor-pointer select-none"
                        title={filtroForma === f.forma ? 'Mostrar todos os lançamentos' : `Mostrar só lançamentos em ${f.forma}`}
                        onClick={() => setFiltroForma(atual => atual === f.forma ? null : f.forma)}
                        style={filtroForma === f.forma ? { outline: '1px solid var(--accent)', borderRadius: '0.5rem', backgroundColor: 'var(--accent-soft)' } : undefined}>
                        <div className="dot-receita" />
                        <div className="flex-1 min-w-0">
                          <p className="mov-desc">{f.forma}</p>
                          <p className="mov-meta">{f.count} lançamento(s)</p>
                        </div>
                        <div className="w-10 flex-shrink-0">
                          <div className="w-full h-1 rounded-full" style={{ backgroundColor: 'var(--surface-muted)' }}>
                            <div className="h-1 rounded-full bg-emerald-400"
                              style={{ width: `${totalRec > 0 ? (f.total / totalRec) * 100 : 0}%` }} />
                          </div>
                        </div>
                        <span className="text-sm font-medium text-receita flex-shrink-0">R$ {fmt(f.total)}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Repasses recebidos no período */}
                {repassesRecebidos.length > 0 && (
                  <div className="mt-5">
                    <h3 className="widget-title">Repasses Recebidos</h3>
                    <div className="flex flex-col gap-2">
                      {repassesRecebidos.map(r => (
                        <div key={r.id} className="flex items-center justify-between py-1.5 px-2 rounded"
                          style={{ backgroundColor: 'var(--surface-muted)' }}>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium truncate" style={{ color: 'var(--text-1)' }}>
                              {r.lancamento?.descricao ?? '—'}
                            </p>
                            <p className="text-xs" style={{ color: 'var(--text-3)' }}>
                              {r.percentual}% de {r.origem?.nome ?? '?'} · {r.lancamento ? dataEfetiva(r.lancamento).split('-').reverse().join('/') : ''}
                            </p>
                          </div>
                          <span className="text-sm font-medium text-receita ml-3 flex-shrink-0">+R$ {fmt(r.valor)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Despesas atribuídas (movimento diário) */}
                {despesasResponsavel.length > 0 && (
                  <div className="mt-5">
                    <h3 className="widget-title">Despesas Atribuídas</h3>
                    {erroDespesa && (
                      <p className="text-xs mb-2" style={{ color: 'rgb(248 113 113)' }}>{erroDespesa}</p>
                    )}
                    <div className="flex flex-col gap-2">
                      {despesasResponsavel.map(d => {
                        const [a, m, dia] = d.data.split('-')
                        if (editDespesa?.id === d.id) {
                          return (
                            <div key={d.id} className="flex flex-col gap-2 p-2 rounded"
                              style={{ backgroundColor: 'var(--surface-muted)', border: '1px solid var(--border-hover)' }}>
                              <input type="text" value={editDespesa.descricao} placeholder="Descrição"
                                onChange={e => setEditDespesa({ ...editDespesa, descricao: e.target.value })}
                                className="form-input text-xs" />
                              <div className="flex gap-2">
                                <input type="number" min="0" step="0.01" value={editDespesa.valor} placeholder="Valor"
                                  onChange={e => setEditDespesa({ ...editDespesa, valor: e.target.value })}
                                  className="form-input text-xs flex-1 min-w-0" />
                                <input type="date" value={editDespesa.data}
                                  onChange={e => setEditDespesa({ ...editDespesa, data: e.target.value })}
                                  className="form-input text-xs flex-1 min-w-0" />
                              </div>
                              <div className="flex gap-2">
                                <button onClick={salvarDespesa} disabled={salvandoDespesa} className="btn-primary flex-1 py-1 text-xs">
                                  {salvandoDespesa ? '...' : 'Salvar'}
                                </button>
                                <button onClick={() => setEditDespesa(null)} className="btn-secondary flex-1 py-1 text-xs">Cancelar</button>
                              </div>
                            </div>
                          )
                        }
                        const confirmandoDesp = confirmandoDespId === d.id
                        return (
                          <div key={d.id} className="flex items-center justify-between gap-2 py-1.5 px-2 rounded"
                            style={{ backgroundColor: 'var(--surface-muted)' }}>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium truncate" style={{ color: 'var(--text-1)' }}>{d.descricao}</p>
                              <p className="text-xs" style={{ color: 'var(--text-3)' }}>{dia}/{m}/{a}</p>
                            </div>
                            <span className="text-sm font-medium text-despesa ml-1 flex-shrink-0">-R$ {fmt(d.valor)}</span>
                            {!soLeitura && !confirmandoDesp && (
                              <>
                                <button title="Editar"
                                  onClick={() => { setEditDespesa({ id: d.id, descricao: d.descricao, valor: String(d.valor), data: d.data }); setConfirmandoDespId(null) }}
                                  className="nav-icon hover:text-[var(--text-1)] transition-colors flex-shrink-0">
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                                  </svg>
                                </button>
                                <button title="Excluir"
                                  onClick={() => { setConfirmandoDespId(d.id); setEditDespesa(null) }}
                                  className="nav-icon hover:text-red-400 transition-colors flex-shrink-0">
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <polyline points="3 6 5 6 21 6"/>
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                                  </svg>
                                </button>
                              </>
                            )}
                            {confirmandoDesp && (
                              <div className="flex items-center gap-1 flex-shrink-0">
                                <button onClick={() => excluirDespesa(d.id)}
                                  className="text-xs px-2 py-0.5 rounded font-medium"
                                  style={{ backgroundColor: 'rgb(239 68 68 / 0.15)', color: 'rgb(248 113 113)', border: '1px solid rgb(239 68 68 / 0.3)' }}>
                                  Excluir
                                </button>
                                <button onClick={() => setConfirmandoDespId(null)} className="nav-icon hover:text-[var(--text-1)] transition-colors">
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })}
                      <div className="flex justify-between items-center pt-1 mt-1" style={{ borderTop: '1px solid var(--border)' }}>
                        <span className="text-xs" style={{ color: 'var(--text-3)' }}>Total atribuído</span>
                        <span className="text-xs font-semibold text-despesa">-R$ {fmt(totalDespResp)}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Lançamentos data */}
            <div className="lg:col-span-2 card-p5 flex flex-col" style={{ maxHeight: '32rem' }}>
              <div className="flex items-center justify-between gap-3 flex-wrap mb-3 flex-shrink-0">
                <h2 className="widget-title mb-0">Lançamentos do Período</h2>
                <div className="flex items-center gap-2 flex-wrap">
                  {filtroForma && (
                    <button onClick={() => setFiltroForma(null)}
                      className="text-xs px-2 py-0.5 rounded-full inline-flex items-center gap-1"
                      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                      title="Remover filtro">
                      {filtroForma}
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg>
                    </button>
                  )}
                  <div className="search-bar mb-0 py-1.5" style={{ width: '13rem' }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="nav-icon flex-shrink-0">
                      <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
                    </svg>
                    <input type="text" value={busca} onChange={e => setBusca(e.target.value)}
                      placeholder="Buscar valor, paciente..." className="search-input text-xs" />
                  </div>
                </div>
              </div>
              {filtrando && lancamentosFiltrados.length > 0 && (
                <p className="text-xs mb-3 flex-shrink-0" style={{ color: 'var(--text-3)' }}>
                  {lancamentosFiltrados.length} lançamento(s) · total R$ {fmt(lancamentosFiltrados.reduce((s, l) => s + (l.tipo === 'receita' ? l.valor : -l.valor), 0))}
                  {' · '}
                  <button onClick={() => { setFiltroForma(null); setBusca('') }} className="underline">limpar filtros</button>
                </p>
              )}
              {lancamentos.length === 0 ? (
                <p className="empty-text">Nenhum lançamento em {titulo}</p>
              ) : lancamentosFiltrados.length === 0 ? (
                <p className="empty-text">Nenhum lançamento com esse filtro</p>
              ) : (
                <div className="flex flex-col gap-5 overflow-y-auto pr-1" style={{ scrollbarWidth: 'thin' }}>
                  {datas.map(data => {
                    const movs = porData[data]
                    const [a, m, d] = data.split('-')
                    const r  = movs.filter(l => l.tipo === 'receita').reduce((s, l) => s + l.valor, 0)
                    const dp = movs.filter(l => l.tipo === 'despesa').reduce((s, l) => s + l.valor, 0)
                    return (
                      <div key={data}>
                        <div className="flex items-center justify-between mb-2">
                          <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: 'var(--text-1)' }}>{d}/{m}/{a}</p>
                          <div className="flex items-center gap-3">
                            {r  > 0 && <span className="text-xs text-receita">+R$ {fmt(r)}</span>}
                            {dp > 0 && <span className="text-xs text-despesa">-R$ {fmt(dp)}</span>}
                            {!soLeitura && !filtrando && (confirmarLimparData !== data ? (
                              <button
                                onClick={() => { setConfirmarLimparData(data); setConfirmandoId(null) }}
                                className="nav-icon hover:text-red-400 transition-colors"
                              >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <polyline points="3 6 5 6 21 6"/>
                                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                                </svg>
                              </button>
                            ) : (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={async () => {
                                    const ids = movs.map(l => l.id)
                                    await supabase.from('lancamentos').delete().in('id', ids)
                                    setLancamentos(prev => prev.filter(l => !ids.includes(l.id)))
                                    setConfirmarLimparData(null)
                                  }}
                                  className="text-xs px-2 py-0.5 rounded font-medium"
                                  style={{ backgroundColor: 'rgb(239 68 68 / 0.15)', color: 'rgb(248 113 113)', border: '1px solid rgb(239 68 68 / 0.3)' }}
                                >
                                  Excluir tudo
                                </button>
                                <button onClick={() => setConfirmarLimparData(null)} className="nav-icon hover:text-[var(--text-1)] transition-colors">
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex flex-col gap-2">
                          {movs.map(l => {
                            const catLabel     = l.categoria === 'venda' ? 'Venda' : l.categoria === 'procedimento' ? 'Procedimento' : null
                            const confirmando  = confirmandoId === l.id
                            const expandido    = expandidoLancId === l.id
                            const repassesLanc = repasses[l.id] ?? []
                            return (
                              <div key={l.id} className="rounded-lg border transition-colors"
                                style={{ borderColor: expandido ? 'var(--border-hover)' : 'var(--border)', backgroundColor: 'var(--surface)' }}>

                                {/* Cabeçalho clicável */}
                                <div
                                  className="flex items-center gap-3 p-3 cursor-pointer select-none"
                                  onClick={() => { setExpandidoLancId(expandido ? null : l.id); setFormRepasse(null) }}
                                >
                                  <div className={l.tipo === 'receita' ? 'dot-receita' : 'dot-despesa'} />
                                  <div className="flex-1 min-w-0">
                                    <p className="mov-desc">{l.descricao}</p>
                                    <p className="mov-meta">
                                      {l.forma}
                                      {catLabel ? ` · ${catLabel}` : ''}
                                      {l.pacientes ? ` · ${l.pacientes.nome}` : ''}
                                      {l.observacao ? ` · ${l.observacao}` : ''}
                                      {l.nota_fiscal ? ` · NF${l.numero_nf ? ` ${l.numero_nf}` : ' a emitir'}` : ''}
                                      {dataEfetiva(l) !== l.data ? ` · lançado em ${l.data.split('-').reverse().join('/')}` : ''}
                                    </p>
                                  </div>
                                  {editValor?.id === l.id ? (
                                    <div className="flex items-center gap-1 flex-shrink-0" onClick={e => e.stopPropagation()}>
                                      <input type="number" min="0" step="0.01" value={editValor.valor} autoFocus
                                        onChange={e => setEditValor({ id: l.id, valor: e.target.value })}
                                        onKeyDown={e => { if (e.key === 'Enter') salvarValor(l); if (e.key === 'Escape') setEditValor(null) }}
                                        className="form-input text-xs py-1" style={{ width: 110 }} />
                                      <button onClick={() => salvarValor(l)} disabled={salvandoValor} className="btn-primary px-2 py-1 text-xs">
                                        {salvandoValor ? '...' : 'Salvar'}
                                      </button>
                                      <button onClick={() => { setEditValor(null); setErroValor(null) }} className="nav-icon hover:text-[var(--text-1)] transition-colors">
                                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                                      </button>
                                    </div>
                                  ) : (
                                    <p className={`text-sm font-medium flex-shrink-0 ${l.tipo === 'receita' ? 'text-receita' : 'text-despesa'}`}>
                                      {l.tipo === 'receita' ? '+' : '-'} R$ {fmt(l.valor)}
                                    </p>
                                  )}
                                  {podeEditarValor && !confirmando && editValor?.id !== l.id && (
                                    <button title="Editar valor"
                                      onClick={e => { e.stopPropagation(); setEditValor({ id: l.id, valor: String(l.valor) }); setErroValor(null); setConfirmandoId(null) }}
                                      className="nav-icon hover:text-[var(--text-1)] transition-colors flex-shrink-0">
                                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                                      </svg>
                                    </button>
                                  )}
                                  {!soLeitura && !confirmando && editValor?.id !== l.id && (
                                    <button
                                      onClick={e => { e.stopPropagation(); setConfirmandoId(l.id) }}
                                      className="nav-icon hover:text-red-400 transition-colors flex-shrink-0"
                                    >
                                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <polyline points="3 6 5 6 21 6"/>
                                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                                      </svg>
                                    </button>
                                  )}
                                  {confirmando && (
                                    <div className="flex items-center gap-1 flex-shrink-0" onClick={e => e.stopPropagation()}>
                                      <button
                                        onClick={async e => {
                                          e.stopPropagation()
                                          await supabase.from('lancamentos').delete().eq('id', l.id)
                                          setLancamentos(prev => prev.filter(x => x.id !== l.id))
                                          setConfirmandoId(null)
                                        }}
                                        className="text-xs px-2 py-0.5 rounded font-medium"
                                        style={{ backgroundColor: 'rgb(239 68 68 / 0.15)', color: 'rgb(248 113 113)', border: '1px solid rgb(239 68 68 / 0.3)' }}>
                                        Excluir
                                      </button>
                                      <button onClick={e => { e.stopPropagation(); setConfirmandoId(null) }} className="nav-icon hover:text-[var(--text-1)] transition-colors">
                                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                                      </button>
                                    </div>
                                  )}
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                                    className={`nav-icon flex-shrink-0 transition-transform ${expandido ? 'rotate-180' : ''}`}>
                                    <path d="M6 9l6 6 6-6"/>
                                  </svg>
                                </div>

                                {editValor?.id === l.id && (
                                  <div className="px-3 pb-2 text-xs flex flex-col gap-0.5" style={{ color: 'var(--text-3)' }}>
                                    {erroValor && <span style={{ color: 'rgb(248 113 113)' }}>{erroValor}</span>}
                                    <span>Altera também o Movimento Diário e recalcula os repasses deste lançamento.</span>
                                    {parseParcela(l.descricao) && <span>Venda parcelada: o novo valor vale para todas as parcelas.</span>}
                                    {l.forma === 'Convênio' && <span>Celos: a comissão já enviada ao Marco na importação não é recalculada.</span>}
                                    {fechamento?.status === 'fechado' && <span>O mês já está fechado: reabra e feche de novo para o fechamento usar o novo valor.</span>}
                                  </div>
                                )}

                                {/* Área expandida */}
                                {expandido && (
                                  <div className="px-3 pb-3 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
                                    {repassesLanc.length > 0 && (
                                      <div className="mb-3">
                                        <p className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-3)' }}>Repasses</p>
                                        <div className="flex flex-col gap-1.5">
                                          {repassesLanc.map(rp => (
                                            <div key={rp.id} className="flex items-center justify-between py-1 rounded px-2"
                                              style={{ backgroundColor: 'var(--surface-muted)' }}>
                                              <span className="text-xs" style={{ color: 'var(--text-2)' }}>
                                                {rp.percentual}% →{' '}
                                                <strong>{listaDentistas.find(dd => dd.id === rp.dentista_destino_id)?.nome ?? '...'}</strong>
                                              </span>
                                              <div className="flex items-center gap-2">
                                                <span className="text-xs font-medium text-despesa">-R$ {fmt(rp.valor)}</span>
                                                {podeEditar && (
                                                  <button onClick={() => removerRepasse(l.id, rp.id)}
                                                    className="nav-icon hover:text-red-400 transition-colors">
                                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                                                  </button>
                                                )}
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    )}

                                    {podeEditar && (
                                      formRepasse?.lancId === l.id ? (
                                        <div className="flex flex-col gap-2">
                                          {l.forma === 'Elo Saúde' && (
                                            <p className="text-xs" style={{ color: 'var(--text-3)' }}>
                                              Imposto de NF ({IMPOSTO_NF_PCT.toFixed(2).replace('.', ',')}%) descontado antes do repasse — base: R$ {fmt(baseRepasse(l))} (bruto R$ {fmt(l.valor)})
                                            </p>
                                          )}
                                          <div className="flex flex-wrap gap-2 items-center">
                                            <div className="flex items-center gap-1.5">
                                              <input
                                                type="number" min="0.1" max="100" step="0.1"
                                                placeholder="%"
                                                value={formRepasse.percentual}
                                                onChange={e => setFormRepasse(prev => prev ? { ...prev, percentual: e.target.value } : null)}
                                                className="form-input text-center"
                                                style={{ width: '4.5rem' }}
                                                autoFocus
                                              />
                                              <span className="text-xs" style={{ color: 'var(--text-3)' }}>%</span>
                                            </div>
                                            <select
                                              value={formRepasse.destinoId}
                                              onChange={e => setFormRepasse(prev => prev ? { ...prev, destinoId: e.target.value } : null)}
                                              className="form-select flex-1"
                                              style={{ minWidth: '9rem' }}
                                            >
                                              <option value="">Selecionar dentista...</option>
                                              {listaDentistas.filter(dd => dd.id !== dentistaId).map(dd => (
                                                <option key={dd.id} value={dd.id}>{dd.nome}</option>
                                              ))}
                                            </select>
                                            <div className="flex gap-1.5">
                                              <button
                                                onClick={() => adicionarRepasse(l.id)}
                                                disabled={!formRepasse.percentual || !formRepasse.destinoId || salvandoRepasse}
                                                className="btn-primary px-3 py-1.5 text-xs"
                                              >
                                                {salvandoRepasse ? '...' : 'Salvar'}
                                              </button>
                                              <button onClick={() => setFormRepasse(null)} className="btn-secondary px-2 py-1.5">
                                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                                              </button>
                                            </div>
                                          </div>
                                          {formRepasse.percentual && !isNaN(parseFloat(formRepasse.percentual)) && (
                                            <p className="text-xs" style={{ color: 'var(--text-3)' }}>
                                              Repasse: R$ {fmt(Math.round(baseRepasse(l) * parseFloat(formRepasse.percentual) / 100 * 100) / 100)}
                                              {' '}· fica na clínica: R$ {fmt(Math.round(baseRepasse(l) * (1 - parseFloat(formRepasse.percentual) / 100) * 100) / 100)}
                                            </p>
                                          )}
                                        </div>
                                      ) : (
                                        <button
                                          onClick={() => setFormRepasse({ lancId: l.id, percentual: '', destinoId: '' })}
                                          className="text-xs flex items-center gap-1 transition-colors"
                                          style={{ color: 'var(--text-3)' }}
                                          onMouseEnter={e => (e.currentTarget.style.color = 'var(--text-2)')}
                                          onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-3)')}
                                        >
                                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 5v14M5 12h14"/></svg>
                                          Adicionar repasse
                                        </button>
                                      )
                                    )}
                                  </div>
                                )}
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

      {/* ── Pagamentos ao Dentista ── */}
      <div className="mt-8">
        <div className="card-p5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="widget-title">Pagamentos</h2>
              <p className="card-sub">Acerto de comissões e repasses</p>
            </div>
            {!soLeitura && (
              <button onClick={() => { setFormPag({ valor: '', forma: 'Pix', descricao: '', data: new Date().toISOString().slice(0, 10) }); setModalPagamento(true) }}
                className="btn-primary px-3 py-1.5 text-xs">
                + Novo Pagamento
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
            <div className="card-p5">
              <p className="card-label">Receitas no período</p>
              <p className="card-value text-receita">R$ {fmt(totalRec)}</p>
            </div>
            <div className="card-p5">
              <p className="card-label">Total pago</p>
              <p className="card-value text-despesa">R$ {fmt(totalPago)}</p>
              <p className="card-sub">{pagamentos.length} pagamento(s)</p>
            </div>
            <div className="card-p5">
              <p className="card-label">Saldo a pagar</p>
              <p className={`card-value ${totalRec - totalPago >= 0 ? 'text-receita' : 'text-despesa'}`}>
                R$ {fmt(totalRec - totalPago)}
              </p>
            </div>
          </div>

          {pagamentos.length === 0 ? (
            <p className="empty-text">Nenhum pagamento registrado</p>
          ) : (
            <div className="flex flex-col gap-2">
              {pagamentos.map(p => {
                const [a, m, d] = p.data.split('-')
                const confirmando = confirmandoPagId === p.id
                return (
                  <div key={p.id} className="movimento-item">
                    <div className="dot-despesa" />
                    <div className="flex-1 min-w-0">
                      <p className="mov-desc">{p.descricao || 'Pagamento'}</p>
                      <p className="mov-meta">{d}/{m}/{a} · {p.forma}</p>
                    </div>
                    <p className="text-sm font-medium text-despesa flex-shrink-0">R$ {fmt(p.valor)}</p>
                    {!soLeitura && (!confirmando ? (
                      <button onClick={() => setConfirmandoPagId(p.id)}
                        className="nav-icon hover:text-red-400 transition-colors flex-shrink-0">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polyline points="3 6 5 6 21 6"/>
                          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                        </svg>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button onClick={() => excluirPagamento(p.id)}
                          className="text-xs px-2 py-0.5 rounded font-medium"
                          style={{ backgroundColor: 'rgb(239 68 68 / 0.15)', color: 'rgb(248 113 113)', border: '1px solid rgb(239 68 68 / 0.3)' }}>
                          Excluir
                        </button>
                        <button onClick={() => setConfirmandoPagId(null)} className="nav-icon hover:text-[var(--text-1)] transition-colors">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {modalPagamento && (
          <div className="modal-overlay">
            <div className="modal max-w-sm">
              <div className="modal-header">
                <h3 className="modal-title">Novo Pagamento</h3>
                <button onClick={() => setModalPagamento(false)} className="nav-icon hover:text-red-400 transition-colors">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                </button>
              </div>
              <div className="flex flex-col gap-3">
                <div>
                  <label className="form-label">Descrição</label>
                  <input type="text" value={formPag.descricao}
                    onChange={e => setFormPag(f => ({ ...f, descricao: e.target.value }))}
                    placeholder="Ex: Comissão Junho/2025" className="form-input" autoFocus />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="form-label">Valor (R$) <span className="text-red-400">*</span></label>
                    <input type="number" value={formPag.valor}
                      onChange={e => setFormPag(f => ({ ...f, valor: e.target.value }))}
                      placeholder="0,00" className="form-input" />
                  </div>
                  <div>
                    <label className="form-label">Data <span className="text-red-400">*</span></label>
                    <input type="date" value={formPag.data}
                      onChange={e => setFormPag(f => ({ ...f, data: e.target.value }))}
                      className="form-input" />
                  </div>
                </div>
                <div>
                  <label className="form-label">Forma</label>
                  <select value={formPag.forma}
                    onChange={e => setFormPag(f => ({ ...f, forma: e.target.value }))}
                    className="form-select">
                    {FORMAS.map(fo => <option key={fo}>{fo}</option>)}
                  </select>
                </div>
              </div>
              <div className="flex gap-2 mt-5">
                <button onClick={() => setModalPagamento(false)} className="btn-secondary flex-1 py-2">Cancelar</button>
                <button onClick={salvarPagamento}
                  disabled={!formPag.valor || !formPag.data || salvandoPag}
                  className="btn-primary flex-1 py-2">
                  {salvandoPag ? 'Salvando...' : 'Confirmar'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Consultas Celos ── */}
      {!soLeitura && (
        <div className="mt-8">
          <ImportarCelos
            dentistaId={dentistaId}
            dentistaNome={dentistaNome ?? ''}
            mes={mes}
            ano={ano}
            onImportado={() => setRefreshKey(k => k + 1)}
          />
        </div>
      )}
    </div>
  )
}
