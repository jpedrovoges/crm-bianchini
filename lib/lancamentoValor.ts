import type { SupabaseClient } from '@supabase/supabase-js'
import { IMPOSTO_NF_PCT } from '@/lib/financeiro'

// Edição de valor de lançamento compartilhada entre o Movimento Diário e a
// página financeira do dentista, pra que as duas telas mantenham os mesmos
// dados derivados em dia: parcelas-irmãs e repasses (que guardam o valor em
// R$ calculado a partir do percentual).
//
// As funções que tocam o banco recebem o cliente (`db`) e só rodam no
// servidor, dentro de Server Actions que já checaram a sessão.

type LancamentoChave = {
  id: string
  tipo: string
  descricao: string
  dentista_id?: string | null
  paciente_id?: string | null
  destinatario_id?: string | null
  dentista_responsavel_id?: string | null
}

export function parseParcela(descricao: string): { base: string; i: number; n: number } | null {
  const m = descricao.match(/^(.*) \((\d+)\/(\d+)\)$/)
  if (!m) return null
  return { base: m[1], i: parseInt(m[2], 10), n: parseInt(m[3], 10) }
}

// Busca os lançamentos-irmãos de uma parcela (mesma venda/despesa: mesmo
// tipo, paciente/dentista/destinatário e descrição-base "(i/N)").
export async function buscarIrmasParcela(db: SupabaseClient, l: LancamentoChave, p: { base: string; i: number; n: number }) {
  let query = db.from('lancamentos').select('id, descricao, valor').eq('tipo', l.tipo)
  query = l.dentista_id ? query.eq('dentista_id', l.dentista_id) : query.is('dentista_id', null)
  query = l.paciente_id ? query.eq('paciente_id', l.paciente_id) : query.is('paciente_id', null)
  query = l.dentista_responsavel_id ? query.eq('dentista_responsavel_id', l.dentista_responsavel_id) : query.is('dentista_responsavel_id', null)
  query = l.destinatario_id ? query.eq('destinatario_id', l.destinatario_id) : query.is('destinatario_id', null)
  const { data: candidatos } = await query
  return (candidatos ?? []).filter(c => {
    if (c.id === l.id) return false
    const pc = parseParcela(c.descricao)
    return !!pc && pc.base === p.base && pc.n === p.n
  })
}

// Base do repasse: no "Elo Saúde" a clínica recebe o bruto, mas o repasse
// sai já com o imposto de NF descontado (mesma regra da página do dentista).
export function baseRepasse(l: { valor: number; forma: string }) {
  return l.forma === 'Elo Saúde' ? l.valor * (1 - IMPOSTO_NF_PCT / 100) : l.valor
}

// Recalcula o valor (R$) dos repasses dos lançamentos a partir do percentual
// gravado, depois que o valor ou a forma do lançamento mudou.
export async function recalcularRepasses(db: SupabaseClient, lancamentoIds: string[], valor: number, forma: string) {
  if (lancamentoIds.length === 0) return
  const { data, error } = await db.from('repasses').select('id, percentual').in('lancamento_id', lancamentoIds)
  if (error) throw new Error(error.message)
  const base = baseRepasse({ valor, forma })
  for (const r of data ?? []) {
    const novo = Math.round(base * Number(r.percentual) / 100 * 100) / 100
    const { error: errUp } = await db.from('repasses').update({ valor: novo }).eq('id', r.id)
    if (errUp) throw new Error(errUp.message)
  }
}

// Troca o valor de um lançamento (e das parcelas-irmãs, se for parcelado:
// o valor corrigido vale pra todas, mesma regra do Movimento Diário) e
// recalcula os repasses. Devolve os ids alterados.
export async function atualizarValorLancamento(db: SupabaseClient, l: LancamentoChave & { forma: string }, valor: number): Promise<string[]> {
  const { error } = await db.from('lancamentos').update({ valor }).eq('id', l.id)
  if (error) throw new Error(error.message)
  const ids = [l.id]
  const p = parseParcela(l.descricao)
  if (p) {
    const irmas = await buscarIrmasParcela(db, l, p)
    if (irmas.length) {
      const idsIrmas = irmas.map(c => c.id as string)
      const { error: errIrmas } = await db.from('lancamentos').update({ valor }).in('id', idsIrmas)
      if (errIrmas) throw new Error(errIrmas.message)
      ids.push(...idsIrmas)
    }
  }
  await recalcularRepasses(db, ids, valor, l.forma)
  return ids
}
