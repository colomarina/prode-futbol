-- Limpieza de esquema (14/12). Sin datos de usuarios en juego: no se borra ninguna fila.
--
-- a. tournament_id obligatorio en matches y rounds. Al 14/12 no había ninguna fila en null.
--    Una fila sin torneo no la ve ninguna pantalla y se mezcla en cualquier query sin scope.
-- b. matches.status afuera. Nadie la lee: el cliente decide con is_finished y match_date.
--    La escribía solo admin_sync_round ('pending' al insertar), así que primero se reescribe
--    la RPC sin esa columna. rounds.status queda (tiene su CHECK y la RPC la sigue llenando).
-- c. Vistas sin uso. general_leaderboard queda: la usa useLeaderboard sin torneo.
-- d. Funciones viejas que nadie llama (ni el cliente ni otra función). calculate_points
--    NO se borra: la llama prediction_points, que es la regla de puntos.
--
-- Sin CASCADE a propósito: si algo dependiera de lo que se borra, falla todo junto.

-- a
alter table public.matches alter column tournament_id set not null;
alter table public.rounds alter column tournament_id set not null;

-- b
create or replace function public.admin_sync_round(
  p_tournament_id uuid,
  p_round_number integer,
  p_round_name text,
  p_matches jsonb,
  p_aliases jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  m jsonb;
  v_existing public.matches%rowtype;
  v_new_date timestamptz;
  v_inserted int := 0;
  v_updated int := 0;
  v_linked int := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_cutoff interval := interval '10 minutes';
begin
  if not public.is_admin() then
    raise exception 'Solo admin' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tournaments where id = p_tournament_id and status = 'active') then
    raise exception 'El torneo no está activo';
  end if;

  insert into public.rounds (tournament_id, round_number, name, status)
  values (p_tournament_id, p_round_number, p_round_name, 'pending')
  on conflict (tournament_id, round_number) do nothing;

  insert into public.team_external_ids (source, external_id, team_id, external_name)
  select 'espn', a->>'external_id', (a->>'team_id')::uuid, a->>'external_name'
  from jsonb_array_elements(coalesce(p_aliases, '[]'::jsonb)) a
  on conflict (source, external_id) do update set team_id = excluded.team_id;

  for m in select * from jsonb_array_elements(p_matches) loop
    v_new_date := (m->>'match_date')::timestamptz;
    if m ? 'existing_id' and m->>'existing_id' is not null then
      select * into v_existing from public.matches
      where id = (m->>'existing_id')::uuid and tournament_id = p_tournament_id;
      if not found then
        v_skipped := v_skipped || jsonb_build_object('external_id', m->>'external_id', 'reason', 'no existe');
        continue;
      end if;
      if date_trunc('minute', v_existing.match_date) is distinct from date_trunc('minute', v_new_date) then
        if now() >= v_existing.match_date - v_cutoff or now() >= v_new_date - v_cutoff then
          v_skipped := v_skipped || jsonb_build_object('external_id', m->>'external_id', 'reason', 'cerrado');
          continue;
        end if;
        update public.matches set match_date = v_new_date,
          external_id = coalesce(external_id, m->>'external_id')
        where id = v_existing.id;
        v_updated := v_updated + 1;
      elsif v_existing.external_id is null then
        update public.matches set external_id = m->>'external_id' where id = v_existing.id;
        v_linked := v_linked + 1;
      end if;
    else
      insert into public.matches (tournament_id, round_number, match_number, home_team_id,
        away_team_id, match_date, is_playoff, playoff_stage, is_finished, external_id)
      values (p_tournament_id, p_round_number, (m->>'match_number')::int,
        (m->>'home_team_id')::uuid, (m->>'away_team_id')::uuid, v_new_date,
        coalesce((m->>'is_playoff')::boolean, false), m->>'playoff_stage', false,
        m->>'external_id');
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'linked', v_linked, 'skipped', v_skipped);
end;
$function$;

alter table public.matches drop constraint matches_status_check;
alter table public.matches drop column status;

-- c
drop view public.general_leaderboard_by_tournament;
drop view public.leaderboard;
drop view public.round_leaderboard;

-- d
drop trigger check_single_open_round on public.rounds; -- estaba deshabilitado
drop function public.validate_single_open_round();
drop function public.debug_match_update(); -- función de trigger sin trigger
drop function public.get_round_predictions_summary(); -- sin scope de torneo
drop function public.get_round_predictions_summary(integer); -- sin scope de torneo

-- ---------------------------------------------------------------------------
-- ROLLBACK
--
-- Las definiciones completas de las vistas, las funciones y el trigger están en
-- supabase/schema.sql, que es la foto de antes de esta migración (commit 562c390).
-- Recrearlas copiando de ahí, y después:
--
-- alter table public.matches alter column tournament_id drop not null;
-- alter table public.rounds alter column tournament_id drop not null;
--
-- alter table public.matches add column status text default 'pending';
-- alter table public.matches add constraint matches_status_check
--   check (status = any (array['pending', 'open', 'closed', 'finished']));
-- -- Los 575 partidos estaban en 'pending' salvo estos 7 (respaldo del 14/12):
-- update public.matches m set status = v.status
-- from (values
--   ('13bbcb38-4bd0-4700-9ceb-1112fc50fccb'::uuid, 'open'),
--   ('3850177c-4d3a-4ea6-8ee9-d02cb39704c5'::uuid, 'open'),
--   ('6c63539a-acb7-4841-afb5-f3c912a679fd'::uuid, 'finished'),
--   ('948cb414-07a2-4e6f-a5a2-1b8c55e310cd'::uuid, 'open'),
--   ('970531ef-4e5a-4b5b-96da-9e4211d53dce'::uuid, 'finished'),
--   ('bdeec4ab-50e5-4934-9d27-7312702ee809'::uuid, 'open'),
--   ('d33e4eb2-db56-4fc1-99d8-f7554637605e'::uuid, 'open')
-- ) v(id, status)
-- where m.id = v.id;
--
-- admin_sync_round: volver a la versión de
-- supabase/migrations/20261128175005_admin_sync_round_linked_y_minuto.sql
-- (inserta status 'pending' en matches).
--
-- alter table public.rounds disable trigger check_single_open_round; -- después de recrearlo
