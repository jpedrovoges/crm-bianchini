// Validação de entrada das Server Actions: tudo que vem do navegador é
// tratado como não confiável (pode ser forjado chamando a action direto).

export function uuid(v: unknown): string {
  if (typeof v !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
    throw new Error('Identificador inválido.')
  }
  return v
}
export function uuidOuNull(v: unknown): string | null {
  return v === null || v === undefined || v === '' ? null : uuid(v)
}
export function uuids(v: unknown, max = 5000): string[] {
  if (!Array.isArray(v) || v.length > max) throw new Error('Lista de identificadores inválida.')
  return v.map(uuid)
}

export function dataISO(v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
    throw new Error('Data inválida.')
  }
  return v
}
export function dataISOOuNull(v: unknown): string | null {
  return v === null || v === undefined || v === '' ? null : dataISO(v)
}

export function texto(v: unknown, max = 500): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}
export function textoOuNull(v: unknown, max = 500): string | null {
  return texto(v, max) || null
}

export function numero(v: unknown, { min = -Infinity, max = Infinity } = {}): number {
  const n = typeof v === 'string' ? Number(v) : v
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw new Error('Valor numérico inválido.')
  return n
}
export function valorMonetario(v: unknown): number {
  return Math.round(numero(v, { min: 0, max: 100_000_000 }) * 100) / 100
}
export function inteiro(v: unknown, min: number, max: number): number {
  const n = numero(v, { min, max })
  if (!Number.isInteger(n)) throw new Error('Valor inteiro inválido.')
  return n
}

export function umDe<T extends string>(v: unknown, opcoes: readonly T[]): T {
  if (typeof v !== 'string' || !opcoes.includes(v as T)) throw new Error('Opção inválida.')
  return v as T
}

// Campos que o app grava em `lancamentos`. Qualquer outro campo enviado é
// descartado; os presentes são validados pelo tipo da coluna.
export type LancamentoEntrada = {
  data?: string
  data_efetiva?: string | null
  tipo?: 'receita' | 'despesa'
  descricao?: string
  valor?: number
  forma?: string
  paciente_id?: string | null
  destinatario_id?: string | null
  dentista_id?: string | null
  dentista_responsavel_id?: string | null
  despesa_comum_id?: string | null
  comissao_origem_dentista_id?: string | null
  nota_fiscal?: boolean
  numero_nf?: string | null
  categoria?: 'venda' | 'procedimento' | null
  observacao?: string | null
}

export function lancamento(v: unknown, completo: boolean): LancamentoEntrada {
  if (!v || typeof v !== 'object') throw new Error('Lançamento inválido.')
  const e = v as Record<string, unknown>
  const out: LancamentoEntrada = {}
  const tem = (k: string) => k in e && e[k] !== undefined

  if (tem('data')) out.data = dataISO(e.data)
  if (tem('data_efetiva')) out.data_efetiva = dataISOOuNull(e.data_efetiva)
  if (tem('tipo')) out.tipo = umDe(e.tipo, ['receita', 'despesa'] as const)
  if (tem('descricao')) out.descricao = texto(e.descricao, 300)
  if (tem('valor')) out.valor = valorMonetario(e.valor)
  if (tem('forma')) out.forma = texto(e.forma, 60)
  for (const k of ['paciente_id', 'destinatario_id', 'dentista_id', 'dentista_responsavel_id', 'despesa_comum_id', 'comissao_origem_dentista_id'] as const) {
    if (tem(k)) out[k] = uuidOuNull(e[k])
  }
  if (tem('nota_fiscal')) out.nota_fiscal = e.nota_fiscal === true
  if (tem('numero_nf')) out.numero_nf = textoOuNull(e.numero_nf, 60)
  if (tem('categoria')) out.categoria = e.categoria === null ? null : umDe(e.categoria, ['venda', 'procedimento'] as const)
  if (tem('observacao')) out.observacao = textoOuNull(e.observacao, 1000)

  if (completo) {
    if (!out.data || !out.tipo || out.valor === undefined || !out.forma || !out.descricao) {
      throw new Error('Lançamento incompleto: data, tipo, descrição, valor e forma são obrigatórios.')
    }
  } else if ('descricao' in out && !out.descricao) {
    throw new Error('A descrição não pode ficar vazia.')
  }
  return out
}
