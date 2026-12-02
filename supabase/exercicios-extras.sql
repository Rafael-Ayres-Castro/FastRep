-- =====================================================================
-- FastRep: foto, descanso e notas de cada exercício
-- Rodar UMA vez no Supabase: SQL Editor > New query > colar tudo > Run.
-- Só acrescenta colunas; nenhuma linha é apagada ou alterada.
-- Enquanto isto não roda, o app guarda foto, descanso e notas só no aparelho.
-- =====================================================================

alter table public.exercicios add column if not exists descanso_seg integer check (descanso_seg is null or descanso_seg between 0 and 3600);
alter table public.exercicios add column if not exists nota text check (nota is null or char_length(nota) <= 200);
-- Miniatura JPEG (360 px) em data URL, cerca de 20–40 KB.
alter table public.exercicios add column if not exists foto text check (foto is null or char_length(foto) <= 300000);

-- Faz a API enxergar as colunas novas na hora.
notify pgrst, 'reload schema';
