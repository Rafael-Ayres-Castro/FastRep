-- =====================================================================
-- FastRep: Planos de Desenvolvimento e progressão automática
-- Rodar UMA vez no Supabase: SQL Editor > New query > colar tudo > Run.
-- Pode rodar de novo sem problema (tudo é "if not exists").
-- Nenhuma linha existente é apagada ou alterada: só cria tabelas e acrescenta colunas.
-- Enquanto isto não roda, o app guarda o plano e as recomendações só no aparelho e
-- envia tudo sozinho assim que as tabelas aparecerem.
--
-- Mapa do modelo pedido → tabelas daqui:
--   DevelopmentPlan           → planos
--   WorkoutTemplate           → plano_treinos
--   Exercise                  → exercicios (já existia; o nome liga ao plano)
--   PlanExercise              → plano_exercicios
--   WorkoutSession            → sessoes
--   ExerciseSession           → exercicio_sessoes
--   ExerciseSet               → series (já existia; ganhou colunas de meta, tipo e RIR)
--   ProgressionRecommendation → recomendacoes
--   GoalRevision              → revisoes_meta
-- =====================================================================

-- ---------- Planos ----------
create table if not exists public.planos (
  id                  uuid primary key,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nome                text not null check (char_length(nome) between 1 and 120),
  descricao           text check (descricao is null or char_length(descricao) <= 1000),
  objetivo            text check (objetivo is null or char_length(objetivo) <= 200),
  estrategia          text check (estrategia is null or char_length(estrategia) <= 120),
  inicio              date not null,
  fim                 date not null,
  semanas             integer not null check (semanas between 1 and 104),
  por_semana          integer not null check (por_semana between 1 and 14),
  divisao             text not null default 'ABCD',
  peso_inicial        numeric(6, 2) check (peso_inicial is null or peso_inicial > 0),
  peso_desejado       numeric(6, 2) check (peso_desejado is null or peso_desejado > 0),
  status              text not null default 'planejado'
                        check (status in ('planejado', 'ativo', 'pausado', 'concluido', 'cancelado')),
  pausado_em          timestamptz,
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  check (fim >= inicio)
);
create index if not exists planos_user_idx on public.planos (user_id, status);

-- ---------- Treinos do plano (A, B, C, D) ----------
create table if not exists public.plano_treinos (
  id                  uuid primary key,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  plano_id            uuid not null references public.planos (id) on delete cascade,
  codigo              text not null check (codigo in ('A', 'B', 'C', 'D')),
  nome                text not null,
  dia_semana          smallint check (dia_semana is null or dia_semana between 0 and 6),   -- 0 = domingo
  ordem               smallint not null default 0,
  atualizado_em       timestamptz not null default now(),
  unique (plano_id, codigo)
);
create index if not exists plano_treinos_user_idx on public.plano_treinos (user_id);

-- ---------- Exercícios do plano, com toda a configuração de progressão ----------
create table if not exists public.plano_exercicios (
  id                  uuid primary key,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  plano_id            uuid not null references public.planos (id) on delete cascade,
  treino              text not null check (treino in ('A', 'B', 'C', 'D')),
  nome                text not null check (char_length(nome) between 1 and 120),   -- liga a exercicios.nome e series.exercicio
  grupo_muscular      text,
  equipamento         text,
  tipo_exercicio      text check (tipo_exercicio is null or tipo_exercicio in ('composto', 'isolado')),
  modo_carga          text not null default 'maquina' check (modo_carga in ('total', 'lado', 'halter', 'maquina')),
  carga_inicial       numeric(7, 3) not null check (carga_inicial > 0),
  carga_meta          numeric(7, 3) not null check (carga_meta > 0),
  incremento          numeric(6, 3) not null default 2.5 check (incremento > 0),
  cargas_disponiveis  numeric(7, 3)[],
  series              smallint not null default 3 check (series between 1 and 10),
  reps_min            smallint not null check (reps_min > 0),
  reps_max            smallint not null check (reps_max >= reps_min),
  progressao_reps     smallint not null default 2 check (progressao_reps >= 1),
  descanso_seg        integer not null default 180 check (descanso_seg between 0 and 3600),
  limiar_estagnacao   smallint not null default 3 check (limiar_estagnacao >= 1),
  limite_queda        smallint not null default 3 check (limite_queda >= 0),
  permite_falha       boolean not null default true,
  grupo_alternativo   text,             -- mesmo texto = exercícios alternativos entre si (leg press)
  ordem               smallint not null default 0,
  carga_confirmada    boolean not null default true,
  incremento_confirmado boolean not null default false,
  ativo               boolean not null default true,
  atualizado_em       timestamptz not null default now()
);
create index if not exists plano_exercicios_plano_idx on public.plano_exercicios (plano_id, treino, ordem);
create index if not exists plano_exercicios_user_idx on public.plano_exercicios (user_id);

-- ---------- Sessões de treino ----------
create table if not exists public.sessoes (
  id                  uuid primary key,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  plano_id            uuid references public.planos (id) on delete set null,
  treino              text not null check (treino in ('A', 'B', 'C', 'D')),
  data_prevista       date,
  semana              smallint,
  inicio              timestamptz not null,
  fim                 timestamptz,
  status              text not null default 'em_andamento'
                        check (status in ('em_andamento', 'concluida', 'cancelada')),
  duracao_seg         integer check (duracao_seg is null or duracao_seg >= 0),
  notas               text check (notas is null or char_length(notas) <= 1000),
  atualizado_em       timestamptz not null default now()
);
create index if not exists sessoes_user_idx on public.sessoes (user_id, inicio desc);
create index if not exists sessoes_plano_idx on public.sessoes (plano_id, inicio);

-- ---------- Cada exercício dentro de uma sessão (as metas daquele dia ficam guardadas) ----------
create table if not exists public.exercicio_sessoes (
  id                  uuid primary key,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  sessao_id           uuid not null references public.sessoes (id) on delete cascade,
  plano_exercicio_id  uuid not null references public.plano_exercicios (id) on delete cascade,
  plano_id            uuid references public.planos (id) on delete set null,
  carga_recomendada   numeric(7, 3),
  reps_recomendadas   smallint[],
  tecnica_ok          boolean not null default true,
  esforco_ok          boolean not null default true,
  fadiga              boolean not null default false,
  dor                 boolean not null default false,
  concluido_em        timestamptz,
  notas               text check (notas is null or char_length(notas) <= 500),
  atualizado_em       timestamptz not null default now(),
  unique (sessao_id, plano_exercicio_id)    -- concluir de novo não duplica
);
create index if not exists exercicio_sessoes_pe_idx on public.exercicio_sessoes (plano_exercicio_id);
create index if not exists exercicio_sessoes_user_idx on public.exercicio_sessoes (user_id);

-- ---------- Recomendação gerada para a próxima sessão (uma por exercício da sessão) ----------
create table if not exists public.recomendacoes (
  id                  uuid primary key,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  exercicio_sessao_id uuid not null unique references public.exercicio_sessoes (id) on delete cascade,
  plano_exercicio_id  uuid not null references public.plano_exercicios (id) on delete cascade,
  plano_id            uuid references public.planos (id) on delete set null,
  acao                text not null,
  carga_atual         numeric(7, 3),
  carga_proxima       numeric(7, 3),
  reps_atuais         smallint[],
  reps_proximas       smallint[],
  motivo              text,
  requer_revisao      boolean not null default false,
  versao_algoritmo    text not null,
  carga_escolhida     numeric(7, 3),       -- o que o usuário decidiu, se mudou a sugestão
  reps_escolhidas     smallint[],
  decisao             text not null default 'pendente' check (decisao in ('pendente', 'aceita', 'ajustada')),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now()
);
create index if not exists recomendacoes_pe_idx on public.recomendacoes (plano_exercicio_id, criado_em desc);
create index if not exists recomendacoes_user_idx on public.recomendacoes (user_id);

-- ---------- Histórico das metas (a original nunca se perde) ----------
create table if not exists public.revisoes_meta (
  id                  uuid primary key,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  plano_exercicio_id  uuid not null references public.plano_exercicios (id) on delete cascade,
  meta_anterior       numeric(7, 3) not null,
  meta_nova           numeric(7, 3) not null,
  motivo              text check (motivo is null or char_length(motivo) <= 300),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now()
);
create index if not exists revisoes_meta_user_idx on public.revisoes_meta (user_id);

-- ---------- Séries: o mesmo registro de sempre, agora com a meta do dia e o tipo ----------
alter table public.series add column if not exists sessao_id          uuid references public.sessoes (id) on delete set null;
alter table public.series add column if not exists plano_exercicio_id uuid references public.plano_exercicios (id) on delete set null;
alter table public.series add column if not exists tipo               text not null default 'trabalho' check (tipo in ('trabalho', 'aquecimento'));
alter table public.series add column if not exists carga_alvo         numeric(7, 3);
alter table public.series add column if not exists reps_alvo          smallint;
alter table public.series add column if not exists rir                smallint check (rir is null or rir between 0 and 10);
alter table public.series add column if not exists qualidade          text check (qualidade is null or qualidade in ('boa', 'ruim'));
alter table public.series add column if not exists nota               text check (nota is null or char_length(nota) <= 200);
create index if not exists series_sessao_idx on public.series (sessao_id);

-- ---------- Segurança por linha: cada conta só vê e altera o que é dela ----------
do $$
declare
  t text;
begin
  foreach t in array array['planos', 'plano_treinos', 'plano_exercicios', 'sessoes', 'exercicio_sessoes', 'recomendacoes', 'revisoes_meta']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "%s: dono lê" on public.%I', t, t);
    execute format('drop policy if exists "%s: dono cria" on public.%I', t, t);
    execute format('drop policy if exists "%s: dono altera" on public.%I', t, t);
    execute format('drop policy if exists "%s: dono apaga" on public.%I', t, t);
    execute format('create policy "%s: dono lê" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t, t);
    execute format('create policy "%s: dono cria" on public.%I for insert to authenticated with check (user_id = (select auth.uid()))', t, t);
    execute format('create policy "%s: dono altera" on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t, t);
    execute format('create policy "%s: dono apaga" on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t, t);
  end loop;
end $$;

-- Faz a API enxergar as tabelas e colunas novas na hora.
notify pgrst, 'reload schema';
