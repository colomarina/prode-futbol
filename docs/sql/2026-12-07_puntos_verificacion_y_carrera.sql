-- Puntos: arreglo de la carrera del trigger, verificación y recálculo por torneo.
--
-- Aplicada en producción el 2026-12-07 (migración `puntos_verificacion_y_carrera`).
-- Este archivo es el registro de lo aplicado: el repo no corre migraciones.
--
-- El bug: al cargar varios resultados de una fecha a la vez (el panel los guardaba
-- con Promise.all), cada UPDATE de `matches` disparaba el trigger en su propia
-- transacción. Cada una sumaba el total de la fecha sin ver los puntos que estaba
-- escribiendo la otra, y la que terminaba última dejaba un total viejo. Pasó en
-- clausura-2026, fecha 19: tres jugadores quedaron con 0.

-- 1. Fuente única de los puntos de un pronóstico ------------------------------
-- La usan el trigger, la verificación y el recálculo: si cambia la regla, cambia
-- en un solo lugar y los tres siguen de acuerdo.
create or replace function public.prediction_points(
  p_home_pred integer,
  p_away_pred integer,
  p_qualifier_pred uuid,
  p_home_real integer,
  p_away_real integer,
  p_is_playoff boolean,
  p_qualifier_real uuid
) returns integer
language sql
stable
set search_path = ''
as $$
  select public.calculate_points(p_home_pred, p_away_pred, p_home_real, p_away_real)
    + case
        when p_is_playoff and p_qualifier_real is not null
             and p_qualifier_pred = p_qualifier_real
        then 1 else 0
      end
$$;

-- 2. Serializar el cálculo por (torneo, fecha) ---------------------------------
-- Lock transaccional: se libera solo al commit. La segunda transacción espera, y
-- como en READ COMMITTED cada sentencia de plpgsql toma un snapshot nuevo, al
-- seguir ya ve los puntos que escribió la primera.
create or replace function public._lock_round_scores(p_tournament_id uuid, p_round_number integer)
returns void
language sql
set search_path = ''
as $$
  select pg_advisory_xact_lock(
    hashtextextended('round_scores:' || p_tournament_id::text || ':' || p_round_number::text, 0)
  )
$$;

-- 3. Rehacer los totales de una fecha a partir de los pronósticos -------------
create or replace function public._refresh_round_scores(p_tournament_id uuid, p_round_number integer)
returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into public.round_scores (user_id, tournament_id, round_number, total_points)
  select p.user_id, p_tournament_id, p_round_number, coalesce(sum(p.points), 0)
  from public.predictions p
  join public.matches m on m.id = p.match_id
  where m.tournament_id = p_tournament_id
    and m.round_number = p_round_number
  group by p.user_id
  on conflict (user_id, tournament_id, round_number)
  do update set total_points = excluded.total_points
  where public.round_scores.total_points is distinct from excluded.total_points;

  -- Filas de quien ya no tiene pronósticos en la fecha: valen 0.
  update public.round_scores rs
  set total_points = 0
  where rs.tournament_id = p_tournament_id
    and rs.round_number = p_round_number
    and rs.total_points is distinct from 0
    and not exists (
      select 1 from public.predictions p
      join public.matches m on m.id = p.match_id
      where p.user_id = rs.user_id
        and m.tournament_id = p_tournament_id
        and m.round_number = p_round_number
    );
end;
$$;

-- 4. Trigger: mismo comportamiento, ahora con lock ----------------------------
create or replace function public.update_prediction_points()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  if new.is_finished = true
     and new.home_score is not null
     and new.away_score is not null
     and new.tournament_id is not null then

    perform public._lock_round_scores(new.tournament_id, new.round_number);

    update public.predictions p
    set points = public.prediction_points(
      p.home_prediction, p.away_prediction, p.qualifier_prediction_id,
      new.home_score, new.away_score, new.is_playoff, new.qualifier_team_id
    )
    where p.match_id = new.id
      and (
        old.home_score is distinct from new.home_score
        or old.away_score is distinct from new.away_score
        or old.is_finished is distinct from new.is_finished
        or old.qualifier_team_id is distinct from new.qualifier_team_id
        or old.is_playoff is distinct from new.is_playoff
      );

    perform public._refresh_round_scores(new.tournament_id, new.round_number);
  end if;

  return new;
end;
$$;

-- 5. Diferencias entre lo guardado y lo que corresponde -----------------------
-- Una fila por (fecha, jugador) donde el total guardado no coincide o algún
-- pronóstico tiene puntos distintos de los que da la regla. Sin resultado
-- cargado, lo que corresponde es NULL.
create or replace function public._score_differences(p_tournament_id uuid)
returns table (
  round_number integer,
  user_id uuid,
  username text,
  stored_total integer,
  expected_total integer,
  wrong_predictions integer
)
language sql
stable
set search_path = ''
as $$
  with per_prediction as (
    select
      m.round_number,
      p.user_id,
      p.points as stored,
      case
        when m.is_finished and m.home_score is not null and m.away_score is not null
        then public.prediction_points(
          p.home_prediction, p.away_prediction, p.qualifier_prediction_id,
          m.home_score, m.away_score, m.is_playoff, m.qualifier_team_id
        )
      end as expected
    from public.predictions p
    join public.matches m on m.id = p.match_id
    where m.tournament_id = p_tournament_id
  ),
  per_round as (
    select
      round_number,
      user_id,
      coalesce(sum(expected), 0)::integer as expected_total,
      count(*) filter (where stored is distinct from expected)::integer as wrong_predictions
    from per_prediction
    group by round_number, user_id
  ),
  stored as (
    select rs.round_number, rs.user_id, rs.total_points
    from public.round_scores rs
    where rs.tournament_id = p_tournament_id
  )
  select
    coalesce(r.round_number, s.round_number) as round_number,
    coalesce(r.user_id, s.user_id) as user_id,
    pr.username,
    s.total_points as stored_total,
    coalesce(r.expected_total, 0) as expected_total,
    coalesce(r.wrong_predictions, 0) as wrong_predictions
  from per_round r
  full join stored s on s.round_number = r.round_number and s.user_id = r.user_id
  left join public.profiles pr on pr.id = coalesce(r.user_id, s.user_id)
  where coalesce(s.total_points, 0) <> coalesce(r.expected_total, 0)
     or coalesce(r.wrong_predictions, 0) > 0
  order by 1, 3
$$;

-- 6. Recalcular un torneo ------------------------------------------------------
create or replace function public._recalculate_scores(p_tournament_id uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_round integer;
  v_differences integer;
  v_predictions integer := 0;
  v_count integer;
begin
  select count(*) into v_differences from public._score_differences(p_tournament_id);

  for v_round in
    select distinct m.round_number from public.matches m where m.tournament_id = p_tournament_id
    union
    select distinct rs.round_number from public.round_scores rs where rs.tournament_id = p_tournament_id
    order by 1
  loop
    perform public._lock_round_scores(p_tournament_id, v_round);

    update public.predictions p
    set points = case
      when m.is_finished and m.home_score is not null and m.away_score is not null
      then public.prediction_points(
        p.home_prediction, p.away_prediction, p.qualifier_prediction_id,
        m.home_score, m.away_score, m.is_playoff, m.qualifier_team_id
      )
    end
    from public.matches m
    where m.id = p.match_id
      and m.tournament_id = p_tournament_id
      and m.round_number = v_round
      and p.points is distinct from case
        when m.is_finished and m.home_score is not null and m.away_score is not null
        then public.prediction_points(
          p.home_prediction, p.away_prediction, p.qualifier_prediction_id,
          m.home_score, m.away_score, m.is_playoff, m.qualifier_team_id
        )
      end;

    get diagnostics v_count = row_count;
    v_predictions := v_predictions + v_count;

    perform public._refresh_round_scores(p_tournament_id, v_round);
  end loop;

  return jsonb_build_object(
    'differences_found', v_differences,
    'predictions_fixed', v_predictions,
    'differences_left', (select count(*) from public._score_differences(p_tournament_id))
  );
end;
$$;

-- 7. Lo que llama el cliente: exige admin -------------------------------------
create or replace function public.admin_verify_scores(p_tournament_id uuid)
returns table (
  round_number integer,
  user_id uuid,
  username text,
  stored_total integer,
  expected_total integer,
  wrong_predictions integer
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Solo admin' using errcode = '42501';
  end if;
  return query select * from public._score_differences(p_tournament_id);
end;
$$;

create or replace function public.admin_recalculate_scores(p_tournament_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Solo admin' using errcode = '42501';
  end if;
  return public._recalculate_scores(p_tournament_id);
end;
$$;

-- 8. Permisos -----------------------------------------------------------------
revoke all on function public._lock_round_scores(uuid, integer) from public, anon, authenticated;
revoke all on function public._refresh_round_scores(uuid, integer) from public, anon, authenticated;
revoke all on function public._score_differences(uuid) from public, anon, authenticated;
revoke all on function public._recalculate_scores(uuid) from public, anon, authenticated;
revoke all on function public.admin_verify_scores(uuid) from public, anon;
revoke all on function public.admin_recalculate_scores(uuid) from public, anon;
grant execute on function public.admin_verify_scores(uuid) to authenticated;
grant execute on function public.admin_recalculate_scores(uuid) to authenticated;

-- 9. Funciones viejas: sin scope de torneo y rotas --------------------------
-- Usaban ON CONFLICT (user_id, round_number), una clave única que ya no existe,
-- y filtraban por número de fecha sin torneo. Nadie las llama.
drop function if exists public.recalculate_round(integer);
drop function if exists public.recalculate_round_scores(integer);
drop function if exists public.reset_round(integer);
drop function if exists public.update_predictions_on_match_finished();
