-- Ver docs/sql/2026-12-14_seguridad_pronosticos.sql en el repo para el detalle y el rollback.

-- 1. round_scores: sin escritura desde la API
drop policy if exists "Users can insert round scores" on public.round_scores;
drop policy if exists "Users can update round scores" on public.round_scores;

-- 2 y 3. predictions: guard de escritura
create or replace function public.guard_prediction_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_match_date timestamptz;
begin
  -- Solo las escrituras que vienen por la API (PostgREST cambia a estos roles).
  -- El trigger de puntos y el recálculo corren como `postgres` y pasan derecho.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  -- Los puntos los escribe solo la base.
  if tg_op = 'INSERT' then
    new.points := 0;
  else
    new.points := old.points;
  end if;

  -- Un UPDATE que no cambia el pronóstico (p. ej. solo `updated_at`) no se corta.
  if tg_op = 'UPDATE'
     and new.match_id is not distinct from old.match_id
     and new.home_prediction is not distinct from old.home_prediction
     and new.away_prediction is not distinct from old.away_prediction
     and new.qualifier_prediction_id is not distinct from old.qualifier_prediction_id then
    return new;
  end if;

  select m.match_date into v_match_date from public.matches m where m.id = new.match_id;

  if v_match_date is null or now() >= v_match_date then
    return null; -- se descarta la fila, sin error
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_prediction_write on public.predictions;
create trigger trg_guard_prediction_write
  before insert or update on public.predictions
  for each row
  execute function public.guard_prediction_write();

-- 4. Pronósticos ajenos solo con el partido empezado
drop policy if exists "predictions_select_propias_o_partido_empezado" on public.predictions;
create policy "predictions_select_propias_o_partido_empezado"
  on public.predictions
  as restrictive
  for select
  to public
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.matches m
      where m.id = predictions.match_id and m.match_date <= now()
    )
  );

-- 5. Higiene
revoke execute on function public.admin_lock_world_cup_predictions(uuid) from anon;
revoke execute on function public.admin_set_world_cup_lock(uuid, boolean, timestamptz) from anon;
revoke execute on function public.admin_upsert_world_cup_official_results(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid) from anon;
revoke execute on function public.recalculate_world_cup_bonus(uuid) from anon;
revoke execute on function public.upsert_world_cup_prediction(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid) from anon;
revoke execute on function public.get_round_predictions_summary_by_tournament_v2(uuid, integer) from anon;

alter function public.normalize_prediction_text(text) set search_path = '';

drop function if exists public.can_predict(uuid);
drop function if exists public.get_round_predictions_summary_by_tournament(uuid, integer);;
