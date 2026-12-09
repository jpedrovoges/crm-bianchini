'use client'

import { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { useSession } from '@/app/dashboard/SessionProvider'
import { IMPOSTO_NF_PCT } from '@/lib/financeiro'
import {
  type GuiaCelos, type AbaImportada,
  loteDe, intervaloLote, buscarTodos, parseValor, normalizarNome, lerAbaFichas, DIA_CORTE_CELOS,
} from '@/lib/celos'
import BarrasMensais from '@/components/BarrasMensais'

const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']

type Dentista = { id: string; nome: string }

function fmt(v: number) {
  return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function hojeISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function dataBR(iso: string) {
  return iso.split('-').reverse().join('/')
}

const formVazio = { data_conferencia: '', dentista_id: '', paciente_nome: '', numero_guia: '', valor: '' }

type AbaPreview = AbaImportada & { dentista_id: string }

export default function CelosPage() {
  const session = useSession()
  const souDentista = session?.role === 'dentista'
  const podeEditar  = !souDentista
  const podeImportar = session?.role === 'admin' || session?.role === 'gestor'

  const loteAtual = loteDe(hojeISO())
  const [ano, setAno] = useState(loteAtual.ano)
  const [mes, setMes] = useState(loteAtual.mes)

  const [dentistas, setDentistas] = useState<Dentista[]>([])
  const [filtro, setFiltro] = useState<string>('todos')
  const dentistaEfetivo = souDentista ? (session?.dentistaId ?? '') : filtro

  // Recarrega quando ano/filtro mudam ou depois de salvar (versao++).
  const [versao, setVersao] = useState(0)
  const chave = `${ano}|${dentistaEfetivo}|${versao}`
  const [dados, setDados] = useState<{ chave: string; guias: GuiaCelos[]; erro: string | null }>({ chave: '', guias: [], erro: null })
  const carregando = dados.chave !== chave

  const [modal, setModal] = useState(false)
  const [editando, setEditando] = useState<GuiaCelos | null>(null)
  const [form, setForm] = useState(formVazio)
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)

  const [importAbas, setImportAbas] = useState<AbaPreview[] | null>(null)
  const [importando, setImportando] = useState(false)
  const [importMsg, setImportMsg] = useState<string | null>(null)

  useEffect(() => {
    let q = supabase.from('dentistas').select('id, nome').order('nome')
    q = souDentista && session?.dentistaId ? q.eq('id', session.dentistaId) : q.eq('ativo', true)
    q.then(({ data }) => { if (data) setDentistas(data) })
  }, [souDentista, session?.dentistaId])

  useEffect(() => {
    let cancelado = false
    const inicio = intervaloLote(ano, 0).inicio
    const fim = intervaloLote(ano, 11).fim
    buscarTodos<GuiaCelos>((de, ate) => {
      let q = supabase.from('guias_celos').select('*')
        .gte('data_conferencia', inicio).lte('data_conferencia', fim)
      if (dentistaEfetivo !== 'todos') q = q.eq('dentista_id', dentistaEfetivo)
      return q.order('data_conferencia', { ascending: false }).order('created_at', { ascending: false }).range(de, ate)
    })
      .then(guias => { if (!cancelado) setDados({ chave, guias: guias.map(g => ({ ...g, valor: Number(g.valor) })), erro: null }) })
      .catch((e: Error) => { if (!cancelado) setDados({ chave, guias: [], erro: e.message }) })
    return () => { cancelado = true }
  }, [chave, ano, dentistaEfetivo])

  function loteAnterior() { if (mes === 0) { setMes(11); setAno(a => a - 1) } else setMes(m => m - 1) }
  function proximoLote()  { if (mes === 11) { setMes(0); setAno(a => a + 1) } else setMes(m => m + 1) }

  const nomeDentista = (id: string) => dentistas.find(d => d.id === id)?.nome ?? '—'

  // ── Computed ──
  const guias = carregando ? [] : dados.guias
  const porLote = Array.from({ length: 12 }, () => ({ total: 0, count: 0 }))
  for (const g of guias) {
    const l = loteDe(g.data_conferencia)
    if (l.ano === ano) { porLote[l.mes].total += g.valor; porLote[l.mes].count++ }
  }
  const guiasLote = guias.filter(g => { const l = loteDe(g.data_conferencia); return l.ano === ano && l.mes === mes })
  const totalLote = porLote[mes].total
  const totalAno = porLote.reduce((s, l) => s + l.total, 0)
  const guiasAno = porLote.reduce((s, l) => s + l.count, 0)
  const { inicio, fim } = intervaloLote(ano, mes)

  const porDentistaLote = Object.values(guiasLote.reduce<Record<string, { id: string; total: number; count: number }>>((acc, g) => {
    acc[g.dentista_id] ??= { id: g.dentista_id, total: 0, count: 0 }
    acc[g.dentista_id].total += g.valor
    acc[g.dentista_id].count++
    return acc
  }, {})).sort((a, b) => b.total - a.total)

  const pacientesConhecidos = Array.from(new Set(guias.map(g => g.paciente_nome))).sort()

  // ── Lançamento ──
  function abrirNovo() {
    setEditando(null)
    setForm({ ...formVazio, data_conferencia: hojeISO(), dentista_id: filtro !== 'todos' ? filtro : '' })
    setErroForm(null); setModal(true)
  }
  function abrirEdicao(g: GuiaCelos) {
    setEditando(g)
    setForm({
      data_conferencia: g.data_conferencia, dentista_id: g.dentista_id, paciente_nome: g.paciente_nome,
      numero_guia: g.numero_guia ?? '', valor: fmt(g.valor),
    })
    setErroForm(null); setModal(true)
  }

  const valorForm = parseValor(form.valor)
  const formValido = !!form.data_conferencia && !!form.dentista_id && !!form.paciente_nome.trim() && valorForm > 0

  async function salvar() {
    if (!formValido) return
    setSalvando(true); setErroForm(null)
    const payload = {
      data_conferencia: form.data_conferencia,
      dentista_id: form.dentista_id,
      paciente_nome: form.paciente_nome.replace(/\s+/g, ' ').trim().toUpperCase(),
      numero_guia: form.numero_guia.trim() || null,
      valor: Math.round(valorForm * 100) / 100,
    }
    const { error } = editando
      ? await supabase.from('guias_celos').update(payload).eq('id', editando.id)
      : await supabase.from('guias_celos').insert(payload)
    setSalvando(false)
    if (error) {
      setErroForm(error.code === '23505' ? 'Já existe uma guia lançada com esse número.' : error.message)
      return
    }
    // Leva a tela pro lote da guia salva, pra ela aparecer na lista.
    const l = loteDe(payload.data_conferencia)
    setAno(l.ano); setMes(l.mes)
    setModal(false); setVersao(v => v + 1)
  }

  async function excluir() {
    if (!editando || !confirm(`Excluir a guia de ${editando.paciente_nome}?`)) return
    setSalvando(true)
    const { error } = await supabase.from('guias_celos').delete().eq('id', editando.id)
    setSalvando(false)
    if (error) { setErroForm(error.message); return }
    setModal(false); setVersao(v => v + 1)
  }

  // ── Importação da planilha antiga ──
  async function lerPlanilha(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImportMsg(null)
    try {
      const XLSX = await import('xlsx')
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
      const abas: AbaPreview[] = wb.SheetNames.map(nome => {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: null }) as unknown[][]
        const lida = lerAbaFichas(nome, rows, v => XLSX.SSF.parse_date_code(v))
        const n = normalizarNome(nome)
        const dent = dentistas.find(d => normalizarNome(d.nome).startsWith(n))
        return { ...lida, dentista_id: dent?.id ?? '' }
      }).filter(a => a.linhas.length > 0)
      if (abas.length === 0) { setImportMsg('Nenhuma guia encontrada na planilha.'); return }
      setImportAbas(abas)
    } catch {
      setImportMsg('Não foi possível ler o arquivo. Verifique se é um .xlsx válido.')
    }
  }

  async function confirmarImportacao() {
    if (!importAbas) return
    setImportando(true); setImportMsg(null)
    try {
      const existentes = new Set(
        (await buscarTodos<{ numero_guia: string | null }>((de, ate) =>
          supabase.from('guias_celos').select('numero_guia').not('numero_guia', 'is', null).range(de, ate)))
          .map(g => g.numero_guia),
      )
      let duplicadas = 0
      const inserts: Omit<GuiaCelos, 'id' | 'created_at'>[] = []
      for (const aba of importAbas) {
        if (!aba.dentista_id) continue
        for (const l of aba.linhas) {
          if (l.numero_guia && existentes.has(l.numero_guia)) { duplicadas++; continue }
          if (l.numero_guia) existentes.add(l.numero_guia)
          inserts.push({ ...l, dentista_id: aba.dentista_id })
        }
      }
      for (let i = 0; i < inserts.length; i += 500) {
        const { error } = await supabase.from('guias_celos').insert(inserts.slice(i, i + 500))
        if (error) throw new Error(`${error.message} (${i} de ${inserts.length} guias já gravadas)`)
      }
      setImportAbas(null)
      setImportMsg(`${inserts.length} guia(s) importada(s)${duplicadas ? `, ${duplicadas} repetida(s) ignorada(s)` : ''}.`)
      setVersao(v => v + 1)
    } catch (e) {
      setImportMsg(e instanceof Error ? e.message : 'Erro ao importar.')
    }
    setImportando(false)
  }

  return (
    <div>
      <div className="page-header-row mb-6">
        <div>
          <h1 className="page-title">Plano Celos</h1>
          <p className="page-subtitle">
            {souDentista ? 'Previsão do que a Celos vai pagar pelas suas guias' : 'Guias conferidas e previsão de pagamento da Celos'}
          </p>
        </div>
        {podeEditar && (
          <div className="flex gap-2">
            {podeImportar && (
              <label className="btn-secondary px-4 py-2 cursor-pointer text-sm">
                Importar planilha
                <input type="file" accept=".xlsx,.xls" className="hidden" onChange={lerPlanilha} />
              </label>
            )}
            <button onClick={abrirNovo} className="btn-primary px-4 py-2">+ Lançar guia</button>
          </div>
        )}
      </div>

      {importMsg && <p className="text-sm mb-4" style={{ color: 'var(--text-2)' }}>{importMsg}</p>}

      {/* Abas por dentista (como na planilha) */}
      {!souDentista && dentistas.length > 0 && (
        <div className="flex gap-1 flex-wrap rounded-lg p-1 border border-[var(--border)] mb-6 w-fit"
          style={{ backgroundColor: 'var(--surface-muted)' }}>
          {[{ id: 'todos', nome: 'Todos' }, ...dentistas].map(d => (
            <button key={d.id} onClick={() => setFiltro(d.id)}
              className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                filtro === d.id ? 'bg-[var(--surface)] text-[var(--text-1)] font-medium' : 'text-[var(--text-2)] hover:text-[var(--text-1)]'
              }`}>
              {d.id === 'todos' ? d.nome : d.nome.split(' ')[0]}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-3 mb-6">
        <button onClick={loteAnterior} className="btn-icon">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
        <div>
          <span className="page-title text-sm">Lote de {MESES[mes]} {ano}</span>
          <p className="mov-meta">Conferidas de {dataBR(inicio)} a {dataBR(fim)}</p>
        </div>
        <button onClick={proximoLote} className="btn-icon">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18l6-6-6-6"/></svg>
        </button>
      </div>

      {dados.erro && <p className="text-sm text-red-400 mb-4">Erro ao carregar as guias: {dados.erro}</p>}

      {carregando ? <p className="page-subtitle">Carregando...</p> : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
            <div className="card-p5">
              <p className="card-label">Previsto no lote</p>
              <p className="card-value text-receita">R$ {fmt(totalLote)}</p>
              <p className="card-sub">{guiasLote.length} guia(s) · valor bruto</p>
            </div>
            <div className="card-p5">
              <p className="card-label">Estimativa após imposto NF</p>
              <p className="card-value">R$ {fmt(totalLote * (1 - IMPOSTO_NF_PCT / 100))}</p>
              <p className="card-sub">bruto − {IMPOSTO_NF_PCT.toLocaleString('pt-BR')}% de imposto</p>
            </div>
            <div className="card-p5">
              <p className="card-label">Total previsto em {ano}</p>
              <p className="card-value">R$ {fmt(totalAno)}</p>
              <p className="card-sub">{guiasAno} guia(s) no ano</p>
            </div>
          </div>

          <div className="card-p5 mb-6">
            <h2 className="widget-title">
              Previsão Celos por lote — {ano}
              {!souDentista && filtro !== 'todos' ? ` · ${nomeDentista(filtro)}` : ''}
            </h2>
            <BarrasMensais
              valores={porLote.map(l => l.total)}
              selecionado={mes}
              onSelect={setMes}
              detalhe={i => `${porLote[i].count} guia(s)`}
            />
            <p className="mov-meta mt-2">
              Cada lote reúne as guias conferidas do dia {DIA_CORTE_CELOS + 1} do mês anterior até o dia {DIA_CORTE_CELOS}. Clique numa barra para ver o lote.
            </p>
          </div>

          <div className={`grid grid-cols-1 ${!souDentista && filtro === 'todos' ? 'lg:grid-cols-3' : ''} gap-6`}>
            {!souDentista && filtro === 'todos' && (
              <div className="card-p5">
                <h2 className="widget-title">Por dentista no lote</h2>
                {porDentistaLote.length === 0 ? <p className="empty-text">Sem guias no lote</p> : (
                  <div className="flex flex-col gap-2">
                    {porDentistaLote.map(d => (
                      <button key={d.id} type="button" onClick={() => setFiltro(d.id)} className="movimento-item w-full text-left">
                        <div className="dot-receita" />
                        <div className="flex-1 min-w-0">
                          <p className="mov-desc">{nomeDentista(d.id)}</p>
                          <p className="mov-meta">{d.count} guia(s)</p>
                        </div>
                        <span className="text-sm font-medium text-receita flex-shrink-0">R$ {fmt(d.total)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className={`card-p5 ${!souDentista && filtro === 'todos' ? 'lg:col-span-2' : ''}`}>
              <h2 className="widget-title">Guias do lote</h2>
              {guiasLote.length === 0 ? (
                <p className="empty-text">Nenhuma guia no lote de {MESES[mes]}</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {guiasLote.map(g => (
                    <div key={g.id}
                      onClick={podeEditar ? () => abrirEdicao(g) : undefined}
                      className={`movimento-item ${podeEditar ? 'cursor-pointer' : ''}`}>
                      <div className="dot-receita" />
                      <div className="flex-1 min-w-0">
                        <p className="mov-desc">{g.paciente_nome}</p>
                        <p className="mov-meta">
                          {dataBR(g.data_conferencia)}
                          {g.numero_guia ? ` · Guia ${g.numero_guia}` : ''}
                          {!souDentista && filtro === 'todos' ? ` · ${nomeDentista(g.dentista_id)}` : ''}
                        </p>
                      </div>
                      <p className="text-sm font-medium text-receita flex-shrink-0">R$ {fmt(g.valor)}</p>
                    </div>
                  ))}
                  <div className="flex justify-between items-center pt-2 mt-1" style={{ borderTop: '1px solid var(--border)' }}>
                    <p className="text-xs font-medium" style={{ color: 'var(--text-2)' }}>Total do lote</p>
                    <span className="text-sm font-semibold text-receita">R$ {fmt(totalLote)}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ── Modal lançar/editar guia ── */}
      {modal && (
        <div className="modal-overlay">
          <div className="modal max-w-md">
            <div className="modal-header">
              <h3 className="modal-title">{editando ? 'Editar guia' : 'Lançar guia Celos'}</h3>
              <button onClick={() => setModal(false)} className="nav-icon hover:text-red-400 transition-colors">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
              </button>
            </div>

            <div className="flex flex-col gap-3">
              <div>
                <label className="form-label">Dentista responsável <span className="text-red-400">*</span></label>
                <select value={form.dentista_id} onChange={e => setForm(f => ({ ...f, dentista_id: e.target.value }))} className="form-input">
                  <option value="">Selecione...</option>
                  {dentistas.map(d => <option key={d.id} value={d.id}>{d.nome}</option>)}
                </select>
              </div>
              <div>
                <label className="form-label">Paciente <span className="text-red-400">*</span></label>
                <input type="text" list="pacientes-celos" value={form.paciente_nome}
                  onChange={e => setForm(f => ({ ...f, paciente_nome: e.target.value }))}
                  placeholder="Nome do paciente" className="form-input" autoFocus />
                <datalist id="pacientes-celos">
                  {pacientesConhecidos.map(p => <option key={p} value={p} />)}
                </datalist>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="form-label">Nº da guia</label>
                  <input type="text" inputMode="numeric" value={form.numero_guia}
                    onChange={e => setForm(f => ({ ...f, numero_guia: e.target.value }))}
                    placeholder="Ex: 20261208123456" className="form-input" />
                </div>
                <div>
                  <label className="form-label">Valor (R$) <span className="text-red-400">*</span></label>
                  <input type="text" inputMode="decimal" value={form.valor}
                    onChange={e => setForm(f => ({ ...f, valor: e.target.value }))}
                    placeholder="0,00" className="form-input" />
                </div>
              </div>
              <div>
                <label className="form-label">Data de conferência <span className="text-red-400">*</span></label>
                <input type="date" value={form.data_conferencia}
                  onChange={e => setForm(f => ({ ...f, data_conferencia: e.target.value }))} className="form-input" />
                {form.data_conferencia && (
                  <p className="mov-meta mt-1">
                    Entra no lote de {MESES[loteDe(form.data_conferencia).mes]} {loteDe(form.data_conferencia).ano}
                  </p>
                )}
              </div>
            </div>

            {erroForm && <p className="text-xs text-red-400 mt-3">{erroForm}</p>}

            <div className="flex gap-2 mt-5">
              {editando && (
                <button onClick={excluir} disabled={salvando} className="btn-danger py-2 px-3 text-xs">Excluir</button>
              )}
              <button onClick={() => setModal(false)} className="btn-secondary flex-1 py-2">Cancelar</button>
              <button onClick={salvar} disabled={!formValido || salvando} className="btn-primary flex-1 py-2">
                {salvando ? 'Salvando...' : editando ? 'Salvar' : 'Lançar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal importação ── */}
      {importAbas && (
        <div className="modal-overlay">
          <div className="modal max-w-lg">
            <div className="modal-header">
              <h3 className="modal-title">Importar planilha de fichas</h3>
              <button onClick={() => setImportAbas(null)} className="nav-icon hover:text-red-400 transition-colors">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
              </button>
            </div>
            <p className="mov-meta mb-3">
              Cada aba vira as guias do dentista escolhido. Guias com número já lançado são ignoradas. Abas sem dentista não são importadas.
            </p>
            <div className="flex flex-col gap-2 max-h-[50vh] overflow-y-auto">
              {importAbas.map((a, i) => (
                <div key={a.aba} className="movimento-item">
                  <div className="flex-1 min-w-0">
                    <p className="mov-desc">{a.aba}</p>
                    <p className="mov-meta">
                      {a.linhas.length} guia(s) · R$ {fmt(a.linhas.reduce((s, l) => s + l.valor, 0))}
                      {a.ignoradas ? ` · ${a.ignoradas} linha(s) sem valor/data ignorada(s)` : ''}
                    </p>
                  </div>
                  <select value={a.dentista_id} className="form-input w-44 flex-shrink-0"
                    onChange={e => setImportAbas(prev => prev && prev.map((x, j) => j === i ? { ...x, dentista_id: e.target.value } : x))}>
                    <option value="">Não importar</option>
                    {dentistas.map(d => <option key={d.id} value={d.id}>{d.nome}</option>)}
                  </select>
                </div>
              ))}
            </div>
            {importMsg && <p className="text-xs text-red-400 mt-3">{importMsg}</p>}
            <div className="flex gap-2 mt-5">
              <button onClick={() => setImportAbas(null)} className="btn-secondary flex-1 py-2">Cancelar</button>
              <button onClick={confirmarImportacao} disabled={importando || !importAbas.some(a => a.dentista_id)} className="btn-primary flex-1 py-2">
                {importando ? 'Importando...' : 'Importar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
