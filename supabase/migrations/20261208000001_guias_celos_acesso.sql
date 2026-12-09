-- Garante o acesso do app à guias_celos no mesmo modelo das demais tabelas
-- (RLS desligado, acesso pela anon key). Em produção a tabela ficou com RLS
-- ligado e sem policy — projetos Supabase novos ligam RLS automaticamente em
-- toda tabela criada —, o que barrava todo insert ("new row violates
-- row-level security policy"). Idempotente: pode rodar mais de uma vez.
alter table guias_celos disable row level security;
grant select, insert, update, delete on table guias_celos to anon, authenticated;
notify pgrst, 'reload schema';
