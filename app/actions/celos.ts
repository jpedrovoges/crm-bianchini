'use server'

import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { exigirSessao, executar, checar, EQUIPE, GESTAO } from '@/lib/server/sessao'
import * as v from '@/lib/server/validar'
import { buscarTodos, type GuiaCelos } from '@/lib/celos'

// Plano Celos: equipe lança/edita; dentista só lê as PRÓPRIAS guias — o
// filtro é imposto aqui pelo dentistaId da sessão, ignorando o que vier do
// navegador.

const db = () => getSupabaseAdmin()

export async function listarDentistasCelos() {
  return executar(async () => {
    const s = await exigirSessao()
    let q = db().from('dentistas').select('id, nome').order('nome')
    q = s.role === 'dentista' ? q.eq('id', s.dentistaId ?? '00000000-0000-0000-0000-000000000000') : q.eq('ativo', true)
    return checar(await q) as { id: string; nome: string }[]
  })
}

export async function listarGuiasCelos(inicio: string, fim: string, dentistaId: string | 'todos') {
  return executar(async () => {
    const s = await exigirSessao([...EQUIPE, 'dentista'])
    const filtro = s.role === 'dentista'
      ? v.uuid(s.dentistaId)
      : dentistaId === 'todos' ? null : v.uuid(dentistaId)
    const guias = await buscarTodos<GuiaCelos>((de, ate) => {
      let q = db().from('guias_celos').select('*')
        .gte('data_conferencia', v.dataISO(inicio)).lte('data_conferencia', v.dataISO(fim))
      if (filtro) q = q.eq('dentista_id', filtro)
      return q.order('data_conferencia', { ascending: false }).order('created_at', { ascending: false }).order('id').range(de, ate)
    })
    return guias.map(g => ({ ...g, valor: Number(g.valor) }))
  })
}

function payloadGuia(d: unknown) {
  const e = (d ?? {}) as Record<string, unknown>
  const paciente_nome = v.texto(e.paciente_nome, 200).replace(/\s+/g, ' ').toUpperCase()
  if (!paciente_nome) throw new Error('Informe o paciente.')
  const valor = v.valorMonetario(e.valor)
  if (valor <= 0) throw new Error('Informe um valor maior que zero.')
  return {
    dentista_id: v.uuid(e.dentista_id),
    paciente_nome,
    numero_guia: v.textoOuNull(e.numero_guia, 60),
    valor,
    data_conferencia: v.dataISO(e.data_conferencia),
  }
}

function erroGuia(e: unknown): never {
  if ((e as { code?: string })?.code === '23505') throw new Error('Já existe uma guia lançada com esse número.')
  throw e
}

export async function salvarGuiaCelos(id: string | null, dados: unknown) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const payload = payloadGuia(dados)
    try {
      const q = id ? db().from('guias_celos').update(payload).eq('id', v.uuid(id)) : db().from('guias_celos').insert(payload)
      checar(await q)
    } catch (e) { erroGuia(e) }
    return null
  })
}

export async function excluirGuiaCelos(id: string) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    checar(await db().from('guias_celos').delete().eq('id', v.uuid(id)))
    return null
  })
}

// Importação da planilha antiga: ignora guias com número já lançado.
export async function importarGuiasCelos(guias: unknown[]) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    if (!Array.isArray(guias) || guias.length === 0 || guias.length > 20000) throw new Error('Nenhuma guia para importar.')
    const itens = guias.map(payloadGuia)
    const existentes = new Set((await buscarTodos<{ numero_guia: string | null }>((de, ate) =>
      db().from('guias_celos').select('numero_guia').not('numero_guia', 'is', null).order('id').range(de, ate)))
      .map(g => g.numero_guia))
    let duplicadas = 0
    const inserts = itens.filter(g => {
      if (!g.numero_guia) return true
      if (existentes.has(g.numero_guia)) { duplicadas++; return false }
      existentes.add(g.numero_guia)
      return true
    })
    for (let i = 0; i < inserts.length; i += 500) {
      const { error } = await db().from('guias_celos').insert(inserts.slice(i, i + 500))
      if (error) throw new Error(`${error.message} (${i} de ${inserts.length} guias já gravadas)`)
    }
    return { importadas: inserts.length, duplicadas }
  })
}
