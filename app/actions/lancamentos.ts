'use server'

import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { exigirSessao, executar, checar, EQUIPE } from '@/lib/server/sessao'
import * as v from '@/lib/server/validar'
import { buscarTodos } from '@/lib/celos'
import { parseParcela, buscarIrmasParcela, recalcularRepasses } from '@/lib/lancamentoValor'

// Movimento Diário (recepção, gestor e admin): leitura e gravação de
// lançamentos, NF, data de referência e cadastro rápido de destinatário.

const db = () => getSupabaseAdmin()

const SELECT_LANC = '*, pacientes(nome), destinatarios(nome, tipo), dentistas!dentista_id(nome), dentistas_responsavel:dentistas!dentista_responsavel_id(nome)'

export type LancamentoMovimento = {
  id: string
  data: string
  tipo: 'receita' | 'despesa'
  descricao: string
  valor: number
  forma: string
  paciente_id: string | null
  pacientes: { nome: string } | null
  destinatario_id: string | null
  destinatarios: { nome: string; tipo: string } | null
  dentista_id: string | null
  dentistas: { nome: string } | null
  dentista_responsavel_id: string | null
  dentistas_responsavel: { nome: string } | null
  nota_fiscal: boolean
  numero_nf: string | null
  categoria: string | null
  observacao: string | null
  data_efetiva: string | null
  created_at: string
}

type Erro = { message: string } | null

export async function carregarBaseMovimento() {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const [pac, dest, dent] = await Promise.all([
      buscarTodos<{ id: string; nome: string }>((de, ate) => db().from('pacientes').select('id, nome').order('nome').order('id').range(de, ate)),
      db().from('destinatarios').select('id, nome, tipo').order('nome'),
      db().from('dentistas').select('id, nome').eq('ativo', true).order('nome'),
    ])
    return {
      pacientes: pac,
      destinatarios: checar(dest) as { id: string; nome: string; tipo: 'dentista' | 'empresa' }[],
      dentistas: checar(dent) as { id: string; nome: string }[],
    }
  })
}

export async function listarDiasComMovimento(inicio: string, fim: string) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const linhas = await buscarTodos<{ data: string }>((de, ate) => db().from('lancamentos').select('data')
      .gte('data', v.dataISO(inicio)).lte('data', v.dataISO(fim)).order('id').range(de, ate))
    return Array.from(new Set(linhas.map(l => l.data)))
  })
}

export async function listarLancamentosPeriodo(inicio: string, fim: string) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const linhas = await buscarTodos<LancamentoMovimento>((de, ate) => db().from('lancamentos').select(SELECT_LANC)
      .gte('data', v.dataISO(inicio)).lte('data', v.dataISO(fim))
      .order('data').order('created_at').order('id').range(de, ate) as unknown as PromiseLike<{ data: LancamentoMovimento[] | null; error: Erro }>)
    return linhas.map(l => ({ ...l, valor: Number(l.valor) }))
  })
}

export async function resumoAnualMovimento(ano: number) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const a = v.inteiro(ano, 2000, 2100)
    const linhas = await buscarTodos<{ data: string; tipo: 'receita' | 'despesa'; valor: number }>((de, ate) => db().from('lancamentos')
      .select('data, tipo, valor').gte('data', `${a}-01-01`).lte('data', `${a}-12-31`).order('id').range(de, ate))
    return linhas.map(l => ({ ...l, valor: Number(l.valor) }))
  })
}

async function buscarLancamento(id: string) {
  const l = checar(await db().from('lancamentos')
    .select('id, tipo, descricao, valor, forma, data, dentista_id, paciente_id, destinatario_id, dentista_responsavel_id')
    .eq('id', v.uuid(id)).maybeSingle())
  if (!l) throw new Error('Lançamento não encontrado.')
  return l as {
    id: string; tipo: string; descricao: string; valor: number; forma: string; data: string
    dentista_id: string | null; paciente_id: string | null; destinatario_id: string | null; dentista_responsavel_id: string | null
  }
}

// Venda parcelada: a NF é pelo valor total do procedimento.
export async function valorProcedimentoNF(id: string) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const l = await buscarLancamento(id)
    const p = parseParcela(l.descricao)
    if (!p) return Number(l.valor)
    const irmas = await buscarIrmasParcela(db(), l, p)
    return Number(l.valor) + irmas.reduce((s, c) => s + Number(c.valor), 0)
  })
}

// Grava o número da NF e replica pras parcelas-irmãs (a nota é uma só).
export async function salvarNumeroNF(id: string, numero: string | null) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const l = await buscarLancamento(id)
    const n = v.textoOuNull(numero, 60)
    checar(await db().from('lancamentos').update({ numero_nf: n }).eq('id', l.id))
    const p = parseParcela(l.descricao)
    const idsIrmaos = p ? (await buscarIrmasParcela(db(), l, p)).map(c => c.id as string) : []
    if (idsIrmaos.length) checar(await db().from('lancamentos').update({ numero_nf: n }).in('id', idsIrmaos))
    return [l.id, ...idsIrmaos]
  })
}

export async function definirDataEfetiva(id: string, data: string | null) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    checar(await db().from('lancamentos').update({ data_efetiva: v.dataISOOuNull(data) }).eq('id', v.uuid(id)))
    return null
  })
}

// Puxa o valor das parcelas futuras da mesma venda pra esta e apaga as demais.
export async function adiantarParcelas(id: string) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const l = await buscarLancamento(id)
    const p = parseParcela(l.descricao)
    if (l.tipo !== 'receita' || !l.dentista_id || !p || p.i >= p.n) throw new Error('Este lançamento não tem parcelas a adiantar.')

    let q = db().from('lancamentos').select('id, descricao, valor')
      .eq('tipo', 'receita').eq('dentista_id', l.dentista_id).gte('data', l.data)
    q = l.paciente_id ? q.eq('paciente_id', l.paciente_id) : q.is('paciente_id', null)
    const candidatos = checar(await q) as { id: string; descricao: string; valor: number }[]
    const futuras = candidatos.filter(c => {
      if (c.id === l.id) return false
      const pc = parseParcela(c.descricao)
      return !!pc && pc.base === p.base && pc.n === p.n && pc.i > p.i
    })
    const valor = Math.round((Number(l.valor) + futuras.reduce((s, c) => s + Number(c.valor), 0)) * 100) / 100
    const descricao = `${p.base} (adiantado)`
    if (futuras.length) checar(await db().from('lancamentos').delete().in('id', futuras.map(f => f.id)))
    checar(await db().from('lancamentos').update({ valor, descricao }).eq('id', l.id))
    return { valor, descricao }
  })
}

export async function criarLancamentos(lista: unknown[]) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    if (!Array.isArray(lista) || lista.length === 0 || lista.length > 60) throw new Error('Quantidade de lançamentos inválida.')
    const inserts = lista.map(l => v.lancamento(l, true))
    checar(await db().from('lancamentos').insert(inserts))
    return inserts.map(i => i.data as string)
  })
}

// Edita um lançamento; se for parcela, o valor novo vale pras parcelas-irmãs
// e os repasses (valor em R$ a partir do percentual) são recalculados.
export async function atualizarLancamento(id: string, dados: unknown) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const original = await buscarLancamento(id)
    const payload = v.lancamento(dados, false)
    checar(await db().from('lancamentos').update(payload).eq('id', original.id))

    const valor = payload.valor ?? Number(original.valor)
    const forma = payload.forma ?? original.forma
    const ids = [original.id]
    const p = parseParcela(original.descricao)
    if (p && payload.valor !== undefined) {
      const irmas = await buscarIrmasParcela(db(), original, p)
      if (irmas.length) {
        const idsIrmaos = irmas.map(c => c.id as string)
        checar(await db().from('lancamentos').update({ valor }).in('id', idsIrmaos))
        ids.push(...idsIrmaos)
      }
    }
    try {
      await recalcularRepasses(db(), ids, valor, forma)
    } catch (e) {
      throw new Error(`Lançamento salvo, mas falhou ao recalcular repasses: ${e instanceof Error ? e.message : ''}`)
    }
    return { ids, valor }
  })
}

export async function removerLancamentos(ids: string[]) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const lista = v.uuids(ids, 1000)
    if (lista.length) checar(await db().from('lancamentos').delete().in('id', lista))
    return null
  })
}

export async function criarDestinatario(nome: string, tipo: 'dentista' | 'empresa') {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const n = v.texto(nome, 200)
    if (!n) throw new Error('Informe o nome.')
    return checar(await db().from('destinatarios')
      .insert({ nome: n, tipo: v.umDe(tipo, ['dentista', 'empresa'] as const) })
      .select('id, nome, tipo').single()) as { id: string; nome: string; tipo: 'dentista' | 'empresa' }
  })
}
