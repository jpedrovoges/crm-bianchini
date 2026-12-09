-- Limite de tentativas de login (contra força bruta). Fica no banco porque
-- na Vercel cada requisição pode cair numa instância diferente — contador
-- em memória não funcionaria. Só o servidor (service role) acessa.
create table login_tentativas (
  id bigint generated always as identity primary key,
  username text not null,
  ip text not null,
  sucesso boolean not null,
  criado_em timestamptz not null default now()
);

create index login_tentativas_username_idx on login_tentativas (username, criado_em);
create index login_tentativas_ip_idx on login_tentativas (ip, criado_em);

alter table login_tentativas enable row level security;
alter table login_tentativas force row level security;
revoke all on table login_tentativas from anon, authenticated;
revoke all on sequence login_tentativas_id_seq from anon, authenticated;
