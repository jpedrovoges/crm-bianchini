'use server'

import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { exigirSessao, executar, checar, EQUIPE, GESTAO } from '@/lib/server/sessao'
import * as v from '@/lib/server/validar'
import { buscarTodos } from '@/lib/celos'

// Financeiro (gestor/admin), aba NF a Fazer (também recepção), Rateio,
// Faturamento e o Dashboard inicial.

const db = () => getSupabaseAdmin()
type Erro = { message: string } | null
const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']

function toISO(ano: number, mes: number, dia: number) {
  return `${ano}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`
}
function addDiasISO(dataISO: string, dias: number) {
  const [a, m, d] = dataISO.split('-').map(Number)
  const dt = new Date(a, m - 1, d + dias)
  return toISO(dt.getFullYear(), dt.getMonth(), dt.getDate())
}
function numerar<T extends { valor: number }>(l: T[]): T[] {
  return l.map(x => ({ ...x, valor: Number(x.valor) }))
}

// Lista de dentistas ativos (id, nome) — usada em várias telas, inclusive
// pela do dentista; nomes não são dado sensível.
export async function listarDentistasAtivos() {
  return executar(async () => {
    await exigirSessao()
    return checar(await db().from('dentistas').select('id, nome').eq('ativo', true).order('nome')) as { id: string; nome: string }[]
  })
}

// ── Financeiro › Lançamentos ──
// Receitas de todos (faturamento da clínica); despesas só as sem
// dentista_id — as com dentista_id são as cotas internas do Rateio.
export async function listarLancamentosFinanceiro(inicio: string, fim: string) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    type L = { valor: number } & Record<string, unknown>
    return numerar(await buscarTodos<L>((de, ate) => db().from('lancamentos')
      .select('*, pacientes(nome), destinatarios(nome, tipo), dentistas:dentistas!dentista_id(nome), dentistas_responsavel:dentistas!dentista_responsavel_id(nome)')
      .or('tipo.eq.receita,dentista_id.is.null')
      .gte('data', v.dataISO(inicio)).lte('data', v.dataISO(fim))
      .order('data', { ascending: false }).order('created_at', { ascending: false }).order('id')
      .range(de, ate) as unknown as PromiseLike<{ data: L[] | null; error: Erro }>))
  })
}

// ── NF a Fazer / Notas Fiscais ──
// Parcelas-irmãs de uma venda parcelada saem do mesmo INSERT, então têm o
// mesmíssimo created_at; a NF é pelo valor total do procedimento.
type LancNF = { id: string; tipo: string; valor: number; created_at: string } & Record<string, unknown>

async function comValorTotalEIrmaos(l: LancNF) {
  const candidatos = checar(await db().from('lancamentos').select('id, valor')
    .eq('tipo', l.tipo).eq('created_at', l.created_at)) as { id: string; valor: number }[]
  const irmas = candidatos.filter(c => c.id !== l.id)
  return {
    ...l,
    valor: Number(l.valor),
    valorTotal: Number(l.valor) + irmas.reduce((s, c) => s + Number(c.valor), 0),
    idsIrmaos: irmas.map(c => c.id),
  }
}

export async function listarNotasFiscais(emitidas: boolean) {
  return executar(async () => {
    await exigirSessao(emitidas ? GESTAO : EQUIPE)
    let q = db().from('lancamentos')
      .select('*, pacientes(nome), destinatarios(nome, tipo), dentistas:dentistas!dentista_id(nome)')
      .eq('nota_fiscal', true)
    q = emitidas ? q.not('numero_nf', 'is', null) : q.is('numero_nf', null)
    const lista = checar(await q.order('data', { ascending: false })) as LancNF[]
    return Promise.all(lista.map(comValorTotalEIrmaos))
  })
}

export async function emitirNotaFiscal(id: string, numero: string) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const n = v.texto(numero, 60)
    if (!n) throw new Error('Informe o número da NF.')
    const l = checar(await db().from('lancamentos').select('id, tipo, valor, created_at').eq('id', v.uuid(id)).maybeSingle()) as LancNF | null
    if (!l) throw new Error('Lançamento não encontrado.')
    const { idsIrmaos } = await comValorTotalEIrmaos(l)
    checar(await db().from('lancamentos').update({ numero_nf: n }).in('id', [l.id, ...idsIrmaos]))
    return null
  })
}

export async function buscarFichaPaciente(id: string) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    return checar(await db().from('pacientes').select('*').eq('id', v.uuid(id)).maybeSingle())
  })
}

// ── Rateio (Despesas Comuns) ──

const descFechamento       = (mes: number, ano: number) => `Rateio - ${MESES[mes]}/${ano}`
const descFechamentoAntiga = (mes: number, ano: number) => `Despesas Comuns - ${MESES[mes]}/${ano}`

export async function carregarConfigRateio() {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const [dent, cat, desp] = await Promise.all([
      db().from('dentistas').select('*').order('nome'),
      db().from('categorias_despesa_comum').select('*').order('ordem'),
      db().from('despesas_comuns').select('*').order('descricao'),
    ])
    return {
      dentistas: checar(dent) as { id: string; nome: string; ativo: boolean; participa_despesas_comuns: boolean }[],
      categorias: checar(cat) as { id: string; nome: string; ordem: number }[],
      despesas: (checar(desp) as { valor: number | null }[]).map(d => ({ ...d, valor: d.valor === null ? null : Number(d.valor) })) as {
        id: string; descricao: string; valor: number | null; dia_vencimento: number | null; categoria_id: string | null; ativo: boolean
      }[],
    }
  })
}

type LancRateio = { id: string; data: string; valor: number; despesa_comum_id: string; data_efetiva: string | null }
type LancAvulsa = { id: string; data: string; descricao: string; valor: number; forma: string; data_efetiva: string | null }

// Despesas contam pelo mês de competência (data_efetiva quando houver), então
// busca até ~2 meses depois e filtra em memória.
async function dadosRateioMes(ano: number, mes: number) {
  const inicio = toISO(ano, mes, 1)
  const fim = toISO(ano, mes, new Date(ano, mes + 1, 0).getDate())
  const fimBusca = addDiasISO(fim, 62)
  const naCompetencia = (l: { data: string; data_efetiva: string | null }) => {
    const ef = l.data_efetiva ?? l.data
    return ef >= inicio && ef <= fim
  }
  const [lanc, av, fech] = await Promise.all([
    db().from('lancamentos').select('id, data, valor, despesa_comum_id, data_efetiva')
      .not('despesa_comum_id', 'is', null).gte('data', inicio).lte('data', fimBusca),
    db().from('lancamentos').select('id, data, descricao, valor, forma, data_efetiva')
      .eq('tipo', 'despesa').is('dentista_id', null).is('dentista_responsavel_id', null).is('despesa_comum_id', null)
      .gte('data', inicio).lte('data', fimBusca).order('data', { ascending: false }),
    db().from('lancamentos').select('id')
      .eq('tipo', 'despesa').eq('forma', 'Interno').eq('data', fim)
      .in('descricao', [descFechamento(mes, ano), descFechamentoAntiga(mes, ano)]),
  ])
  return {
    lancamentos: numerar(checar(lanc) as LancRateio[]).filter(naCompetencia),
    avulsas: numerar(checar(av) as LancAvulsa[]).filter(naCompetencia),
    fechamentoIds: (checar(fech) as { id: string }[]).map(f => f.id),
    fim,
  }
}

export async function carregarRateioMes(ano: number, mes: number) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const { lancamentos, avulsas, fechamentoIds } = await dadosRateioMes(v.inteiro(ano, 2000, 2100), v.inteiro(mes, 0, 11))
    return { lancamentos, avulsas, fechamentoIds }
  })
}

export async function definirParticipacaoRateio(dentistaId: string, participa: boolean) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    checar(await db().from('dentistas').update({ participa_despesas_comuns: participa === true }).eq('id', v.uuid(dentistaId)))
    return null
  })
}

export async function lancarDespesaComum(despesaComumId: string, dados: { valor: number; forma: string; data: string }) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const dep = checar(await db().from('despesas_comuns').select('id, descricao').eq('id', v.uuid(despesaComumId)).maybeSingle()) as { id: string; descricao: string } | null
    if (!dep) throw new Error('Despesa do rateio não encontrada.')
    const l = checar(await db().from('lancamentos').insert({
      tipo: 'despesa', descricao: dep.descricao,
      valor: v.valorMonetario(dados?.valor), forma: v.texto(dados?.forma, 60) || 'Boleto',
      data: v.dataISO(dados?.data), despesa_comum_id: dep.id,
    }).select('id, data, valor, despesa_comum_id, data_efetiva').single()) as LancRateio
    return { ...l, valor: Number(l.valor) }
  })
}

function payloadDespesaComum(d: unknown) {
  const e = (d ?? {}) as Record<string, unknown>
  const descricao = v.texto(e.descricao, 200)
  if (!descricao) throw new Error('Informe a descrição.')
  return {
    descricao,
    valor: e.valor === null || e.valor === undefined || e.valor === '' ? null : v.valorMonetario(e.valor),
    dia_vencimento: e.dia_vencimento === null || e.dia_vencimento === undefined || e.dia_vencimento === '' ? null : v.inteiro(e.dia_vencimento, 1, 31),
    categoria_id: v.uuidOuNull(e.categoria_id),
  }
}

export async function salvarDespesaComum(id: string | null, dados: unknown) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const payload = payloadDespesaComum(dados)
    const q = id
      ? db().from('despesas_comuns').update(payload).eq('id', v.uuid(id))
      : db().from('despesas_comuns').insert(payload)
    const r = checar(await q.select('*').single()) as { valor: number | null } & Record<string, unknown>
    return { ...r, valor: r.valor === null ? null : Number(r.valor) } as {
      id: string; descricao: string; valor: number | null; dia_vencimento: number | null; categoria_id: string | null; ativo: boolean
    }
  })
}

export async function definirDespesaComumAtiva(id: string, ativo: boolean) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    checar(await db().from('despesas_comuns').update({ ativo: ativo === true }).eq('id', v.uuid(id)))
    return null
  })
}

// "Fechar Mês" do Rateio: recalcula no servidor o total do mês (despesas do
// rateio lançadas + avulsas sem dentista) e grava uma cota 'Interno' por
// participante, substituindo um fechamento anterior do mesmo mês.
export async function fecharRateioMes(ano: number, mes: number) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const a = v.inteiro(ano, 2000, 2100), m = v.inteiro(mes, 0, 11)
    const { lancamentos, avulsas, fechamentoIds, fim } = await dadosRateioMes(a, m)
    const participantes = checar(await db().from('dentistas').select('id')
      .eq('ativo', true).eq('participa_despesas_comuns', true)) as { id: string }[]
    if (participantes.length === 0) throw new Error('Nenhum dentista participa do rateio.')
    const total = Math.round((lancamentos.reduce((s, l) => s + l.valor, 0) + avulsas.reduce((s, l) => s + l.valor, 0)) * 100) / 100
    if (total === 0) throw new Error('Não há despesas no mês para ratear.')
    const share = Math.round(total / participantes.length * 100) / 100

    if (fechamentoIds.length) {
      const { error } = await db().from('lancamentos').delete().in('id', fechamentoIds)
      if (error) throw new Error('Não foi possível remover o fechamento anterior. Nada foi alterado.')
    }
    const { data, error } = await db().from('lancamentos').insert(participantes.map(d => ({
      tipo: 'despesa', descricao: descFechamento(m, a), valor: share, forma: 'Interno', data: fim, dentista_id: d.id,
    }))).select('id')
    if (error || !data) throw new Error('Erro ao gravar o rateio. Tente fechar o mês novamente.')
    return (data as { id: string }[]).map(n => n.id)
  })
}

// ── Faturamento ──

export async function carregarFaturamento(ano: number) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const a = v.inteiro(ano, 2000, 2100)
    type R = { data: string; valor: number; forma: string; dentista_id: string | null; dentistas: { nome: string } | null }
    const [receitas, anterior] = await Promise.all([
      buscarTodos<R>((de, ate) => db().from('lancamentos')
        .select('data, valor, forma, dentista_id, dentistas:dentistas!dentista_id(nome)')
        .eq('tipo', 'receita').gte('data', `${a}-01-01`).lte('data', `${a}-12-31`)
        .order('data').order('id').range(de, ate) as unknown as PromiseLike<{ data: R[] | null; error: Erro }>),
      buscarTodos<{ valor: number }>((de, ate) => db().from('lancamentos').select('valor')
        .eq('tipo', 'receita').gte('data', `${a - 1}-01-01`).lte('data', `${a - 1}-12-31`).order('id').range(de, ate)),
    ])
    return {
      receitas: numerar(receitas),
      totalAnoAnterior: anterior.reduce((s, r) => s + Number(r.valor), 0),
    }
  })
}

// ── Dashboard inicial ──

export async function carregarDashboard(hoje: string, inicioMes: string, fimMes: string) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const [pac, mov, rec, desp, ult] = await Promise.all([
      db().from('pacientes').select('id', { count: 'exact', head: true }),
      db().from('lancamentos').select('id', { count: 'exact', head: true }).eq('data', v.dataISO(hoje)),
      buscarTodos<{ valor: number }>((de, ate) => db().from('lancamentos').select('valor').eq('tipo', 'receita')
        .gte('data', v.dataISO(inicioMes)).lte('data', v.dataISO(fimMes)).order('id').range(de, ate)),
      buscarTodos<{ valor: number }>((de, ate) => db().from('lancamentos').select('valor').eq('tipo', 'despesa')
        .gte('data', v.dataISO(inicioMes)).lte('data', v.dataISO(fimMes)).order('id').range(de, ate)),
      db().from('lancamentos').select('id, data, tipo, descricao, valor, forma, pacientes(nome)')
        .order('data', { ascending: false }).order('created_at', { ascending: false }).limit(6),
    ])
    return {
      totalPacientes: pac.count ?? 0,
      movHoje: mov.count ?? 0,
      receitaMes: rec.reduce((s, l) => s + Number(l.valor), 0),
      despesaMes: desp.reduce((s, l) => s + Number(l.valor), 0),
      ultimos: numerar(checar(ult) as unknown as { id: string; data: string; tipo: 'receita' | 'despesa'; descricao: string; valor: number; forma: string; pacientes: { nome: string } | null }[]),
    }
  })
}
