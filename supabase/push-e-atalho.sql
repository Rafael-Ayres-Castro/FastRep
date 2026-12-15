-- FastRep: aviso de fim do descanso (Web Push) e atalho "Registrar série" do iPhone.
-- Pode rodar de novo sem problema. Não mexe em nenhuma tabela existente.
--
-- Como funciona
--   push_inscricoes  aparelhos que aceitaram notificações (um por navegador/app instalado)
--   push_agendados   "avisar às 18:03:00": o app grava ao começar o descanso e apaga ao pular
--   treino_contexto  treino em andamento (exercícios, metas e o exercício atual), para o atalho
--   atalho_tokens    código pessoal do atalho (só o hash fica guardado)
--   A cada 5 s o Supabase Cron chama fastrep_disparar_push(): se há aviso vencendo, chama a
--   Edge Function descanso-push, que espera até o segundo certo e envia a notificação.
--   As chaves VAPID ficam no Vault (segredo 'fastrep_vapid'), criadas à parte.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- ---------- Tabelas ----------
create table if not exists public.push_inscricoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table if not exists public.push_agendados (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  enviar_em timestamptz not null,
  titulo text not null default 'Descanso acabou',
  corpo text,
  url text,
  enviado_em timestamptz,     -- pego pelo disparador (em envio)
  entregue_em timestamptz,    -- enviado ao serviço de push
  criado_em timestamptz not null default now()
);
create index if not exists push_agendados_pendentes on public.push_agendados (enviar_em) where enviado_em is null;

create table if not exists public.treino_contexto (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  dados jsonb not null,
  atualizado_em timestamptz not null default now()
);

create table if not exists public.atalho_tokens (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  token_hash text not null unique,
  criado_em timestamptz not null default now(),
  usado_em timestamptz
);

-- ---------- RLS: cada conta só vê o que é seu ----------
do $$
declare t text;
begin
  foreach t in array array['push_inscricoes', 'push_agendados', 'treino_contexto', 'atalho_tokens'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "dono le" on public.%I', t);
    execute format('drop policy if exists "dono cria" on public.%I', t);
    execute format('drop policy if exists "dono altera" on public.%I', t);
    execute format('drop policy if exists "dono apaga" on public.%I', t);
    execute format('create policy "dono le" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy "dono cria" on public.%I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy "dono altera" on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "dono apaga" on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- O mesmo aparelho pode ter entrado com outra conta antes: a inscrição passa para a conta atual.
create or replace function public.fastrep_registrar_push(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sem login'; end if;
  insert into public.push_inscricoes (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth, atualizado_em = now();
end $$;
revoke all on function public.fastrep_registrar_push(text, text, text) from public, anon;
grant execute on function public.fastrep_registrar_push(text, text, text) to authenticated;

-- Chaves VAPID para a Edge Function (só a chave secreta do servidor chega aqui).
create or replace function public.fastrep_vapid()
returns text language sql security definer set search_path = public, vault as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'fastrep_vapid' limit 1
$$;
revoke all on function public.fastrep_vapid() from public, anon, authenticated;
grant execute on function public.fastrep_vapid() to service_role;

-- Pega os avisos que vencem nos próximos 6 s e chama a Edge Function (que espera o segundo certo).
-- Aviso velho (o celular estava sem internet e ele chegou tarde) é descartado.
create or replace function public.fastrep_disparar_push()
returns void language plpgsql security definer set search_path = public, net as $$
declare ids uuid[];
begin
  with vencendo as (
    update public.push_agendados set enviado_em = now()
    where enviado_em is null
      and enviar_em <= now() + interval '6 seconds'
      and enviar_em > now() - interval '2 minutes'
    returning id
  )
  select array_agg(id) into ids from vencendo;
  if ids is null then return; end if;
  perform net.http_post(
    url := 'https://oxakvkbodlmkeaijtodi.supabase.co/functions/v1/descanso-push',
    body := jsonb_build_object('ids', ids),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 20000
  );
end $$;
revoke all on function public.fastrep_disparar_push() from public, anon, authenticated;

-- ---------- Agendamentos ----------
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('fastrep-push-descanso', 'fastrep-limpar-push');
  perform cron.schedule('fastrep-push-descanso', '5 seconds', 'select public.fastrep_disparar_push()');
  perform cron.schedule('fastrep-limpar-push', '17 4 * * *',
    $q$delete from public.push_agendados where enviar_em < now() - interval '1 day'$q$);
end $$;

notify pgrst, 'reload schema';
