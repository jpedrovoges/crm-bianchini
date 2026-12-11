'use server'

import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { exigirSessao, executar, checar, GESTAO, SemPermissao } from '@/lib/server/sessao'
import * as v from '@/lib/server/validar'
import { buscarTodos } from '@/lib/celos'
import { IMPOSTO_NF_PCT } from '@/lib/financeiro'
import {
  calcularFechamentoMensal, buscarFechamento, fecharMes, reabrirMes,
  dataEfetiva, resolverMarco, descricaoComissaoCelos, type DentistaRow,
} from '@/lib/fechamentoMensal'
import { atualizarValorLancamento } from '@/lib/lancamentoValor'

// Página financeira de um dentista e o fechamento do mês. Leitura: gestão
// vê qualquer dentista; o próprio dentista só a SUA página (conferido aqui,
// no servidor — não basta a URL). Gravação: só gestão (valor: só admin).

const db = () => getSupabaseAdmin()
type Erro = { message: string } | null

async function exigirLeituraDentista(dentistaId: unknown) {
  const id = v.uuid(dentistaId)
  const s = await exigirSessao(['admin', 'gestor', 'dentista'])
  if (s.role === 'dentista' && s.dentistaId !== id) throw new SemPermissao()
  return { sessao: s, id }
}

function noPeriodo<T extends { data: string; forma: string; data_efetiva?: string | null }>(l: T[], inicio: string, fim: string) {
  return l.filter(x => { const ef = dataEfetiva(x); return ef >= inicio && ef <= fim })
}
function addDias(dataISO: string, dias: number) {
  const [a, m, d] = dataISO.split('-').map(Number)
  const dt = new Date(a, m - 1, d + dias)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}
function numerar<T extends { valor: number }>(l: T[]): T[] {
  return l.map(x => ({ ...x, valor: Number(x.valor) }))
}

// ── Leitura ──

// Nome e pagamentos em actions separadas: uma falha nos pagamentos não pode
// deixar a página sem o nome do dentista no cabeçalho.
export async function nomeDentista(dentistaId: string) {
  return executar(async () => {
    const { id } = await exigirLeituraDentista(dentistaId)
    const dent = checar(await db().from('dentistas').select('nome').eq('id', id).maybeSingle()) as { nome: string } | null
    return dent?.nome ?? null
  })
}

export async function pagamentosDentista(dentistaId: string) {
  return executar(async () => {
    const { id } = await exigirLeituraDentista(dentistaId)
    const pag = await db().from('pagamentos_dentistas').select('*').eq('dentista_id', id).order('data', { ascending: false })
    return numerar(checar(pag) as { id: string; dentista_id: string; valor: number; data: string; forma: string; descricao: string | null; created_at: string }[])
  })
}

// Lançamentos do dentista que caem no período pela data efetiva (cartão de
// crédito cai ~30 dias depois), então a busca começa ~2 meses antes.
export async function lancamentosDentista(dentistaId: string, inicio: string, fim: string) {
  return executar(async () => {
    const { id } = await exigirLeituraDentista(dentistaId)
    const ini = v.dataISO(inicio), f = v.dataISO(fim)
    type L = { valor: number; data: string; forma: string; data_efetiva: string | null } & Record<string, unknown>
    const linhas = await buscarTodos<L>((de, ate) => db().from('lancamentos').select('*, pacientes(nome)')
      .eq('dentista_id', id).gte('data', addDias(ini, -62)).lte('data', f)
      .order('data', { ascending: false }).order('created_at', { ascending: false }).order('id')
      .range(de, ate) as unknown as PromiseLike<{ data: L[] | null; error: Erro }>)
    return numerar(noPeriodo(linhas, ini, f))
  })
}

// Repasses saindo dos lançamentos deste dentista (em lotes, pra não estourar
// o tamanho da URL com muitos ids).
export async function repassesDosLancamentos(dentistaId: string, lancamentoIds: string[]) {
  return executar(async () => {
    const { id } = await exigirLeituraDentista(dentistaId)
    const ids = v.uuids(lancamentoIds)
    const out: { id: string; lancamento_id: string; dentista_destino_id: string; percentual: number; valor: number }[] = []
    for (let i = 0; i < ids.length; i += 150) {
      const lote = checar(await db().from('repasses').select('id, lancamento_id, dentista_destino_id, percentual, valor')
        .eq('dentista_origem_id', id).in('lancamento_id', ids.slice(i, i + 150))) as typeof out
      out.push(...lote.map(r => ({ ...r, valor: Number(r.valor), percentual: Number(r.percentual) })))
    }
    return out
  })
}

export async function repassesRecebidos(dentistaId: string, inicio: string, fim: string) {
  return executar(async () => {
    const { id } = await exigirLeituraDentista(dentistaId)
    const ini = v.dataISO(inicio), f = v.dataISO(fim)
    type R = {
      id: string; lancamento_id: string; dentista_origem_id: string; percentual: number; valor: number
      lancamento: { data: string; descricao: string; forma: string; data_efetiva: string | null } | null
      origem: { nome: string } | null
    }
    const linhas = checar(await db().from('repasses')
      .select('id, lancamento_id, dentista_origem_id, percentual, valor, lancamento:lancamentos!lancamento_id(data, descricao, forma, data_efetiva), origem:dentistas!dentista_origem_id(nome)')
      .eq('dentista_destino_id', id)) as unknown as R[]
    return linhas
      .filter(r => {
        if (!r.lancamento?.data || !r.lancamento?.forma) return false
        const ef = dataEfetiva(r.lancamento)
        return ef >= ini && ef <= f
      })
      .map(r => ({ ...r, valor: Number(r.valor), percentual: Number(r.percentual) }))
  })
}

export async function despesasDoResponsavel(dentistaId: string, inicio: string, fim: string) {
  return executar(async () => {
    const { id } = await exigirLeituraDentista(dentistaId)
    const ini = v.dataISO(inicio), f = v.dataISO(fim)
    const linhas = checar(await db().from('lancamentos').select('id, data, descricao, valor, forma, data_efetiva')
      .eq('dentista_responsavel_id', id).eq('tipo', 'despesa')
      .gte('data', addDias(ini, -62)).lte('data', f).order('data', { ascending: false })) as
      { id: string; data: string; descricao: string; valor: number; forma: string; data_efetiva: string | null }[]
    return numerar(noPeriodo(linhas, ini, f))
  })
}

export async function fechamentoRegistrado(dentistaId: string, mes: number, ano: number) {
  return executar(async () => {
    const { id } = await exigirLeituraDentista(dentistaId)
    return buscarFechamento(db(), id, v.inteiro(mes, 0, 11), v.inteiro(ano, 2000, 2100))
  })
}

// Cálculo ao vivo do fechamento. Lê lançamentos de todos os dentistas (o
// rateio depende deles), mas só o resultado deste dentista volta.
export async function calcularFechamento(dentistaId: string, mes: number, ano: number, laboratorio?: number) {
  return executar(async () => {
    const { sessao, id } = await exigirLeituraDentista(dentistaId)
    const lab = laboratorio === undefined || laboratorio === null ? undefined : v.valorMonetario(laboratorio)
    // O dentista vê o cálculo com o laboratório gravado; simular outro valor é da gestão.
    return calcularFechamentoMensal(db(), id, v.inteiro(mes, 0, 11), v.inteiro(ano, 2000, 2100), sessao.role === 'dentista' ? undefined : lab)
  })
}

// ── Fechamento (gestão) ──

// Recalcula no servidor na hora de gravar — não confia num resultado vindo
// do navegador.
export async function fecharMesDentista(dentistaId: string, mes: number, ano: number, laboratorio?: number) {
  return executar(async () => {
    const s = await exigirSessao(GESTAO)
    const id = v.uuid(dentistaId), m = v.inteiro(mes, 0, 11), a = v.inteiro(ano, 2000, 2100)
    const lab = laboratorio === undefined || laboratorio === null ? undefined : v.valorMonetario(laboratorio)
    const resultado = await calcularFechamentoMensal(db(), id, m, a, lab)
    await fecharMes(db(), id, m, a, resultado, s.username)
    return null
  })
}

export async function reabrirMesDentista(fechamentoId: string) {
  return executar(async () => {
    const s = await exigirSessao(GESTAO)
    await reabrirMes(db(), v.uuid(fechamentoId), s.username)
    return null
  })
}

// ── Gravações da página do dentista (gestão) ──

export async function salvarDespesaResponsavel(id: string, dados: { descricao: string; valor: number; data: string }) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const descricao = v.texto(dados?.descricao, 300)
    if (!descricao) throw new Error('Informe a descrição.')
    const valor = v.valorMonetario(dados?.valor)
    if (valor <= 0) throw new Error('Informe um valor maior que zero.')
    checar(await db().from('lancamentos').update({ descricao, valor, data: v.dataISO(dados?.data) })
      .eq('id', v.uuid(id)).eq('tipo', 'despesa').not('dentista_responsavel_id', 'is', null))
    return null
  })
}

export async function excluirLancamentosDentista(ids: string[]) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const lista = v.uuids(ids, 1000)
    if (lista.length) checar(await db().from('lancamentos').delete().in('id', lista))
    return null
  })
}

// Valor de lançamento já feito: só admin. Atualiza parcelas-irmãs e repasses.
export async function salvarValorLancamento(id: string, valor: number) {
  return executar(async () => {
    await exigirSessao(['admin'])
    const val = v.valorMonetario(valor)
    if (val <= 0) throw new Error('Informe um valor maior que zero.')
    const l = checar(await db().from('lancamentos')
      .select('id, tipo, descricao, forma, dentista_id, paciente_id, destinatario_id, dentista_responsavel_id')
      .eq('id', v.uuid(id)).maybeSingle()) as Parameters<typeof atualizarValorLancamento>[1] | null
    if (!l) throw new Error('Lançamento não encontrado.')
    await atualizarValorLancamento(db(), l, val)
    return null
  })
}

export async function salvarPagamentoDentista(dentistaId: string, dados: { valor: number; forma: string; descricao: string; data: string }) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const valor = v.valorMonetario(dados?.valor)
    if (valor <= 0) throw new Error('Informe um valor maior que zero.')
    const p = checar(await db().from('pagamentos_dentistas').insert({
      dentista_id: v.uuid(dentistaId), valor,
      forma: v.texto(dados?.forma, 60) || 'Pix',
      descricao: v.textoOuNull(dados?.descricao, 300),
      data: v.dataISO(dados?.data),
    }).select('*').single()) as { valor: number } & Record<string, unknown>
    return { ...p, valor: Number(p.valor) } as { id: string; dentista_id: string; valor: number; data: string; forma: string; descricao: string | null; created_at: string }
  })
}

export async function excluirPagamentoDentista(id: string) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    checar(await db().from('pagamentos_dentistas').delete().eq('id', v.uuid(id)))
    return null
  })
}

// Repasse: o valor em R$ sai do percentual sobre o lançamento (no Elo Saúde,
// já sem o imposto de NF) — calculado aqui, não aceito do navegador.
export async function adicionarRepasse(lancamentoId: string, destinoId: string, percentual: number) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const pct = v.numero(percentual, { min: 0.01, max: 100 })
    const l = checar(await db().from('lancamentos').select('id, valor, forma, dentista_id')
      .eq('id', v.uuid(lancamentoId)).maybeSingle()) as { id: string; valor: number; forma: string; dentista_id: string | null } | null
    if (!l || !l.dentista_id) throw new Error('Lançamento não encontrado.')
    const base = l.forma === 'Elo Saúde' ? Number(l.valor) * (1 - IMPOSTO_NF_PCT / 100) : Number(l.valor)
    const r = checar(await db().from('repasses').insert({
      lancamento_id: l.id, dentista_origem_id: l.dentista_id, dentista_destino_id: v.uuid(destinoId),
      percentual: pct, valor: Math.round(base * pct / 100 * 100) / 100,
    }).select('id, lancamento_id, dentista_destino_id, percentual, valor').single()) as
      { id: string; lancamento_id: string; dentista_destino_id: string; percentual: number; valor: number }
    return { ...r, valor: Number(r.valor), percentual: Number(r.percentual) }
  })
}

export async function removerRepasse(id: string) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    checar(await db().from('repasses').delete().eq('id', v.uuid(id)))
    return null
  })
}

// ── Importação da planilha de pagamento da Celos (gestão) ──
// Grava o líquido de cada guia pro dentista e um lançamento acumulado da
// comissão pro Marco ("Comissão Celos - <nome>"). Valores recalculados aqui.
export async function importarPagamentoCelos(
  dentistaId: string, linhas: { paciente_nome: string; guia: string; valor_bruto: number }[], pctDesconto: number, dataImportacao: string,
) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const id = v.uuid(dentistaId)
    if (!Array.isArray(linhas) || linhas.length === 0 || linhas.length > 2000) throw new Error('Planilha sem linhas válidas.')
    const desconto = v.numero(pctDesconto, { min: 0, max: 100 })
    const data = v.dataISO(dataImportacao)

    const dentistas = checar(await db().from('dentistas').select('id, nome, ativo, participa_despesas_comuns').eq('ativo', true)) as DentistaRow[]
    const dentista = dentistas.find(d => d.id === id)
    if (!dentista) throw new Error('Dentista não encontrado ou inativo.')
    const marco = resolverMarco(dentistas)

    const aposImposto = (bruto: number) => bruto * (1 - IMPOSTO_NF_PCT / 100)
    const itens = linhas.map(l => ({
      nome: v.texto(l?.paciente_nome, 200) || 'Paciente',
      guia: v.texto(l?.guia, 60),
      bruto: v.valorMonetario(l?.valor_bruto),
    }))
    checar(await db().from('lancamentos').insert(itens.map(l => ({
      tipo: 'receita', descricao: l.nome,
      valor: Math.round(aposImposto(l.bruto) * (1 - desconto / 100) * 100) / 100,
      forma: 'Convênio', data, dentista_id: id, categoria: 'procedimento',
      observacao: l.guia ? `Guia ${l.guia}` : null,
    }))))

    if (marco && desconto > 0) {
      const totalComissao = Math.round(itens.reduce((s, l) => s + aposImposto(l.bruto) * (desconto / 100), 0) * 100) / 100
      checar(await db().from('lancamentos').insert({
        tipo: 'receita', descricao: descricaoComissaoCelos(dentista.nome), valor: totalComissao,
        forma: 'Convênio', data, dentista_id: marco.id, comissao_origem_dentista_id: id,
        categoria: 'procedimento', observacao: null,
      }))
    }
    return { marcoNome: marco?.nome ?? null }
  })
}

// Nome do Marco (quem recebe a comissão Celos), pra prévia da importação.
export async function nomeRecebedorComissaoCelos() {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const dentistas = checar(await db().from('dentistas').select('id, nome, ativo, participa_despesas_comuns').eq('ativo', true)) as DentistaRow[]
    return resolverMarco(dentistas)?.nome ?? null
  })
}
