-- Guias Celos: previsão do que o plano de saúde Celos vai pagar. A recepção
-- lança cada guia conferida (paciente, nº da guia, valor, data de
-- conferência, dentista responsável); o pagamento real continua entrando
-- em `lancamentos` pela importação da planilha da Celos. Substitui a
-- planilha "Fichas Celos" (uma aba por dentista, um bloco por lote).

create table guias_celos (
  id uuid primary key default gen_random_uuid(),
  dentista_id uuid not null references dentistas(id),
  paciente_nome text not null,
  numero_guia text,
  valor numeric(12, 2) not null check (valor > 0),
  data_conferencia date not null,
  created_at timestamptz not null default now()
);

-- Nº de guia é único na Celos; evita lançar/importar a mesma guia duas vezes.
create unique index guias_celos_numero_guia_key on guias_celos (numero_guia) where numero_guia is not null;
create index guias_celos_data_idx on guias_celos (data_conferencia);
create index guias_celos_dentista_idx on guias_celos (dentista_id, data_conferencia);

alter table guias_celos disable row level security;
