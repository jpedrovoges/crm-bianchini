// Previsão Celos: guias conferidas agrupadas em lotes mensais. A Celos fecha
// o lote por volta do dia 10 — guia conferida até o dia 10 entra no lote
// daquele mês; do dia 11 em diante, no lote do mês seguinte (mesmos blocos
// da antiga planilha "Fichas Celos").
export const DIA_CORTE_CELOS = 10

export type GuiaCelos = {
  id: string
  dentista_id: string
  paciente_nome: string
  numero_guia: string | null
  valor: number
  data_conferencia: string
  created_at: string
}

function iso(ano: number, mes: number, dia: number) {
  const d = new Date(ano, mes, dia)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Lote (ano, mês 0-11) em que cai uma data de conferência YYYY-MM-DD.
export function loteDe(data: string): { ano: number; mes: number } {
  const [a, m, d] = data.split('-').map(Number)
  if (d <= DIA_CORTE_CELOS) return { ano: a, mes: m - 1 }
  return m === 12 ? { ano: a + 1, mes: 0 } : { ano: a, mes: m }
}

// Intervalo de datas de conferência (inclusive) de um lote.
export function intervaloLote(ano: number, mes: number): { inicio: string; fim: string } {
  return { inicio: iso(ano, mes - 1, DIA_CORTE_CELOS + 1), fim: iso(ano, mes, DIA_CORTE_CELOS) }
}

// O PostgREST do Supabase devolve no máximo 1000 linhas por requisição:
// busca em páginas até acabar.
export async function buscarTodos<T>(
  pagina: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const TAM = 1000
  const todos: T[] = []
  for (let de = 0; ; de += TAM) {
    const { data, error } = await pagina(de, de + TAM - 1)
    if (error) throw new Error(error.message)
    todos.push(...(data ?? []))
    if (!data || data.length < TAM) return todos
  }
}

// Aceita "1.234,56", "1234,56" e "1234.56".
export function parseValor(s: string): number {
  const t = s.trim().replace(/[R$\s]/g, '')
  if (!t) return NaN
  const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
  return Number(n)
}

export function normalizarNome(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

// ── Importação da planilha antiga ("Fichas Celos 2026.xlsx") ──
// Uma aba por dentista; blocos com cabeçalho "Paciente | Guia (Nº) | Valor |
// Data de Conferência" e uma linha de soma no fim de cada bloco.

export type LinhaImportada = { paciente_nome: string; numero_guia: string | null; valor: number; data_conferencia: string }
export type AbaImportada = { aba: string; linhas: LinhaImportada[]; ignoradas: number }

type ParseDataCode = (v: number) => { y: number; m: number; d: number } | null

// Algumas datas foram digitadas como texto com erro ("0805/2026", "20/082031",
// "1206/2026"): pega dia e mês dos 4 primeiros dígitos e o ano da linha
// anterior (o autopreenchimento do Excel incrementou o ano nessas). Sem
// data aproveitável, usa a da linha anterior do mesmo bloco.
function lerData(v: unknown, anterior: string | null, parseCode: ParseDataCode): string | null {
  if (typeof v === 'number' && v > 1000) {
    const c = parseCode(v)
    if (c) return `${c.y}-${String(c.m).padStart(2, '0')}-${String(c.d).padStart(2, '0')}`
  }
  if (typeof v === 'string') {
    const dig = v.replace(/\D/g, '')
    if (dig.length >= 4) {
      const dia = Number(dig.slice(0, 2)), mes = Number(dig.slice(2, 4))
      const ano = anterior ? Number(anterior.slice(0, 4)) : new Date().getFullYear()
      if (dia >= 1 && dia <= 31 && mes >= 1 && mes <= 12) {
        return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`
      }
    }
  }
  return anterior
}

export function lerAbaFichas(aba: string, rows: unknown[][], parseCode: ParseDataCode): AbaImportada {
  const linhas: LinhaImportada[] = []
  let ignoradas = 0
  let anterior: string | null = null
  for (const r of rows) {
    const nome = typeof r[0] === 'string' ? r[0].replace(/\s+/g, ' ').trim() : ''
    if (!nome || normalizarNome(nome) === 'paciente') continue
    const valor = typeof r[2] === 'number' ? r[2] : parseValor(String(r[2] ?? ''))
    if (!(valor > 0)) { ignoradas++; continue }
    const data = lerData(r[3], anterior, parseCode)
    if (!data) { ignoradas++; continue }
    anterior = data
    const g = r[1]
    const numero_guia = typeof g === 'number' ? String(Math.round(g)) : (String(g ?? '').trim() || null)
    linhas.push({ paciente_nome: nome, numero_guia, valor: Math.round(valor * 100) / 100, data_conferencia: data })
  }
  return { aba, linhas, ignoradas }
}
