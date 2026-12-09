// Tipos e helpers compartilhados pelas abas do Financeiro.

export const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']

export type Lancamento = {
  id: string
  data: string
  tipo: 'receita' | 'despesa'
  descricao: string
  valor: number
  forma: string
  nota_fiscal: boolean
  numero_nf: string | null
  paciente_id: string | null
  pacientes: { nome: string } | null
  destinatarios: { nome: string; tipo: string } | null
  categoria: string | null
  observacao: string | null
  dentista_id: string | null
  dentistas: { nome: string } | null
  dentista_responsavel_id?: string | null
  dentistas_responsavel?: { nome: string } | null
  created_at: string
}

// Venda parcelada: só a 1ª parcela carrega nota_fiscal=true; a NF é pelo
// valor total do procedimento, não pela parcela isolada. As parcelas-irmãs
// são achadas no servidor pelo `created_at` (ver app/actions/financeiro.ts).
export type NfItem = Lancamento & { valorTotal: number; idsIrmaos: string[] }

export type PacienteFicha = {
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

export function fmt(v: number) {
  return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function toISO(ano: number, mes: number, dia: number) {
  return `${ano}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`
}

const AVATARES_D = [
  'bg-cyan-950/60 text-cyan-400','bg-violet-950/60 text-violet-400',
  'bg-teal-950/60 text-teal-400','bg-indigo-950/60 text-indigo-400',
  'bg-sky-950/60 text-sky-400',
]
export function corAvatarD(nome: string) { return AVATARES_D[nome.charCodeAt(0) % AVATARES_D.length] }
export function iniciaisD(nome: string) {
  const p = nome.trim().split(' ')
  return p.length === 1 ? p[0][0].toUpperCase() : (p[0][0] + p[p.length - 1][0]).toUpperCase()
}

export const FORMAS = ['Pix', 'Dinheiro', 'Cartão Crédito', 'Cartão Débito', 'Convênio', 'Boleto']

export const BASE = '/dashboard/financeiro'

// Ordem das abas na barra. `gestao`: só admin/gestor (a recepção vê apenas
// NF a Fazer). A permissão real é checada no page.tsx de cada rota e nas
// Server Actions; aqui é só o que aparece na barra.
export const ABAS = [
  { slug: 'lancamentos',   label: 'Lançamentos',   gestao: true  },
  { slug: 'rateio',        label: 'Rateio',        gestao: true  },
  { slug: 'dentistas',     label: 'Dentistas',     gestao: true  },
  { slug: 'nf-a-fazer',    label: 'NF a Fazer',    gestao: false },
  { slug: 'notas-fiscais', label: 'Notas Fiscais', gestao: true  },
] as const
