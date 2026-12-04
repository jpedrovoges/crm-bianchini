// Imposto da nota fiscal descontado de guias de convênio (Celos, Elo Saúde),
// igual para qualquer beneficiário — não é um percentual que varia por
// lançamento ou por dentista.
export const IMPOSTO_NF_PCT = 11.33

// Split fixo do fechamento de mês para dentista que NÃO participa do rateio:
// do total limpo do dentista no mês (Celos líquido + particular − imposto −
// laboratório), 50% fica com ele e 50% com a clínica. Da metade da clínica,
// 20% vão para Marco Bianchini e 30% formam um pool dividido igualmente
// entre os dentistas participantes do rateio ativos.
export const RATEIO_DENTISTA_PCT = 50
export const RATEIO_MARCO_PCT = 20
export const RATEIO_PARTICIPANTES_PCT = 30

// Comissão da clínica sobre o faturamento particular líquido de um dentista
// participante do rateio (fechamento de mês, Diagrama 3) — aplicada depois
// do IMPOSTO_NF_PCT, é um percentual distinto, não confundir com ele.
export const COMISSAO_MARCO_PCT = 13

// Divisão do pagamento do participante do rateio à clínica: abaixo do
// limite vai tudo pra conta PF; a partir dele, PF_PCT% na PF e o resto na PJ.
export const LIMITE_DIVISAO_PF_PJ = 5000
export const CONTA_PF_PCT = 60
