-- Seguridad de pronósticos y puntos: lo que la UI prometía y la base no hacía cumplir.
--
-- Aplicada en producción el 2026-12-14 (migración `seguridad_pronosticos`).
-- Este archivo es el registro de lo aplicado: el repo no corre migraciones.
--
-- La app habla directo con Supabase con la clave pública, así que cualquier guard del
-- cliente se saltea con un `fetch`. El inventario del 14/12 mostró cuatro agujeros:
--
-- 1. `round_scores` se podía escribir desde la API (policies de INSERT/UPDATE para el
--    propio usuario). La tabla de posiciones suma de ahí: con un PATCH alguien se ponía
--    primero. El cliente no escribe nunca esa tabla.
-- 2. `predictions.points` lo podía cambiar el dueño (la policy de UPDATE solo mira
--    `user_id`). El recálculo de la fecha suma esos puntos a `round_scores`.
-- 3. El cierre de pronósticos era solo de la UI: se podía pronosticar con el partido en
--    juego o terminado.
-- 4. Los pronósticos ajenos se leían antes de que empezara el partido.
--
-- Lo que NO se toca, y por qué es seguro: el trigger de puntos
-- (`update_prediction_points`) y el recálculo (`admin_recalculate_scores` →
-- `_recalculate_scores` → `_refresh_round_scores`) son SECURITY DEFINER con dueño
-- `postgres`, que tiene BYPASSRLS y es dueño de las tablas (sin FORCE RLS). No los
-- afectan las policies, y dentro de ellos `current_user` es `postgres`, así que el
-- guard de abajo no corre.

-- 1. round_scores: sin escritura desde la API ---------------------------------
drop policy if exists "Users can insert round scores" on public.round_scores;
drop policy if exists "Users can update round scores" on public.round_scores;

-- 2 y 3. predictions: guard de escritura -----------------------------------------
-- Un trigger y no una policy: el guardado es un upsert batch, y una policy que rechaza
-- una fila tira abajo el batch entero. Un BEFORE ... FOR EACH ROW que devuelve NULL
-- descarta solo esa fila, sin error. En un upsert, BEFORE INSERT corre antes de
-- resolver el conflicto, así que también cubre la rama de UPDATE.
--
-- El corte es al inicio del partido y no 10 minutos antes como en la UI
-- (`PREDICTION_CUTOFF_MINUTES`): la UI usa el reloj del dispositivo, y si la base
-- cortara igual, un reloj atrasado vería "guardado" y perdería filas. Los 10 minutos
-- quedan de margen; el agujero real (pronosticar con el partido en juego) se cierra.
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

-- 4. Pronósticos ajenos solo con el partido empezado ------------------------------
-- RESTRICTIVE: se combina con AND con la lectura pública que ya existe, sin tocarla.
-- Sin excepción para admin: el progreso de `/admin/fechas` va por la `_v2`, que es
-- SECURITY DEFINER, y el admin también juega.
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

-- 5. Higiene ----------------------------------------------------------------------
-- SECURITY DEFINER que no sirven sin login (todas chequean auth.uid() o is_admin()).
-- El EXECUTE de anon venía de PUBLIC (`=X` en proacl), no de un grant a anon: por eso
-- se revoca de PUBLIC. authenticated conserva su grant explícito. (Se aplicó en dos
-- migraciones: `seguridad_pronosticos` revocaba de anon y no alcanzaba;
-- `seguridad_pronosticos_revoke_public` lo corrigió.)
revoke execute on function public.admin_lock_world_cup_predictions(uuid) from public;
revoke execute on function public.admin_set_world_cup_lock(uuid, boolean, timestamptz) from public;
revoke execute on function public.admin_upsert_world_cup_official_results(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid) from public;
revoke execute on function public.recalculate_world_cup_bonus(uuid) from public;
revoke execute on function public.upsert_world_cup_prediction(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid) from public;
revoke execute on function public.get_round_predictions_summary_by_tournament_v2(uuid, integer) from public;

-- Usa `extensions.unaccent` calificado; el resto es pg_catalog.
alter function public.normalize_prediction_text(text) set search_path = '';

-- `can_predict` cortaba 1 hora antes, no la llamaba nadie y contradecía la regla real.
drop function if exists public.can_predict(uuid);

-- La v1 del progreso no es SECURITY DEFINER: con la policy de arriba contaría solo los
-- pronósticos propios en partidos futuros, sin error. El cliente usa solo la `_v2`.
drop function if exists public.get_round_predictions_summary_by_tournament(uuid, integer);


-- =================================================================================
-- ROLLBACK (no correr salvo que haga falta deshacer)
-- =================================================================================
/*
drop trigger if exists trg_guard_prediction_write on public.predictions;
drop function if exists public.guard_prediction_write();

drop policy if exists "predictions_select_propias_o_partido_empezado" on public.predictions;

create policy "Users can insert round scores" on public.round_scores
  for insert to authenticated
  with check (((select auth.uid() as uid) = user_id) or is_admin());
create policy "Users can update round scores" on public.round_scores
  for update to authenticated
  using (((select auth.uid() as uid) = user_id) or is_admin());

grant execute on function public.admin_lock_world_cup_predictions(uuid) to public;
grant execute on function public.admin_set_world_cup_lock(uuid, boolean, timestamptz) to public;
grant execute on function public.admin_upsert_world_cup_official_results(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid) to public;
grant execute on function public.recalculate_world_cup_bonus(uuid) to public;
grant execute on function public.upsert_world_cup_prediction(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid) to public;
grant execute on function public.get_round_predictions_summary_by_tournament_v2(uuid, integer) to public;

alter function public.normalize_prediction_text(text) reset search_path;

create or replace function public.can_predict(match_id uuid)
 returns boolean language plpgsql set search_path to 'public, extensions'
as $function$
declare
  match_date timestamp with time zone;
  cutoff_time timestamp with time zone;
begin
  select m.match_date into match_date from matches m where m.id = match_id;
  cutoff_time := match_date - interval '1 hour';
  return now() < cutoff_time;
end;
$function$;

create or replace function public.get_round_predictions_summary_by_tournament(
  p_tournament_id uuid, p_round_num integer default null::integer
)
 returns table(round_number integer, user_id uuid, user_name text, total_matches integer,
               predicted_count integer, missing_matches integer[], progress numeric)
 language plpgsql set search_path to 'public, extensions'
as $function$
declare
  v_round_num integer;
begin
  if p_round_num is null then
    select r.round_number into v_round_num from public.rounds r
    where r.status = 'open' and r.tournament_id = p_tournament_id limit 1;
  else
    v_round_num := p_round_num;
  end if;

  if v_round_num is null then
    return;
  end if;

  return query
  with round_matches as (
    select m.id, m.match_number from public.matches m
    where m.round_number = v_round_num and m.tournament_id = p_tournament_id
    order by m.match_number
  ),
  match_count as (select count(*) as total from round_matches),
  user_predictions as (
    select p.id as user_id,
      coalesce(p.full_name, p.username, 'Usuario')::text as user_name,
      coalesce(count(distinct pr.id), 0)::integer as pred_count,
      array_agg(distinct rm.match_number order by rm.match_number)
        filter (where pr.id is not null) as predicted_matches
    from public.profiles p
    cross join match_count mc
    left join round_matches rm on true
    left join public.predictions pr on pr.user_id = p.id and pr.match_id = rm.id
    group by p.id, p.username, p.full_name
  )
  select v_round_num, up.user_id, up.user_name,
    (select mc.total from match_count mc)::integer, up.pred_count,
    array(select rm2.match_number from round_matches rm2
          where rm2.match_number not in (
            select unnest(coalesce(up.predicted_matches, array[]::integer[])))
          order by rm2.match_number),
    case when (select mc.total from match_count mc) > 0
      then round((up.pred_count::numeric / (select mc.total from match_count mc)::numeric) * 100, 2)
      else 0 end
  from user_predictions up
  order by up.user_name;
end;
$function$;
*/
