import type { FechamentoMensalResultado } from '@/lib/fechamentoMensal'
import { LIMITE_DIVISAO_PF_PJ, CONTA_PF_PCT } from '@/lib/financeiro'

// Aceita undefined: fechamentos já travados guardam o snapshot no formato da
// época, e campos novos não existem neles.
export function fmt(v: number | undefined) {
  return (v ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function FechamentoBreakdown({ resultado }: { resultado: FechamentoMensalResultado }) {
  if (resultado.tipo === 'branchA')   return <BreakdownBranchA r={resultado} />
  if (resultado.tipo === 'marco')     return <BreakdownMarco r={resultado} />
  if (resultado.tipo === 'diagrama2') return <BreakdownDiagrama2 r={resultado} />
  return <BreakdownDiagrama3 r={resultado} />
}

function BreakdownBranchA({ r }: { r: Extract<FechamentoMensalResultado, { tipo: 'branchA' }> }) {
  return (
    <div className="flex flex-col gap-6">
      <p className="card-sub">Dentista não participa do rateio — 50% do total limpo (Celos já líquido + particular − 11,33% de imposto − laboratório) fica com ele; da metade da clínica saem 20% pro Marco e 30% pro pool do rateio.</p>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card-p5">
          <p className="card-label">Total de receitas</p>
          <p className="card-value text-receita">R$ {fmt(r.totalReceitas)}</p>
          {r.baseRateio !== undefined && (
            <p className="card-sub">
              {r.totalCelos !== undefined && `Celos R$ ${fmt(r.totalCelos)} (já líquido) + particular R$ ${fmt(r.totalParticular ?? 0)} `}
              − R$ {fmt(r.impostoNF)} de imposto{r.totalCelos !== undefined ? ' do particular' : ''}
              {(r.totalLaboratorio ?? 0) > 0 ? ` − R$ ${fmt(r.totalLaboratorio)} de laboratório` : ''}
              {' '}= base R$ {fmt(r.baseRateio)}
            </p>
          )}
          {(r.totalEloSaude ?? 0) > 0 && (
            <p className="card-sub">Fora do cálculo: Elo Saúde R$ {fmt(r.totalEloSaude ?? 0)} (repasse da clínica, sem imposto e sem comissão)</p>
          )}
        </div>
        <div className="card-p5">
          <p className="card-label">Fica com o dentista (50%)</p>
          <p className="card-value text-receita">R$ {fmt(r.valorDentista)}</p>
        </div>
        <div className="card-p5">
          <p className="card-label">Marco Bianchini (20%)</p>
          <p className="card-value">R$ {fmt(r.valorMarco20pct)}</p>
          {r.parteClinica !== undefined && <p className="card-sub">20% dos R$ {fmt(r.parteClinica)} da clínica</p>}
        </div>
        <div className="card-p5">
          <p className="card-label">Pool do rateio (30%)</p>
          <p className="card-value">R$ {fmt(r.poolParticipantes30pct)}</p>
          <p className="card-sub">
            {r.parteClinica !== undefined ? `30% dos R$ ${fmt(r.parteClinica)} da clínica, dividido` : 'Dividido'} entre os participantes do rateio
          </p>
        </div>
      </div>

      <div className="card-p5">
        <h2 className="widget-title">Despesas do mês</h2>
        {r.despesas.length === 0 ? (
          <p className="empty-text">Nenhuma despesa — sem ajuste no total a acertar.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {r.despesas.map(d => (
              <div key={d.id} className="movimento-item">
                <div className="dot-despesa" />
                <div className="flex-1 min-w-0"><p className="mov-desc">{d.forma}</p></div>
                <p className="text-sm font-medium text-despesa flex-shrink-0">R$ {fmt(d.valor)}</p>
              </div>
            ))}
            <div className="flex justify-between pt-2 mt-1" style={{ borderTop: '1px solid var(--border)' }}>
              <span className="text-xs" style={{ color: 'var(--text-3)' }}>Metade atribuída a Marco Bianchini / metade subtraída do total do dentista</span>
              <span className="text-sm font-medium">R$ {fmt(r.metadeDespesaMarco)}</span>
            </div>
          </div>
        )}
      </div>

      <div className="card-p5">
        <p className="card-label">Total a acertar com o dentista</p>
        <p className={`card-value ${r.totalAAcertar >= 0 ? 'text-receita' : 'text-despesa'}`}>R$ {fmt(r.totalAAcertar)}</p>
      </div>
    </div>
  )
}

function ListaContribuicoes({ titulo, itens }: { titulo: string; itens: { dentistaId: string; nome: string; valor: number }[] }) {
  return (
    <div className="card-p5">
      <h2 className="widget-title">{titulo}</h2>
      {itens.length === 0 ? (
        <p className="empty-text">Nada neste mês</p>
      ) : (
        <div className="flex flex-col gap-2">
          {itens.map(i => (
            <div key={i.dentistaId} className="movimento-item">
              <div className="flex-1 min-w-0"><p className="mov-desc">{i.nome}</p></div>
              <p className="text-sm font-medium text-receita flex-shrink-0">R$ {fmt(i.valor)}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

type ItemLista = { id: string; descricao: string; data: string; valor: number }

function ListaReceitas({ titulo, itens, total }: { titulo: string; itens: ItemLista[]; total: number | undefined }) {
  return <ListaDespesas titulo={titulo} itens={itens} total={total} receita />
}

function ListaDespesas({ titulo, itens, total, receita = false }: { titulo: string; itens: ItemLista[]; total: number | undefined; receita?: boolean }) {
  const cor = receita ? 'text-receita' : 'text-despesa'
  return (
    <div className="card-p5">
      <h2 className="widget-title">{titulo}</h2>
      {itens.length === 0 ? (
        <p className="empty-text">Nada neste mês</p>
      ) : (
        <div className="flex flex-col gap-2">
          {itens.map(i => {
            const [, m, d] = i.data.split('-')
            return (
              <div key={i.id} className="movimento-item">
                <div className={receita ? 'dot-receita' : 'dot-despesa'} />
                <div className="flex-1 min-w-0">
                  <p className="mov-desc">{i.descricao}</p>
                  <p className="mov-meta">{d}/{m}</p>
                </div>
                <p className={`text-sm font-medium ${cor} flex-shrink-0`}>R$ {fmt(i.valor)}</p>
              </div>
            )
          })}
          <div className="flex justify-between pt-2 mt-1" style={{ borderTop: '1px solid var(--border)' }}>
            <span className="text-xs" style={{ color: 'var(--text-3)' }}>Total</span>
            <span className={`text-sm font-semibold ${cor}`}>R$ {fmt(total)}</span>
          </div>
        </div>
      )}
    </div>
  )
}

function BreakdownMarco({ r }: { r: Extract<FechamentoMensalResultado, { tipo: 'marco' }> }) {
  return (
    <div className="flex flex-col gap-6">
      <p className="card-sub">
        Marco Bianchini: tudo que entra (receitas em nome dele, comissões, rateio dos
        não-participantes + pagamentos dos demais participantes) somado, e tudo que sai (despesas do rateio + outras despesas
        atribuídas a ele no mês) somado.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="card-p5">
          <p className="card-label">Total entrada</p>
          <p className="card-value text-receita">R$ {fmt(r.totalEntrada)}</p>
        </div>
        <div className="card-p5">
          <p className="card-label">Total saída</p>
          <p className="card-value text-despesa">R$ {fmt(r.totalSaida)}</p>
        </div>
        <div className="card-p5">
          <p className="card-label">Saldo do mês</p>
          <p className={`card-value ${r.saldo >= 0 ? 'text-receita' : 'text-despesa'}`}>R$ {fmt(r.saldo)}</p>
        </div>
      </div>

      <h2 className="widget-title">Entradas</h2>
      <ListaReceitas titulo="Receitas lançadas para ele (inclui comissões Celos)" itens={r.receitasProprias ?? []} total={r.totalReceitasProprias} />
      <ListaContribuicoes titulo="13% de comissão (José Moisés / Raissa)" itens={r.deComissao13Diagrama2 ?? []} />
      <ListaContribuicoes titulo="20% dos dentistas não-participantes" itens={r.de20PctNaoParticipantes} />
      <ListaContribuicoes titulo="Metade das despesas dos dentistas não-participantes" itens={r.deMetadeDespesasNaoParticipantes} />
      <ListaContribuicoes titulo="Pagamentos à clínica de outros participantes do rateio" itens={r.deDiagrama3PagamentosClinica} />

      <h2 className="widget-title">Saídas</h2>
      <ListaDespesas titulo="Despesas do Rateio" itens={r.despesasGerais} total={r.totalDespesasGerais} />
      <ListaDespesas titulo="Outras Despesas" itens={r.outrasDespesas} total={r.totalOutrasDespesas} />
    </div>
  )
}

function BreakdownDiagrama2({ r }: { r: Extract<FechamentoMensalResultado, { tipo: 'diagrama2' }> }) {
  return (
    <div className="flex flex-col gap-6">
      <p className="card-sub">
        O valor da venda (particular ou Celos) cai direto na conta; aqui entram
        a comissão a receber, a comissão a pagar (Celos + 13%), as despesas e o rateio.
      </p>

      <div className="card-p5">
        <h2 className="widget-title">Comissão a receber</h2>
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex justify-between">
            <span style={{ color: 'var(--text-3)' }}>30% da parte da clínica dos dentistas que não participam do rateio</span>
            <span>R$ {fmt(r.rateioTotal)}</span>
          </div>
          <div className="flex justify-between pt-2 font-semibold" style={{ borderTop: '1px solid var(--border)' }}>
            <span>Parte dele (÷ {r.rateioAgregado.nParticipantes} participantes)</span><span className="text-receita">R$ {fmt(r.rateio)}</span>
          </div>
        </div>
      </div>

      <div className="card-p5">
        <h2 className="widget-title">Comissão — Marco Bianchini</h2>
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex justify-between">
            <span style={{ color: 'var(--text-3)' }}>Comissão Celos (enviada ao Marco na importação)</span>
            <span className="text-despesa">R$ {fmt(r.comissaoCelosEnviada)}</span>
          </div>
          <p className="text-xs pt-2" style={{ color: 'var(--text-3)', borderTop: '1px solid var(--border)' }}>Demais entradas do mês</p>
          {(r.receitasPorForma ?? []).length === 0 ? (
            <p className="empty-text">Nenhuma entrada em dinheiro, pix ou cartão</p>
          ) : (r.receitasPorForma ?? []).map(f => (
            <div key={f.forma} className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>{f.forma}</span><span>R$ {fmt(f.total)}</span></div>
          ))}
          <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Total das entradas</span><span>R$ {fmt(r.baseComissao)}</span></div>
          {(r.totalEloSaude ?? 0) > 0 && (
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Elo Saúde (fora da comissão, já sem imposto)</span><span>R$ {fmt(r.totalEloSaude ?? 0)}</span></div>
          )}
          {r.baseComissaoLiquida !== undefined && (
            <>
              <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Imposto (11,33%)</span><span className="text-despesa">− R$ {fmt(r.impostoNF)}</span></div>
              {(r.totalLaboratorio ?? 0) > 0 && (
                <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Laboratório</span><span className="text-despesa">− R$ {fmt(r.totalLaboratorio)}</span></div>
              )}
              <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Base da comissão</span><span>R$ {fmt(r.baseComissaoLiquida)}</span></div>
            </>
          )}
          <div className="flex justify-between pt-2 font-semibold" style={{ borderTop: '1px solid var(--border)' }}>
            <span>13% a enviar pro Marco</span><span className="text-despesa">R$ {fmt(r.comissao13)}</span>
          </div>
        </div>
      </div>

      <ListaDespesas titulo="Despesas do Rateio" itens={r.despesasGerais} total={r.totalDespesasGerais} />
      <ListaDespesas titulo="Outras Despesas" itens={r.outrasDespesas} total={r.totalOutrasDespesas} />

      {r.pagarContaPJ !== undefined ? (
        <div className="card-p5">
          <h2 className="widget-title">Resumo</h2>
          <div className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Comissão a receber</span><span className="text-receita">R$ {fmt(r.rateio)}</span></div>
            {r.participacaoCirurgias !== undefined && (
              <>
                <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Participação em Cirurgias</span><span className="text-receita">R$ {fmt(r.participacaoRepasses ?? 0)}</span></div>
                <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Elo Saúde</span><span className="text-receita">R$ {fmt(r.totalEloSaude ?? 0)}</span></div>
              </>
            )}
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Despesas</span><span className="text-despesa">R$ {fmt(r.totalOutrasDespesas)}</span></div>
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Comissão a pagar (Celos + Particular)</span><span className="text-despesa">R$ {fmt(r.comissaoAPagar ?? 0)}</span></div>
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Rateio</span><span className="text-despesa">R$ {fmt(r.totalDespesasGerais)}</span></div>
            <div className="flex justify-between pt-2" style={{ borderTop: '1px solid var(--border)' }}>
              <span>Pagar para conta PF{-r.total >= LIMITE_DIVISAO_PF_PJ ? ` (${CONTA_PF_PCT}%)` : ''}</span><span>R$ {fmt(r.pagarContaPF ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span>Pagar para conta PJ{-r.total >= LIMITE_DIVISAO_PF_PJ ? ` (${100 - CONTA_PF_PCT}%)` : ''}</span><span>R$ {fmt(r.pagarContaPJ)}</span>
            </div>
          </div>
          <div className="flex justify-between items-end pt-3 mt-3" style={{ borderTop: '1px solid var(--border)' }}>
            <p className="card-label">{r.total <= 0 ? 'Total a pagar à clínica' : 'Clínica paga ao dentista'}</p>
            <p className={`card-value ${r.total >= 0 ? 'text-receita' : 'text-despesa'}`}>R$ {fmt(Math.abs(r.total))}</p>
          </div>
        </div>
      ) : (
        <div className="card-p5">
          <p className="card-label">Total do fechamento</p>
          <p className={`card-value ${r.total >= 0 ? 'text-receita' : 'text-despesa'}`}>R$ {fmt(r.total)}</p>
          <p className="card-sub mt-1">Rateio − 13% de comissão − despesas (R$ {fmt(r.totalDespesas)})</p>
        </div>
      )}
    </div>
  )
}

type R3 = Extract<FechamentoMensalResultado, { tipo: 'diagrama3' }>

const Linha = ({ label, valor, cor, menos = false }: { label: string; valor: number | undefined; cor?: 'receita' | 'despesa'; menos?: boolean }) => (
  <div className="flex justify-between">
    <span style={{ color: 'var(--text-3)' }}>{label}</span>
    <span className={cor ? `text-${cor}` : undefined}>{menos ? '− ' : ''}R$ {fmt(valor)}</span>
  </div>
)

function BreakdownDiagrama3({ r }: { r: R3 }) {
  if (r.pagarContaPJ === undefined) return <BreakdownDiagrama3Antigo r={r} />
  const total = r.total ?? 0
  return (
    <div className="flex flex-col gap-6">
      <p className="card-sub">
        O Celos cai direto na conta dela; o particular cai na conta da clínica, que paga
        a ela o valor líquido. Aqui entram a comissão a receber, o particular a receber,
        a comissão Celos, as despesas e o rateio.
      </p>

      <div className="card-p5">
        <h2 className="widget-title">Comissão a receber</h2>
        <div className="flex flex-col gap-2 text-sm">
          <Linha label="30% da parte da clínica dos dentistas que não participam do rateio" valor={r.rateioAgregado.poolTotal} />
          <div className="flex justify-between pt-2 font-semibold" style={{ borderTop: '1px solid var(--border)' }}>
            <span>Parte dela (÷ {r.rateioAgregado.nParticipantes} participantes)</span><span className="text-receita">R$ {fmt(r.comissaoAReceber)}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card-p5">
          <h2 className="widget-title">Celos — cai na conta dela</h2>
          <div className="flex flex-col gap-2 text-sm">
            <Linha label="Recebido (já sem imposto e comissão)" valor={r.totalCelos} />
            <div className="flex justify-between pt-2 font-semibold" style={{ borderTop: '1px solid var(--border)' }}>
              <span>Comissão Celos (enviada ao Marco)</span><span className="text-despesa">R$ {fmt(r.comissaoCelosEnviada)}</span>
            </div>
          </div>
        </div>

        <div className="card-p5">
          <h2 className="widget-title">Particular — cai na conta da clínica</h2>
          <div className="flex flex-col gap-2 text-sm">
            {(r.receitasPorForma ?? []).length === 0 ? (
              <p className="empty-text">Nenhuma entrada particular</p>
            ) : (r.receitasPorForma ?? []).map(f => <Linha key={f.forma} label={f.forma} valor={f.total} />)}
            <Linha label="Total" valor={r.particularBruto} />
            <Linha label="Imposto (11,33%)" valor={r.impostoNF} cor="despesa" menos />
            {(r.totalLaboratorio ?? 0) > 0 && <Linha label="Laboratório" valor={r.totalLaboratorio} cor="despesa" menos />}
            <Linha label="Comissão (13%)" valor={r.comissao13} cor="despesa" menos />
            <div className="flex justify-between pt-2 font-semibold" style={{ borderTop: '1px solid var(--border)' }}>
              <span>A receber</span><span className="text-receita">R$ {fmt(r.particularAReceber)}</span>
            </div>
          </div>
        </div>
      </div>

      <ListaDespesas titulo="Despesas do Rateio" itens={r.despesasGerais ?? []} total={r.totalDespesasGerais} />
      <ListaDespesas titulo="Outras Despesas" itens={r.outrasDespesas ?? []} total={r.totalOutrasDespesas} />

      <div className="card-p5">
        <h2 className="widget-title">Resumo</h2>
        <div className="flex flex-col gap-2 text-sm">
          <Linha label="Comissão a receber" valor={r.comissaoAReceber} cor="receita" />
          <Linha label="Particular a receber" valor={r.particularAReceber} cor="receita" />
          <Linha label="Participação em Cirurgias" valor={r.participacaoRepasses} cor="receita" />
          <Linha label="Elo Saúde" valor={r.totalEloSaude} cor="receita" />
          <Linha label="Despesas" valor={r.totalOutrasDespesas} cor="despesa" />
          <Linha label="Comissão a pagar (Celos)" valor={r.comissaoCelosEnviada} cor="despesa" />
          {(r.repassesAPagar ?? 0) > 0 && <Linha label="Participação paga em cirurgias" valor={r.repassesAPagar} cor="despesa" />}
          <Linha label="Rateio" valor={r.totalDespesasGerais} cor="despesa" />
          <div className="flex justify-between pt-2" style={{ borderTop: '1px solid var(--border)' }}>
            <span>Pagar para conta PF{-total >= LIMITE_DIVISAO_PF_PJ ? ` (${CONTA_PF_PCT}%)` : ''}</span><span>R$ {fmt(r.pagarContaPF)}</span>
          </div>
          <div className="flex justify-between">
            <span>Pagar para conta PJ{-total >= LIMITE_DIVISAO_PF_PJ ? ` (${100 - CONTA_PF_PCT}%)` : ''}</span><span>R$ {fmt(r.pagarContaPJ)}</span>
          </div>
        </div>
        <div className="flex justify-between items-end pt-3 mt-3" style={{ borderTop: '1px solid var(--border)' }}>
          <p className="card-label">{total <= 0 ? 'Total a pagar à clínica' : 'Clínica paga ao dentista'}</p>
          <p className={`card-value ${total >= 0 ? 'text-receita' : 'text-despesa'}`}>R$ {fmt(Math.abs(total))}</p>
        </div>
      </div>
    </div>
  )
}

// Snapshots gravados antes da regra nova (Soma A × Soma B).
function BreakdownDiagrama3Antigo({ r }: { r: R3 }) {
  return (
    <div className="flex flex-col gap-6">
      <p className="card-sub">Participante do rateio — compara o que ele deve à clínica com o que a clínica deve a ele.</p>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card-p5">
          <h2 className="widget-title">Soma A — a pagar</h2>
          <div className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Rateio</span><span>R$ {fmt(r.somaA_rateio)}</span></div>
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Repasses enviados</span><span>R$ {fmt(r.somaA_comissaoAPagarRepasses)}</span></div>
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Despesas atribuídas</span><span>R$ {fmt(r.somaA_comissaoAPagarDespesas)}</span></div>
            <div className="flex justify-between pt-2 font-semibold" style={{ borderTop: '1px solid var(--border)' }}>
              <span>Soma A</span><span>R$ {fmt(r.somaA)}</span>
            </div>
          </div>
        </div>

        <div className="card-p5">
          <h2 className="widget-title">Soma B — a receber</h2>
          <div className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Comissões recebidas</span><span>R$ {fmt(r.somaB_comissoesRecebidas)}</span></div>
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Faturamento particular (bruto)</span><span>R$ {fmt(r.somaB_faturamentoParticularBruto)}</span></div>
            {(r.totalEloSaude ?? 0) > 0 && (
              <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Elo Saúde (fora do cálculo)</span><span>R$ {fmt(r.totalEloSaude ?? 0)}</span></div>
            )}
            {(r.somaB_laboratorio ?? 0) > 0 && (
              <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Laboratório (descontado após o imposto)</span><span className="text-despesa">− R$ {fmt(r.somaB_laboratorio)}</span></div>
            )}
            <div className="flex justify-between"><span style={{ color: 'var(--text-3)' }}>Faturamento particular (líquido)</span><span>R$ {fmt(r.somaB_faturamentoParticularLiquido)}</span></div>
            <div className="flex justify-between pt-2 font-semibold" style={{ borderTop: '1px solid var(--border)' }}>
              <span>Soma B</span><span>R$ {fmt(r.somaB)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card-p5">
        <p className="card-label">{r.quemPaga === 'dentista' ? 'Dentista paga à clínica' : 'Clínica paga ao dentista'}</p>
        <p className={`card-value ${r.quemPaga === 'dentista' ? 'text-despesa' : 'text-receita'}`}>R$ {fmt(r.valor)}</p>
      </div>

      <p className="card-sub">
        Pool de rateio do mês: R$ {fmt(r.rateioAgregado.poolTotal)} dividido entre {r.rateioAgregado.nParticipantes} participante(s).
      </p>
    </div>
  )
}
