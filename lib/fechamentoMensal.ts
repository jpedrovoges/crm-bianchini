import type { SupabaseClient } from '@supabase/supabase-js'
import {
  IMPOSTO_NF_PCT,
  COMISSAO_MARCO_PCT,
  RATEIO_DENTISTA_PCT,
  RATEIO_MARCO_PCT,
  RATEIO_PARTICIPANTES_PCT,
  LIMITE_DIVISAO_PF_PJ,
  CONTA_PF_PCT,
} from '@/lib/financeiro'

// Motor de cálculo do fechamento de mês (rateio entre dentistas), modelado
// a partir dos 3 diagramas BPMN do fechamento mensal. Fase 1: só cálculo,
// sem gravação em `fechamentos_mensais` nem trava de mês fechado.

export type DentistaRow = { id: string; nome: string; ativo: boolean; participa_despesas_comuns: boolean }

export type LancamentoCalc = {
  id: string
  data: string
  tipo: 'receita' | 'despesa'
  descricao: string
  valor: number
  forma: string
  paciente_id: string | null
  dentista_id: string | null
  dentista_responsavel_id: string | null
  data_efetiva: string | null
  // Só nos lançamentos "Comissão Celos - X" do Marco: de qual dentista é a
  // comissão (migration 20261204000000_comissao_origem_dentista).
  comissao_origem_dentista_id?: string | null
}

export type RepasseCalc = {
  id: string
  lancamento_id: string
  dentista_origem_id: string | null
  dentista_destino_id: string | null
  valor: number
}

function round2(v: number) {
  return Math.round(v * 100) / 100
}

// Base líquida do fechamento: Total − imposto (11,33%) − laboratório. É sobre
// ela que se aplicam a comissão de 13% e o split 50/20/30.
function baseLiquida(total: number, laboratorio: number) {
  const imposto = round2(total * IMPOSTO_NF_PCT / 100)
  return { imposto, base: round2(Math.max(0, total - imposto - laboratorio)) }
}

function normalize(s: string) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

// ── Data efetiva ──
// Mesma regra usada em financeiro/[dentistaId]/page.tsx: no cartão de
// crédito a operadora só repassa 30 dias corridos depois, no débito cai no
// próximo dia útil. O fechamento de mês usa essa data (não a data bruta do
// lançamento) para decidir a que mês um valor pertence.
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

export function dataEfetiva(l: { data: string; forma: string; data_efetiva?: string | null }): string {
  // Sobrescrita manual (admin/gestor) tem prioridade sobre a regra automática
  // — usada quando um dentista específico recebe fora do padrão do cartão.
  if (l.data_efetiva) return l.data_efetiva
  if (l.forma === 'Cartão Crédito') return addDias(l.data, 30)
  if (l.forma === 'Cartão Débito') return proximoDiaUtil(l.data)
  return l.data
}

// ── Identificação de dentistas "especiais" ──
// Mesmo padrão de casamento de nome normalizado já usado em ImportarCelos.tsx
// e movimento-diario/page.tsx — sem coluna própria no banco.
export function resolverMarco(dentistas: DentistaRow[]) {
  return dentistas.find(d => {
    const n = normalize(d.nome)
    return n.includes('bianchini') || (n.includes('marco') && n.includes('aurelio'))
  })
}

export function resolverJoseMoises(dentistas: DentistaRow[]) {
  return dentistas.find(d => normalize(d.nome).includes('moises'))
}

export function resolverRaissa(dentistas: DentistaRow[]) {
  return dentistas.find(d => normalize(d.nome).includes('raissa'))
}

export function participantesRateio(dentistas: DentistaRow[]) {
  return dentistas.filter(d => d.ativo && d.participa_despesas_comuns)
}

// Despesa "do" dentista: tanto a lançada diretamente com dentista_id quanto
// a atribuída a ele como responsável (os dois padrões coexistem hoje no
// código real — DespesasComuns usa dentista_id, despesas atribuídas do
// Movimento Diário usam dentista_responsavel_id).
export function despesasDoDentista(lancamentos: LancamentoCalc[], dentistaId: string): LancamentoCalc[] {
  return lancamentos.filter(l => l.tipo === 'despesa' && (l.dentista_id === dentistaId || l.dentista_responsavel_id === dentistaId))
}

// Elo Saúde: o dinheiro cai na conta da clínica e é só repassado ao
// dentista; é lançado como entrada dele já sem imposto. No fechamento não
// sofre imposto, não entra no split nem gera comissão pro Marco — fica
// fora de todas as bases e aparece só como informação.
export const FORMA_ELO_SAUDE = 'Elo Saúde'

function totalEloSaude(lancamentos: LancamentoCalc[], dentistaId: string): number {
  return round2(
    lancamentos
      .filter(l => l.tipo === 'receita' && l.dentista_id === dentistaId && l.forma === FORMA_ELO_SAUDE)
      .reduce((s, l) => s + l.valor, 0)
  )
}

// ── Branch A: dentista NÃO participa do rateio ──
export type ResultadoBranchA = {
  totalReceitas: number
  // Celos (forma 'Convênio') já é gravado líquido do imposto pela
  // importação (ImportarCelos), então o imposto (11,33%) só incide sobre o
  // particular. O laboratório do mês (informado na hora de fechar) sai do
  // total limpo antes do split. Opcionais: snapshots antigos não têm.
  totalCelos?: number
  totalParticular?: number
  totalEloSaude?: number
  impostoNF: number
  totalLaboratorio: number
  baseRateio: number
  valorDentista: number
  // Metade da clínica (base − parte do dentista), de onde saem os 20% do
  // Marco e os 30% do pool dos participantes.
  parteClinica?: number
  valorMarco20pct: number
  poolParticipantes30pct: number
  despesas: LancamentoCalc[]
  totalDespesas: number
  teveDespesa: boolean
  metadeDespesaMarco: number
  totalAAcertar: number
}

export function calcularBranchA(dentistaId: string, lancamentos: LancamentoCalc[], laboratorio = 0): ResultadoBranchA {
  const receitas = lancamentos.filter(l => l.tipo === 'receita' && l.dentista_id === dentistaId && l.forma !== FORMA_ELO_SAUDE)
  const eloSaude = totalEloSaude(lancamentos, dentistaId)
  const totalCelos = round2(receitas.filter(l => l.forma === 'Convênio').reduce((s, l) => s + l.valor, 0))
  const totalParticular = round2(receitas.filter(l => l.forma !== 'Convênio').reduce((s, l) => s + l.valor, 0))
  const totalReceitas = round2(totalCelos + totalParticular)
  const totalLaboratorio = round2(laboratorio)
  const impostoNF = round2(totalParticular * IMPOSTO_NF_PCT / 100)
  const baseRateio = round2(Math.max(0, totalReceitas - impostoNF - totalLaboratorio))
  const valorDentista = round2(baseRateio * RATEIO_DENTISTA_PCT / 100)
  const parteClinica = round2(baseRateio - valorDentista)
  const valorMarco20pct = round2(parteClinica * RATEIO_MARCO_PCT / 100)
  const poolParticipantes30pct = round2(parteClinica * RATEIO_PARTICIPANTES_PCT / 100)

  const despesas = despesasDoDentista(lancamentos, dentistaId)
  const totalDespesas = round2(despesas.reduce((s, l) => s + l.valor, 0))
  const teveDespesa = totalDespesas > 0
  const metadeDespesaMarco = teveDespesa ? round2(totalDespesas / 2) : 0
  const totalAAcertar = round2(valorDentista - metadeDespesaMarco)

  return { totalReceitas, totalCelos, totalParticular, totalEloSaude: eloSaude, impostoNF, totalLaboratorio, baseRateio, valorDentista, parteClinica, valorMarco20pct, poolParticipantes30pct, despesas, totalDespesas, teveDespesa, metadeDespesaMarco, totalAAcertar }
}

// Laboratório informado por dentista no fechamento do mês (dentistaId → R$).
// O fechamento de um dentista depende do laboratório de outros (pool do
// rateio, 20% e 13% do Marco), então o mapa vem dos fechamentos já gravados.
export type LaboratorioPorDentista = Map<string, number>

// ── Pool de rateio agregado (todos os não-participantes → todos os participantes) ──
export type RateioAgregado = { poolTotal: number; nParticipantes: number; valorPorParticipante: number }

export function calcularRateioAgregado(dentistas: DentistaRow[], lancamentos: LancamentoCalc[], labs: LaboratorioPorDentista = new Map()): RateioAgregado {
  const naoParticipantes = dentistas.filter(d => d.ativo && !d.participa_despesas_comuns)
  const poolTotal = round2(
    naoParticipantes.reduce((s, d) => s + calcularBranchA(d.id, lancamentos, labs.get(d.id)).poolParticipantes30pct, 0)
  )
  const nParticipantes = participantesRateio(dentistas).length
  const valorPorParticipante = nParticipantes > 0 ? round2(poolTotal / nParticipantes) : 0
  return { poolTotal, nParticipantes, valorPorParticipante }
}

// O valor da venda (particular ou Celos) cai direto na conta do dentista,
// nunca passa pela clínica. A comissão do Marco vem de duas fontes:
//  - Celos: já enviada na importação da planilha (ImportarCelos grava um
//    lançamento "Comissão Celos - <primeiro nome>" em nome do Marco) — aqui
//    só é mostrada, não entra de novo no total;
//  - demais entradas (dinheiro, pix, cartão, boleto): 13% calculados no
//    fechamento, a enviar pro Marco.
export function descricaoComissaoCelos(nomeDentista: string) {
  return `Comissão Celos - ${nomeDentista.trim().split(' ')[0]}`
}

// Comissão do Celos deste dentista: pelo vínculo explícito
// (comissao_origem_dentista_id); lançamentos antigos ainda sem o vínculo
// caem no casamento pela descrição "Comissão Celos - <primeiro nome>".
export function calcularComissaoCelosEnviada(lancamentos: LancamentoCalc[], dentista: { id: string; nome: string }, marcoId: string | undefined): number {
  if (!marcoId) return 0
  const alvo = normalize(descricaoComissaoCelos(dentista.nome))
  return round2(
    lancamentos
      .filter(l => l.tipo === 'receita' && l.dentista_id === marcoId && (
        l.comissao_origem_dentista_id
          ? l.comissao_origem_dentista_id === dentista.id
          : normalize(l.descricao) === alvo
      ))
      .reduce((s, l) => s + l.valor, 0)
  )
}

// Receitas do dentista que não são convênio (Celos já tem comissão própria)
// nem movimentação interna — base dos 13% de comissão do Marco.
function receitasBaseComissao(lancamentos: LancamentoCalc[], dentistaId: string) {
  return lancamentos.filter(l =>
    l.tipo === 'receita' && l.dentista_id === dentistaId &&
    l.forma !== 'Convênio' && l.forma !== 'Interno' && l.forma !== FORMA_ELO_SAUDE
  )
}

// 13% sobre (Total − imposto 11,33% − laboratório).
export function calcularComissao13(lancamentos: LancamentoCalc[], dentistaId: string, laboratorio = 0): number {
  const bruto = receitasBaseComissao(lancamentos, dentistaId).reduce((s, l) => s + l.valor, 0)
  return round2(baseLiquida(bruto, laboratorio).base * COMISSAO_MARCO_PCT / 100)
}

export type ReceitaPorForma = { forma: string; total: number }

export type ResultadoDiagrama2 = {
  rateioTotal: number
  rateio: number
  comissaoCelosEnviada: number
  receitasPorForma: ReceitaPorForma[]
  baseComissao: number
  impostoNF: number
  totalLaboratorio: number
  baseComissaoLiquida: number
  comissao13: number
  // Despesas do mês atribuídas a ele, incluindo a fatia do rateio das
  // despesas comuns (forma 'Interno', gerada pelo "Fechar Mês" da aba
  // Despesas Comuns) — mesmo split usado no diagrama do Marco.
  despesasGerais: DespesaMarco[]
  totalDespesasGerais: number
  outrasDespesas: DespesaMarco[]
  totalOutrasDespesas: number
  totalDespesas: number
  // Comissão a pagar = Celos (enviada ao Marco na importação, cobrada do
  // dentista aqui) + 13% das demais entradas. Total a pagar à clínica =
  // rateio + comissão a pagar + despesas − (comissão a receber +
  // participação em cirurgias + Elo Saúde). Abaixo de R$ 5.000 vai tudo
  // pra conta PF; a partir disso, 60% PF e 40% PJ. Opcionais: snapshots
  // antigos não têm.
  comissaoAPagar?: number
  totalEloSaude?: number
  // Dinheiro que fica com a clínica mas é do dentista, abatido do que ele
  // paga à clínica (junto com a comissão a receber), em duas linhas:
  //  - participacaoRepasses ("Participação em Cirurgias"): repasses
  //    recebidos (% em cirurgias lançadas na conta de outro dentista);
  //  - totalEloSaude: Elo Saúde lançado como entrada dele.
  // participacaoCirurgias = soma das duas.
  participacaoRepasses?: number
  participacaoCirurgias?: number
  pagarContaPF?: number
  pagarContaPJ?: number
  total: number
}

export function calcularDiagrama2(
  dentista: DentistaRow,
  marcoId: string | undefined,
  lancamentos: LancamentoCalc[],
  rateioAgregado: RateioAgregado,
  laboratorio = 0,
  repasses: RepasseCalc[] = [],
): ResultadoDiagrama2 {
  const comissaoCelosEnviada = calcularComissaoCelosEnviada(lancamentos, dentista, marcoId)

  const porForma = new Map<string, number>()
  for (const l of receitasBaseComissao(lancamentos, dentista.id)) {
    porForma.set(l.forma, (porForma.get(l.forma) ?? 0) + l.valor)
  }
  const receitasPorForma = [...porForma]
    .map(([forma, total]) => ({ forma, total: round2(total) }))
    .sort((a, b) => b.total - a.total)
  const baseComissao = round2(receitasPorForma.reduce((s, f) => s + f.total, 0))
  const totalLaboratorio = round2(laboratorio)
  const { imposto: impostoNF, base: baseComissaoLiquida } = baseLiquida(baseComissao, totalLaboratorio)
  const comissao13 = calcularComissao13(lancamentos, dentista.id, totalLaboratorio)

  const despesasDeste = despesasDoDentista(lancamentos, dentista.id)
  const despesasGerais = despesasDeste
    .filter(l => l.forma === 'Interno')
    .map(l => ({ id: l.id, descricao: l.descricao, valor: l.valor, data: l.data }))
  const outrasDespesas = despesasDeste
    .filter(l => l.forma !== 'Interno')
    .map(l => ({ id: l.id, descricao: l.descricao, valor: l.valor, data: l.data }))
  const totalDespesasGerais = round2(despesasGerais.reduce((s, d) => s + d.valor, 0))
  const totalOutrasDespesas = round2(outrasDespesas.reduce((s, d) => s + d.valor, 0))
  const totalDespesas = round2(totalDespesasGerais + totalOutrasDespesas)
  const comissaoAPagar = round2(comissaoCelosEnviada + comissao13)
  const eloSaude = totalEloSaude(lancamentos, dentista.id)
  const participacaoRepasses = round2(
    repasses.filter(r => r.dentista_destino_id === dentista.id).reduce((s, r) => s + Number(r.valor), 0)
  )
  const participacaoCirurgias = round2(participacaoRepasses + eloSaude)
  const totalAPagar = round2(
    totalDespesasGerais + comissaoAPagar + totalOutrasDespesas
    - rateioAgregado.valorPorParticipante - participacaoCirurgias
  )
  const { pagarContaPF, pagarContaPJ } = dividirPFPJ(totalAPagar)

  return {
    rateioTotal: rateioAgregado.poolTotal,
    rateio: rateioAgregado.valorPorParticipante,
    comissaoCelosEnviada,
    receitasPorForma,
    baseComissao,
    impostoNF,
    totalLaboratorio,
    baseComissaoLiquida,
    comissao13,
    despesasGerais,
    totalDespesasGerais,
    outrasDespesas,
    totalOutrasDespesas,
    totalDespesas,
    comissaoAPagar,
    totalEloSaude: eloSaude,
    participacaoRepasses,
    participacaoCirurgias,
    pagarContaPF,
    pagarContaPJ,
    total: round2(-totalAPagar),
  }
}

// ── Diagrama 3: Nicole / demais participantes do rateio ──
// Mesma lógica do Diagrama 2 (soma o que ela deve, subtrai o que a clínica
// deve a ela, divide PF/PJ), com uma diferença: o Celos cai na conta DELA
// (ela deve a comissão Celos, como a Raissa), mas o particular cai na conta
// da CLÍNICA, que paga a ela o líquido: valor − imposto 11,33% −
// laboratório − comissão 13% (a comissão fica com a clínica/Marco).
export type ResultadoDiagrama3 = {
  // Novo formato (opcionais: snapshots antigos não têm).
  comissaoAReceber?: number
  totalCelos?: number
  comissaoCelosEnviada?: number
  receitasPorForma?: ReceitaPorForma[]
  particularBruto?: number
  impostoNF?: number
  totalLaboratorio?: number
  particularBaseComissao?: number
  comissao13?: number
  particularAReceber?: number
  repassesAPagar?: number
  despesasGerais?: DespesaMarco[]
  totalDespesasGerais?: number
  outrasDespesas?: DespesaMarco[]
  totalOutrasDespesas?: number
  participacaoRepasses?: number
  totalEloSaude?: number
  pagarContaPF?: number
  pagarContaPJ?: number
  total?: number
  // Formato antigo (Soma A × Soma B), só em snapshots já gravados.
  somaA_rateio?: number
  somaA_comissaoAPagarRepasses?: number
  somaA_comissaoAPagarDespesas?: number
  somaA_comissaoAPagar?: number
  somaA?: number
  somaB_comissoesRecebidas?: number
  somaB_faturamentoParticularBruto?: number
  somaB_laboratorio?: number
  somaB_faturamentoParticularLiquido?: number
  somaB?: number
  // Nos dois formatos: quem paga e quanto (usado no fechamento do Marco).
  quemPaga: 'dentista' | 'clinica'
  valor: number
}

// Divisão do que o participante paga à clínica: abaixo de R$ 5.000 vai tudo
// pra conta PF; a partir disso, 60% PF e 40% PJ. Se a clínica é quem deve
// (total ≤ 0), não há nada a dividir.
function dividirPFPJ(totalAPagar: number) {
  const pagarContaPF = totalAPagar <= 0 ? 0
    : totalAPagar < LIMITE_DIVISAO_PF_PJ ? totalAPagar
    : round2(totalAPagar * CONTA_PF_PCT / 100)
  const pagarContaPJ = totalAPagar <= 0 ? 0 : round2(totalAPagar - pagarContaPF)
  return { pagarContaPF, pagarContaPJ }
}

function separarDespesas(lancamentos: LancamentoCalc[], dentistaId: string) {
  const deste = despesasDoDentista(lancamentos, dentistaId)
  const mapa = (l: LancamentoCalc) => ({ id: l.id, descricao: l.descricao, valor: l.valor, data: l.data })
  const despesasGerais = deste.filter(l => l.forma === 'Interno').map(mapa)
  const outrasDespesas = deste.filter(l => l.forma !== 'Interno').map(mapa)
  return {
    despesasGerais,
    outrasDespesas,
    totalDespesasGerais: round2(despesasGerais.reduce((s, d) => s + d.valor, 0)),
    totalOutrasDespesas: round2(outrasDespesas.reduce((s, d) => s + d.valor, 0)),
  }
}

export function calcularDiagrama3(
  dentista: { id: string; nome: string },
  marcoId: string | undefined,
  lancamentos: LancamentoCalc[],
  repasses: RepasseCalc[],
  rateioValorParticipante: number,
  laboratorio = 0,
): ResultadoDiagrama3 {
  const dentistaId = dentista.id
  const comissaoAReceber = round2(rateioValorParticipante)

  // Celos: gravado já líquido (imposto + comissão descontados na
  // importação); cai na conta dela, só a comissão é cobrada.
  const totalCelos = round2(
    lancamentos
      .filter(l => l.tipo === 'receita' && l.dentista_id === dentistaId && l.forma === 'Convênio')
      .reduce((s, l) => s + l.valor, 0)
  )
  const comissaoCelosEnviada = calcularComissaoCelosEnviada(lancamentos, dentista, marcoId)

  // Particular: cai na conta da clínica.
  const porForma = new Map<string, number>()
  for (const l of receitasBaseComissao(lancamentos, dentistaId)) {
    porForma.set(l.forma, (porForma.get(l.forma) ?? 0) + l.valor)
  }
  const receitasPorForma = [...porForma]
    .map(([forma, total]) => ({ forma, total: round2(total) }))
    .sort((a, b) => b.total - a.total)
  const particularBruto = round2(receitasPorForma.reduce((s, f) => s + f.total, 0))
  const totalLaboratorio = round2(laboratorio)
  const { imposto: impostoNF, base: particularBaseComissao } = baseLiquida(particularBruto, totalLaboratorio)
  const comissao13 = round2(particularBaseComissao * COMISSAO_MARCO_PCT / 100)
  const particularAReceber = round2(particularBaseComissao - comissao13)

  // Repasses: os que saem de procedimentos dela (a clínica paga ao outro
  // dentista com o dinheiro dela) e os que ela recebe.
  const repassesAPagar = round2(
    repasses.filter(r => r.dentista_origem_id === dentistaId).reduce((s, r) => s + Number(r.valor), 0)
  )
  const participacaoRepasses = round2(
    repasses.filter(r => r.dentista_destino_id === dentistaId).reduce((s, r) => s + Number(r.valor), 0)
  )
  const eloSaude = totalEloSaude(lancamentos, dentistaId)

  const { despesasGerais, outrasDespesas, totalDespesasGerais, totalOutrasDespesas } = separarDespesas(lancamentos, dentistaId)

  const totalAPagar = round2(
    totalDespesasGerais + comissaoCelosEnviada + totalOutrasDespesas + repassesAPagar
    - comissaoAReceber - particularAReceber - participacaoRepasses - eloSaude
  )
  const { pagarContaPF, pagarContaPJ } = dividirPFPJ(totalAPagar)

  return {
    comissaoAReceber,
    totalCelos,
    comissaoCelosEnviada,
    receitasPorForma,
    particularBruto,
    impostoNF,
    totalLaboratorio,
    particularBaseComissao,
    comissao13,
    particularAReceber,
    repassesAPagar,
    despesasGerais,
    totalDespesasGerais,
    outrasDespesas,
    totalOutrasDespesas,
    participacaoRepasses,
    totalEloSaude: eloSaude,
    pagarContaPF,
    pagarContaPJ,
    total: round2(-totalAPagar),
    quemPaga: totalAPagar > 0 ? 'dentista' : 'clinica',
    valor: round2(Math.abs(totalAPagar)),
  }
}

// ── Marco Bianchini: "só recebe os dinheiros" ──
// Total entrada = tudo que entra pra ele no mês: receitas lançadas em nome
// dele (inclui as "Comissão Celos - X" gravadas na importação), 20% + metade
// das despesas dos não-participantes, os 13% de comissão de José Moisés /
// Raissa e o que os demais participantes (Diagrama 3) pagam à clínica.
export type ContribuicaoMarco = { dentistaId: string; nome: string; valor: number }
export type DespesaMarco = { id: string; descricao: string; valor: number; data: string }

export type ResultadoMarco = {
  receitasProprias: DespesaMarco[]
  totalReceitasProprias: number
  deComissao13Diagrama2: ContribuicaoMarco[]
  de20PctNaoParticipantes: ContribuicaoMarco[]
  deMetadeDespesasNaoParticipantes: ContribuicaoMarco[]
  deDiagrama3PagamentosClinica: ContribuicaoMarco[]
  totalEntrada: number
  // "Despesas Gerais" = a fatia do próprio Marco no rateio das despesas
  // comuns (lançada com forma 'Interno' pelo fechamento da aba Despesas
  // Comuns). "Outras Despesas" = despesas avulsas do mês atribuídas a ele
  // (Movimento Diário), fora do rateio.
  despesasGerais: DespesaMarco[]
  totalDespesasGerais: number
  outrasDespesas: DespesaMarco[]
  totalOutrasDespesas: number
  totalSaida: number
  saldo: number
}

export function calcularMarcoRecebeOsDinheiros(
  dentistas: DentistaRow[],
  lancamentos: LancamentoCalc[],
  repasses: RepasseCalc[],
  labs: LaboratorioPorDentista = new Map(),
): ResultadoMarco {
  const marco = resolverMarco(dentistas)
  const joseMoises = resolverJoseMoises(dentistas)
  const raissa = resolverRaissa(dentistas)

  const naoParticipantes = dentistas.filter(d => d.ativo && !d.participa_despesas_comuns)

  const receitasProprias = marco
    ? lancamentos
        .filter(l => l.tipo === 'receita' && l.dentista_id === marco.id)
        .map(l => ({ id: l.id, descricao: l.descricao, valor: l.valor, data: l.data }))
    : []
  const totalReceitasProprias = round2(receitasProprias.reduce((s, r) => s + r.valor, 0))

  const deComissao13Diagrama2 = [joseMoises, raissa]
    .filter((d): d is DentistaRow => !!d && d.participa_despesas_comuns)
    .map(d => ({ dentistaId: d.id, nome: d.nome, valor: calcularComissao13(lancamentos, d.id, labs.get(d.id)) }))
    .filter(c => c.valor > 0)

  const de20PctNaoParticipantes = naoParticipantes
    .map(d => ({ dentistaId: d.id, nome: d.nome, valor: calcularBranchA(d.id, lancamentos, labs.get(d.id)).valorMarco20pct }))
    .filter(c => c.valor > 0)

  const deMetadeDespesasNaoParticipantes = naoParticipantes
    .map(d => ({ dentistaId: d.id, nome: d.nome, valor: calcularBranchA(d.id, lancamentos, labs.get(d.id)).metadeDespesaMarco }))
    .filter(c => c.valor > 0)

  const rateioAgregado = calcularRateioAgregado(dentistas, lancamentos, labs)
  const outrosParticipantes = participantesRateio(dentistas).filter(d =>
    d.id !== marco?.id && d.id !== joseMoises?.id && d.id !== raissa?.id
  )
  const deDiagrama3PagamentosClinica = outrosParticipantes
    .map(d => {
      const r = calcularDiagrama3(d, marco?.id, lancamentos, repasses, rateioAgregado.valorPorParticipante, labs.get(d.id))
      return { dentistaId: d.id, nome: d.nome, valor: r.quemPaga === 'dentista' ? r.valor : 0 }
    })
    .filter(c => c.valor > 0)

  const totalEntrada = round2(
    totalReceitasProprias +
    deComissao13Diagrama2.reduce((s, c) => s + c.valor, 0) +
    de20PctNaoParticipantes.reduce((s, c) => s + c.valor, 0) +
    deMetadeDespesasNaoParticipantes.reduce((s, c) => s + c.valor, 0) +
    deDiagrama3PagamentosClinica.reduce((s, c) => s + c.valor, 0)
  )

  const despesasDeMarco = marco ? despesasDoDentista(lancamentos, marco.id) : []
  const despesasGerais = despesasDeMarco
    .filter(l => l.forma === 'Interno')
    .map(l => ({ id: l.id, descricao: l.descricao, valor: l.valor, data: l.data }))
  const outrasDespesas = despesasDeMarco
    .filter(l => l.forma !== 'Interno')
    .map(l => ({ id: l.id, descricao: l.descricao, valor: l.valor, data: l.data }))

  const totalDespesasGerais = round2(despesasGerais.reduce((s, d) => s + d.valor, 0))
  const totalOutrasDespesas = round2(outrasDespesas.reduce((s, d) => s + d.valor, 0))
  const totalSaida = round2(totalDespesasGerais + totalOutrasDespesas)

  return {
    receitasProprias,
    totalReceitasProprias,
    deComissao13Diagrama2,
    de20PctNaoParticipantes,
    deMetadeDespesasNaoParticipantes,
    deDiagrama3PagamentosClinica,
    totalEntrada,
    despesasGerais,
    totalDespesasGerais,
    outrasDespesas,
    totalOutrasDespesas,
    totalSaida,
    saldo: round2(totalEntrada - totalSaida),
  }
}

// ── Orquestrador ──
export type FechamentoMensalResultado =
  | ({ tipo: 'branchA'; dentista: DentistaRow } & ResultadoBranchA)
  | ({ tipo: 'marco'; dentista: DentistaRow } & ResultadoMarco)
  | ({ tipo: 'diagrama2'; dentista: DentistaRow; rateioAgregado: RateioAgregado } & ResultadoDiagrama2)
  | ({ tipo: 'diagrama3'; dentista: DentistaRow; rateioAgregado: RateioAgregado } & ResultadoDiagrama3)

// Valor final assinado do fechamento, qualquer que seja o tipo do dentista:
// positivo = clínica deve/paga pro dentista, negativo = dentista deve pra
// clínica. Usado pra mostrar um resumo único (ex. "valor a pagar este mês")
// sem precisar checar o tipo em cada tela.
// Laboratório gravado num resultado (snapshot de fechamento). Snapshots de
// antes dessa regra não têm o campo — conta como 0.
export function laboratorioDoResultado(r: FechamentoMensalResultado): number {
  if (r.tipo === 'branchA' || r.tipo === 'diagrama2') return r.totalLaboratorio ?? 0
  if (r.tipo === 'diagrama3') return r.totalLaboratorio ?? r.somaB_laboratorio ?? 0
  return 0
}

export function valorFinalFechamento(r: FechamentoMensalResultado): number {
  if (r.tipo === 'branchA') return r.totalAAcertar
  if (r.tipo === 'marco') return r.saldo
  if (r.tipo === 'diagrama2') return r.total
  return r.total ?? (r.quemPaga === 'dentista' ? -r.valor : r.valor)
}

// O Supabase devolve no máximo 1000 linhas por consulta (max_rows) e corta
// o resto sem erro. A janela do fechamento pega lançamentos de TODOS os
// dentistas em ~5 meses, o que passa disso — então busca em páginas até
// vir uma vazia (não assume o tamanho da página: o limite é do servidor).
async function buscarTodasPaginas<T>(
  pagina: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const TAMANHO = 1000
  const todos: T[] = []
  for (;;) {
    const { data, error } = await pagina(todos.length, todos.length + TAMANHO - 1)
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) return todos
    todos.push(...data)
  }
}

// `laboratorio`: valor digitado na tela de fechamento pra este dentista. Se
// omitido, usa o que estiver gravado no fechamento dele (ou 0).
// Só no servidor (recebe o cliente admin de uma Server Action que já checou
// a sessão): lê lançamentos de TODOS os dentistas pra calcular o rateio.
export async function calcularFechamentoMensal(db: SupabaseClient, dentistaId: string, mes: number, ano: number, laboratorio?: number): Promise<FechamentoMensalResultado> {
  const { data: dentistasData, error: errDentistas } = await db
    .from('dentistas')
    .select('id, nome, ativo, participa_despesas_comuns')
    .eq('ativo', true)
  if (errDentistas) throw new Error(errDentistas.message)
  const dentistas: DentistaRow[] = dentistasData ?? []

  const dentista = dentistas.find(d => d.id === dentistaId)
  if (!dentista) throw new Error('Dentista não encontrado ou inativo')

  // Janela alargada: dataEfetiva() pode empurrar um lançamento de cartão de
  // crédito ~30 dias pra frente (ou mais, se houver sobrescrita manual de
  // data_efetiva), então buscamos por data bruta numa faixa maior e
  // filtramos pela data efetiva em memória.
  const inicioMes   = toISO(ano, mes, 1)
  const fimMes      = toISO(ano, mes, new Date(ano, mes + 1, 0).getDate())
  const inicioBusca = addDias(inicioMes, -62)
  const fimBusca     = addDias(fimMes, 62)

  const todosLancamentos = await buscarTodasPaginas<LancamentoCalc>((de, ate) => db
    .from('lancamentos')
    .select('id, data, tipo, descricao, valor, forma, paciente_id, dentista_id, dentista_responsavel_id, data_efetiva, comissao_origem_dentista_id')
    .gte('data', inicioBusca)
    .lte('data', fimBusca)
    .order('id')
    .range(de, ate))

  const lancamentos = todosLancamentos.filter(l => {
    const ef = dataEfetiva(l)
    return ef >= inicioMes && ef <= fimMes
  })

  // Filtramos repasses pela data (via join com lancamentos), não por uma
  // lista de IDs: a janela pode ter centenas de lançamentos, e um `.in()`
  // com todos os IDs produz uma URL longa o suficiente pro Kong rejeitar
  // com "414 URI too long" (vira NetworkError no navegador). Refina-se
  // pelo Set de `ids` (pós-filtro de data efetiva) em memória depois.
  const idsSet = new Set(lancamentos.map(l => l.id))
  let repasses: RepasseCalc[] = []
  if (idsSet.size > 0) {
    const repassesData = await buscarTodasPaginas<RepasseCalc & { lancamentos: unknown }>((de, ate) => db
      .from('repasses')
      .select('id, lancamento_id, dentista_origem_id, dentista_destino_id, valor, lancamentos!inner(data)')
      .gte('lancamentos.data', inicioBusca)
      .lte('lancamentos.data', fimBusca)
      .order('id')
      .range(de, ate) as unknown as PromiseLike<{ data: (RepasseCalc & { lancamentos: unknown })[] | null; error: { message: string } | null }>)
    repasses = repassesData
      .filter(r => idsSet.has(r.lancamento_id))
      .map(({ id, lancamento_id, dentista_origem_id, dentista_destino_id, valor }) =>
        ({ id, lancamento_id, dentista_origem_id, dentista_destino_id, valor }))
  }

  const { data: fechamentosData, error: errFech } = await fechamentos(db)
    .select('dentista_id, resultado')
    .eq('ano', ano).eq('mes', mes)
  if (errFech) throw new Error(errFech.message)
  const labs: LaboratorioPorDentista = new Map(
    ((fechamentosData ?? []) as { dentista_id: string; resultado: FechamentoMensalResultado }[])
      .map(f => [f.dentista_id, laboratorioDoResultado(f.resultado)])
  )
  if (laboratorio !== undefined) labs.set(dentistaId, laboratorio)
  const labDentista = labs.get(dentistaId) ?? 0

  const marco = resolverMarco(dentistas)
  const joseMoises = resolverJoseMoises(dentistas)
  const raissa = resolverRaissa(dentistas)
  const rateioAgregado = calcularRateioAgregado(dentistas, lancamentos, labs)

  if (!dentista.participa_despesas_comuns) {
    return { tipo: 'branchA', dentista, ...calcularBranchA(dentistaId, lancamentos, labDentista) }
  }

  if (marco && dentista.id === marco.id) {
    return { tipo: 'marco', dentista, ...calcularMarcoRecebeOsDinheiros(dentistas, lancamentos, repasses, labs) }
  }

  if ((joseMoises && dentista.id === joseMoises.id) || (raissa && dentista.id === raissa.id)) {
    return {
      tipo: 'diagrama2',
      dentista,
      rateioAgregado,
      ...calcularDiagrama2(dentista, marco?.id, lancamentos, rateioAgregado, labDentista, repasses),
    }
  }

  return {
    tipo: 'diagrama3',
    dentista,
    rateioAgregado,
    ...calcularDiagrama3(dentista, marco?.id, lancamentos, repasses, rateioAgregado.valorPorParticipante, labDentista),
  }
}

// ── Persistência do fechamento (trava mensal) ──
// Guarda um snapshot do resultado calculado no momento do fechamento, pra
// que reabrir o mês pra edição não mude o que já foi mostrado ao dentista.
export type FechamentoRegistro = {
  id: string
  dentistaId: string
  ano: number
  mes: number
  status: 'fechado' | 'reaberto'
  resultado: FechamentoMensalResultado
  fechadoEm: string
  fechadoPor: string | null
  reabertoEm: string | null
  reabertoPor: string | null
}

function fechamentos(db: SupabaseClient) { return db.from('fechamentos_mensais') }

export async function buscarFechamento(db: SupabaseClient, dentistaId: string, mes: number, ano: number): Promise<FechamentoRegistro | null> {
  const { data, error } = await fechamentos(db)
    .select('id, dentista_id, ano, mes, status, resultado, fechado_em, fechado_por, reaberto_em, reaberto_por')
    .eq('dentista_id', dentistaId).eq('ano', ano).eq('mes', mes)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  return {
    id: data.id,
    dentistaId: data.dentista_id,
    ano: data.ano,
    mes: data.mes,
    status: data.status,
    resultado: data.resultado,
    fechadoEm: data.fechado_em,
    fechadoPor: data.fechado_por,
    reabertoEm: data.reaberto_em,
    reabertoPor: data.reaberto_por,
  }
}

export async function fecharMes(
  db: SupabaseClient, dentistaId: string, mes: number, ano: number,
  resultado: FechamentoMensalResultado, fechadoPor: string,
): Promise<void> {
  const { error } = await fechamentos(db)
    .upsert({
      dentista_id: dentistaId, ano, mes,
      status: 'fechado', resultado,
      fechado_em: new Date().toISOString(), fechado_por: fechadoPor,
      reaberto_em: null, reaberto_por: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'dentista_id,ano,mes' })
  if (error) throw new Error(error.message)
}

export async function reabrirMes(db: SupabaseClient, id: string, reabertoPor: string): Promise<void> {
  const { error } = await fechamentos(db)
    .update({
      status: 'reaberto',
      reaberto_em: new Date().toISOString(), reaberto_por: reabertoPor,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
  if (error) throw new Error(error.message)
}
