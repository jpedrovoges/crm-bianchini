'use server'

import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { exigirSessao, executar, checar, EQUIPE, GESTAO } from '@/lib/server/sessao'

// Cadastros: pacientes, fornecedores (destinatarios tipo 'empresa') e
// dentistas. Perfis iguais aos do menu/proxy: pacientes e fornecedores para
// toda a equipe; dentistas só gestão.

const db = () => getSupabaseAdmin()

function texto(v: unknown, max = 500): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}
function idValido(v: unknown): string {
  if (typeof v !== 'string' || !/^[0-9a-f-]{36}$/i.test(v)) throw new Error('Identificador inválido.')
  return v
}

// ── Pacientes ──

export type Paciente = {
  id: string
  nome: string
  telefone: string
  email: string
  cpf: string
  data_nascimento: string
  observacoes: string
  cep: string
  endereco: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  estado: string
}
export type PacienteDados = Omit<Paciente, 'id'>

const CAMPOS_PACIENTE = [
  'nome', 'telefone', 'email', 'cpf', 'data_nascimento', 'observacoes',
  'cep', 'endereco', 'numero', 'complemento', 'bairro', 'cidade', 'estado',
] as const

// Só os campos conhecidos, como texto; data vazia vira null (coluna date).
function limparPaciente(d: PacienteDados) {
  const out: Record<string, string | null> = {}
  for (const c of CAMPOS_PACIENTE) out[c] = texto(d?.[c], c === 'observacoes' ? 5000 : 500)
  if (!out.nome) throw new Error('Informe o nome do paciente.')
  if (!out.data_nascimento) out.data_nascimento = null
  return out
}

export async function listarPacientes() {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    return checar(await db().from('pacientes').select('*').order('nome')) as Paciente[]
  })
}

export async function salvarPaciente(id: string | null, dados: PacienteDados) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const payload = limparPaciente(dados)
    const q = id
      ? db().from('pacientes').update(payload).eq('id', idValido(id))
      : db().from('pacientes').insert(payload)
    return checar(await q.select('*').single()) as Paciente
  })
}

export async function removerPaciente(id: string) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    checar(await db().from('pacientes').delete().eq('id', idValido(id)))
    return null
  })
}

// ── Fornecedores ──

export type Fornecedor = { id: string; nome: string; ativo: boolean }

export async function listarFornecedores() {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    return checar(await db().from('destinatarios').select('id, nome, ativo').eq('tipo', 'empresa').order('nome')) as Fornecedor[]
  })
}

export async function salvarFornecedor(id: string | null, nome: string) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    const n = texto(nome, 200)
    if (!n) throw new Error('Informe o nome.')
    const q = id
      ? db().from('destinatarios').update({ nome: n }).eq('id', idValido(id)).eq('tipo', 'empresa')
      : db().from('destinatarios').insert({ nome: n, tipo: 'empresa' })
    return checar(await q.select('id, nome, ativo').single()) as Fornecedor
  })
}

export async function definirFornecedorAtivo(id: string, ativo: boolean) {
  return executar(async () => {
    await exigirSessao(EQUIPE)
    checar(await db().from('destinatarios').update({ ativo: !!ativo }).eq('id', idValido(id)).eq('tipo', 'empresa'))
    return null
  })
}

// ── Dentistas ──

export type Dentista = { id: string; nome: string; ativo: boolean }

export async function listarDentistasCadastro() {
  return executar(async () => {
    await exigirSessao(GESTAO)
    return checar(await db().from('dentistas').select('id, nome, ativo').order('nome')) as Dentista[]
  })
}

export async function salvarDentista(id: string | null, nome: string) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    const n = texto(nome, 200)
    if (!n) throw new Error('Informe o nome.')
    const q = id
      ? db().from('dentistas').update({ nome: n }).eq('id', idValido(id))
      : db().from('dentistas').insert({ nome: n })
    return checar(await q.select('id, nome, ativo').single()) as Dentista
  })
}

export async function definirDentistaAtivo(id: string, ativo: boolean) {
  return executar(async () => {
    await exigirSessao(GESTAO)
    checar(await db().from('dentistas').update({ ativo: !!ativo }).eq('id', idValido(id)))
    return null
  })
}
