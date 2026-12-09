'use client'

import { useState } from 'react'

const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

function fmt(v: number) {
  return v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtCurto(v: number) {
  if (v >= 1000) return `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
  return v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })
}

// Escala "redonda" pro eixo Y: 1, 2, 2.5 ou 5 × 10^n.
function passoRedondo(max: number, divisoes: number) {
  const bruto = max / divisoes
  const pot = 10 ** Math.floor(Math.log10(bruto))
  const passo = [1, 2, 2.5, 5, 10].find(m => m * pot >= bruto) ?? 10
  return passo * pot
}

// Gráfico de barras de uma série só (12 meses). Sem legenda — o título do
// card nomeia a série. Hover mostra o valor; clique seleciona o mês.
export default function BarrasMensais({
  valores, selecionado, onSelect, detalhe,
}: {
  valores: number[]
  selecionado?: number
  onSelect?: (mes: number) => void
  detalhe?: (mes: number) => string
}) {
  const [hover, setHover] = useState<number | null>(null)

  const W = 720, H = 240
  const ML = 56, MR = 8, MT = 12, MB = 28
  const plotW = W - ML - MR, plotH = H - MT - MB
  const max = Math.max(...valores, 0)
  const passo = max > 0 ? passoRedondo(max, 4) : 1
  const topo = max > 0 ? Math.ceil(max / passo) * passo : 4
  const ticks = Array.from({ length: Math.round(topo / passo) + 1 }, (_, i) => i * passo)
  const banda = plotW / 12
  const larg = Math.min(32, banda * 0.6)
  const y = (v: number) => MT + plotH - (v / topo) * plotH

  const barra = (i: number, v: number) => {
    const x = ML + banda * i + (banda - larg) / 2
    const h = Math.max(0, (v / topo) * plotH)
    const r = Math.min(4, h, larg / 2)
    const base = MT + plotH
    if (h <= 0) return ''
    return `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + larg - r} Q${x + larg},${base - h} ${x + larg},${base - h + r} V${base} Z`
  }

  return (
    <div className="relative w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img"
        aria-label={`Valores por mês: ${valores.map((v, i) => `${MESES_CURTOS[i]} R$ ${fmt(v)}`).join('; ')}`}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={ML} x2={W - MR} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={ML - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="var(--text-3)">
              {fmtCurto(t)}
            </text>
          </g>
        ))}
        {valores.map((v, i) => {
          const ativo = selecionado === undefined || selecionado === i || hover === i
          return (
            <g key={i}>
              <path d={barra(i, v)} fill="var(--accent)" opacity={ativo ? 1 : 0.45} />
              <text x={ML + banda * i + banda / 2} y={H - 8} textAnchor="middle" fontSize={11}
                fill={selecionado === i ? 'var(--text-1)' : 'var(--text-3)'} fontWeight={selecionado === i ? 600 : 400}>
                {MESES_CURTOS[i]}
              </text>
              {/* Área de clique/hover maior que a barra */}
              <rect x={ML + banda * i} y={MT} width={banda} height={plotH + MB} fill="transparent"
                style={{ cursor: onSelect ? 'pointer' : 'default' }}
                onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                onClick={() => onSelect?.(i)} />
            </g>
          )
        })}
      </svg>
      {hover !== null && (
        <div
          className="absolute pointer-events-none text-xs rounded-md px-2.5 py-1.5 border border-[var(--border)] shadow-lg whitespace-nowrap"
          style={{
            left: `${((ML + banda * hover + banda / 2) / W) * 100}%`,
            top: `${(Math.max(MT, y(valores[hover]) - 8) / H) * 100}%`,
            transform: 'translate(-50%, -100%)',
            backgroundColor: 'var(--surface)',
            color: 'var(--text-1)',
          }}
        >
          <p style={{ color: 'var(--text-2)' }}>{MESES_CURTOS[hover]}</p>
          <p className="font-semibold">R$ {fmt(valores[hover])}</p>
          {detalhe && <p style={{ color: 'var(--text-3)' }}>{detalhe(hover)}</p>}
        </div>
      )}
    </div>
  )
}
