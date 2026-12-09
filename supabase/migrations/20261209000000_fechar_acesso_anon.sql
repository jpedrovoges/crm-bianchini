-- Fecha a brecha do SEGURANCA-PENDENTE (caminho A, último passo).
--
-- Desde esta versão o app não acessa mais o banco pelo navegador: toda
-- leitura/gravação passa por Server Actions (app/actions/*.ts) que checam a
-- sessão e o perfil e usam a service role, que ignora RLS. Então a anon key
-- (pública, ia no JS do site) não precisa — e não pode — acessar nada.
--
-- RLS ligado e SEM nenhuma policy + revoke = anon/authenticated bloqueados
-- por completo em todas as tabelas, mesmo que alguém tenha a anon key.
--
-- ATENÇÃO: rodar em produção só DEPOIS do deploy desta versão do app. Com
-- a versão antiga no ar, isto derruba todas as telas.

do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('alter table public.%I force row level security', t.tablename);
  end loop;
end $$;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;

-- Tabelas criadas no futuro também nascem fechadas pra anon/authenticated.
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

notify pgrst, 'reload schema';
