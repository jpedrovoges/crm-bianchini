'use client'

import { createContext, useContext, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSession } from '@/app/dashboard/SessionProvider'
import { ABAS, BASE } from './shared'

// Contador do badge de "NF a Fazer": a própria aba informa quantas pendentes
// carregou. O layout persiste entre as abas, então o número continua
// visível ao trocar de aba (como antes, quando tudo era uma página só).
const PendentesNFContext = createContext<(n: number) => void>(() => {})
export function useSetPendentesNF() { return useContext(PendentesNFContext) }

export default function AbasFinanceiro({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const session = useSession()
  const [pendentesNF, setPendentesNF] = useState(0)

  // Só visual: quem barra o acesso é o page.tsx de cada aba (servidor).
  const soNF = session?.role === 'recepcao'
  const abasVisiveis = soNF ? ABAS.filter(a => !a.gestao) : ABAS

  return (
    <PendentesNFContext.Provider value={setPendentesNF}>
      <div>
        <div className="page-header-row mb-6">
          <div>
            <h1 className="page-title">{soNF ? 'NF a Fazer' : 'Financeiro'}</h1>
            <p className="page-subtitle">{soNF ? 'Notas fiscais pendentes de emissão' : 'Receitas, despesas e notas fiscais'}</p>
          </div>
          <nav
            className="flex gap-1 rounded-lg p-1 border border-[var(--border)]"
            style={{ backgroundColor: 'var(--surface-muted)' }}
          >
            {abasVisiveis.map(a => {
              const href = `${BASE}/${a.slug}`
              const ativa = pathname === href || pathname.startsWith(href + '/')
              return (
                <Link
                  key={a.slug}
                  href={href}
                  aria-current={ativa ? 'page' : undefined}
                  className={`px-4 py-1.5 text-sm rounded-md transition-colors ${
                    ativa
                      ? 'bg-[var(--surface)] text-[var(--text-1)] font-medium'
                      : 'text-[var(--text-2)] hover:text-[var(--text-1)]'
                  }`}
                >
                  {a.label}
                  {a.slug === 'nf-a-fazer' && pendentesNF > 0 && (
                    <span className="ml-1.5 text-xs bg-amber-500/20 text-amber-400 px-1.5 py-0.5 rounded-full">
                      {pendentesNF}
                    </span>
                  )}
                </Link>
              )
            })}
          </nav>
        </div>
        {children}
      </div>
    </PendentesNFContext.Provider>
  )
}
