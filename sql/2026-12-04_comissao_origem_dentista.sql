-- Comissão Celos: guarda de qual dentista é cada comissão.
-- Pode rodar quantas vezes precisar: o que já existe é pulado.

begin;

-- 1) Coluna nova
alter table lancamentos
  add column if not exists
  comissao_origem_dentista_id uuid
  references dentistas(id);

-- 2) Índice
create index if not exists
  lancamentos_comissao_origem_idx
  on lancamentos (comissao_origem_dentista_id);

-- 3) Liga as comissões já importadas ao
--    dentista pelo primeiro nome (só se
--    houver exatamente 1 dentista com ele)
update lancamentos l
set comissao_origem_dentista_id =
    m.dentista_id
from (
  select
    l2.id as lancamento_id,
    min(d.id::text)::uuid as dentista_id
  from lancamentos l2
  join dentistas d
    on lower(translate(
         trim(substring(
           l2.descricao
           from 'Comissão Celos - (.*)$'
         )),
         'áàâãéêíóôõúüç',
         'aaaaeeiooouuc'
       ))
     = lower(translate(
         split_part(trim(d.nome), ' ', 1),
         'áàâãéêíóôõúüç',
         'aaaaeeiooouuc'
       ))
  where l2.descricao
        like 'Comissão Celos - %'
    and l2.comissao_origem_dentista_id
        is null
  group by l2.id
  having count(*) = 1
) m
where l.id = m.lancamento_id;

commit;

-- 4) Conferência: aparece como resultado.
--    "origem" vazia = comissão sem vínculo.
select
  l.data,
  l.descricao,
  l.valor,
  d.nome as origem
from lancamentos l
left join dentistas d
  on d.id = l.comissao_origem_dentista_id
where l.descricao like 'Comissão Celos - %'
order by l.data desc;
