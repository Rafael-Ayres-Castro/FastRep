-- =====================================================================
-- FastRep: cada conta com os seus dados
-- Rodar UMA vez no Supabase: SQL Editor > New query > colar tudo > Run.
-- Antes, crie sua conta pelo app e troque SEU_EMAIL abaixo pelo email dela.
-- Nenhuma linha é apagada: os treinos que já existem passam a ser dessa conta.
-- =====================================================================

-- 1. Dono de cada linha. O banco preenche sozinho com a conta logada (auth.uid()).
alter table public.series
  add column if not exists user_id uuid references auth.users (id) on delete cascade default auth.uid();
alter table public.exercicios
  add column if not exists user_id uuid references auth.users (id) on delete cascade default auth.uid();

-- 2. Os dados de antes do login passam a ser da sua conta.
do $$
declare
  dono uuid := (select id from auth.users where email = lower('SEU_EMAIL'));
begin
  if dono is null then
    raise exception 'Conta não encontrada: crie a conta pelo app e coloque o email dela no lugar de SEU_EMAIL';
  end if;
  update public.series     set user_id = dono where user_id is null;
  update public.exercicios set user_id = dono where user_id is null;
end $$;

alter table public.series     alter column user_id set not null;
alter table public.exercicios alter column user_id set not null;

-- 3. O nome do exercício passa a ser único por conta (antes era único no app inteiro).
do $$
declare
  r record;
begin
  for r in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.exercicios'::regclass
      and c.contype in ('p', 'u')
      and c.conkey = array[(select attnum from pg_attribute
                            where attrelid = 'public.exercicios'::regclass and attname = 'nome')]::smallint[]
  loop
    execute format('alter table public.exercicios drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.exercicios add constraint exercicios_pkey primary key (user_id, nome);

create index if not exists series_user_id_idx on public.series (user_id);

-- 4. Segurança por linha: cada conta só lê e altera o que é dela.
alter table public.series     enable row level security;
alter table public.exercicios enable row level security;

-- Tira as regras antigas, que deixavam qualquer um com a chave pública ler e gravar.
do $$
declare
  p record;
begin
  for p in
    select policyname, tablename from pg_policies
    where schemaname = 'public' and tablename in ('series', 'exercicios')
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

create policy "series: dono lê"      on public.series for select to authenticated using (user_id = (select auth.uid()));
create policy "series: dono cria"    on public.series for insert to authenticated with check (user_id = (select auth.uid()));
create policy "series: dono altera"  on public.series for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "series: dono apaga"   on public.series for delete to authenticated using (user_id = (select auth.uid()));

create policy "exercicios: dono lê"     on public.exercicios for select to authenticated using (user_id = (select auth.uid()));
create policy "exercicios: dono cria"   on public.exercicios for insert to authenticated with check (user_id = (select auth.uid()));
create policy "exercicios: dono altera" on public.exercicios for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "exercicios: dono apaga"  on public.exercicios for delete to authenticated using (user_id = (select auth.uid()));
