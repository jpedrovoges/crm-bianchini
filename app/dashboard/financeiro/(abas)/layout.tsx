import AbasFinanceiro from '../_components/AbasFinanceiro'

// Grupo de rotas (abas): o layout com a barra de abas vale só para as abas,
// não para /dashboard/financeiro/[dentistaId]. Sem checagem de acesso aqui:
// layouts não re-renderizam ao navegar entre abas, então cada page.tsx
// chama exigirPagina().
export default function FinanceiroAbasLayout({ children }: { children: React.ReactNode }) {
  return <AbasFinanceiro>{children}</AbasFinanceiro>
}
