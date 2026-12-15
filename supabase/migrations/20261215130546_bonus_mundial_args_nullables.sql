-- Los argumentos opcionales de las RPC del bonus del Mundial pasan a tener `default null`.
--
-- Por qué: el formulario manda `null` en las preguntas sin responder, pero el esquema
-- generado (`types/database.ts`) declara todos los argumentos como `string` no nullable.
-- El generador no sabe de nulabilidad de argumentos: lo único que expresa es si tienen
-- default, y entonces los marca opcionales (`p_x?: string`). Con esto el cliente deja de
-- mandar `null` y omite la clave; PostgREST no la manda y Postgres usa el default. El
-- resultado en la base es el mismo: `null`.
--
-- Mismo cuerpo, mismo dueño, mismos permisos (`create or replace` los conserva). Solo
-- cambia la firma:
--
-- - `upsert_world_cup_prediction` y `admin_upsert_world_cup_official_results`: las 14
--   respuestas. `p_tournament_id` sigue obligatorio.
-- - `admin_set_world_cup_lock`: `p_lock_at`, que el panel manda vacío si no se eligió
--   fecha.

create or replace function public.upsert_world_cup_prediction(
  p_tournament_id uuid,
  p_champion_team_id uuid default null,
  p_runner_up_team_id uuid default null,
  p_third_place_team_id uuid default null,
  p_top_scorer_text text default null,
  p_best_player_text text default null,
  p_best_goalkeeper_text text default null,
  p_least_goals_conceded_team_id uuid default null,
  p_revelation_team_id uuid default null,
  p_most_assists_text text default null,
  p_most_cards_team_id uuid default null,
  p_will_there_be_hat_trick boolean default null,
  p_argentina_stage text default null,
  p_final_goals integer default null,
  p_best_debutant_team_id uuid default null
)
returns public.world_cup_predictions
language plpgsql
security definer
set search_path to 'public, extensions'
as $function$
declare
  v_uid uuid := auth.uid();
  v_row public.world_cup_predictions;
begin
  if v_uid is null then
    raise exception 'No autenticado';
  end if;

  if public.world_cup_is_locked(p_tournament_id) then
    raise exception 'Predicciones mundialistas bloqueadas para este torneo';
  end if;

  insert into public.world_cup_predictions (
    tournament_id,
    user_id,
    champion_team_id,
    runner_up_team_id,
    third_place_team_id,
    top_scorer_text,
    best_player_text,
    best_goalkeeper_text,
    least_goals_conceded_team_id,
    revelation_team_id,
    most_assists_text,
    most_cards_team_id,
    will_there_be_hat_trick,
    argentina_stage,
    final_goals,
    best_debutant_team_id
  ) values (
    p_tournament_id,
    v_uid,
    p_champion_team_id,
    p_runner_up_team_id,
    p_third_place_team_id,
    p_top_scorer_text,
    p_best_player_text,
    p_best_goalkeeper_text,
    p_least_goals_conceded_team_id,
    p_revelation_team_id,
    p_most_assists_text,
    p_most_cards_team_id,
    p_will_there_be_hat_trick,
    p_argentina_stage,
    p_final_goals,
    p_best_debutant_team_id
  )
  on conflict (tournament_id, user_id)
  do update set
    champion_team_id = excluded.champion_team_id,
    runner_up_team_id = excluded.runner_up_team_id,
    third_place_team_id = excluded.third_place_team_id,
    top_scorer_text = excluded.top_scorer_text,
    best_player_text = excluded.best_player_text,
    best_goalkeeper_text = excluded.best_goalkeeper_text,
    least_goals_conceded_team_id = excluded.least_goals_conceded_team_id,
    revelation_team_id = excluded.revelation_team_id,
    most_assists_text = excluded.most_assists_text,
    most_cards_team_id = excluded.most_cards_team_id,
    will_there_be_hat_trick = excluded.will_there_be_hat_trick,
    argentina_stage = excluded.argentina_stage,
    final_goals = excluded.final_goals,
    best_debutant_team_id = excluded.best_debutant_team_id,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$function$;

create or replace function public.admin_upsert_world_cup_official_results(
  p_tournament_id uuid,
  p_champion_team_id uuid default null,
  p_runner_up_team_id uuid default null,
  p_third_place_team_id uuid default null,
  p_top_scorer_text text default null,
  p_best_player_text text default null,
  p_best_goalkeeper_text text default null,
  p_least_goals_conceded_team_id uuid default null,
  p_revelation_team_id uuid default null,
  p_most_assists_text text default null,
  p_most_cards_team_id uuid default null,
  p_will_there_be_hat_trick boolean default null,
  p_argentina_stage text default null,
  p_final_goals integer default null,
  p_best_debutant_team_id uuid default null
)
returns public.world_cup_official_results
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row public.world_cup_official_results;
begin
  if not public.is_admin() then
    raise exception 'Solo admin';
  end if;

  insert into public.world_cup_official_results (
    tournament_id,
    champion_team_id,
    runner_up_team_id,
    third_place_team_id,
    top_scorer_text,
    best_player_text,
    best_goalkeeper_text,
    least_goals_conceded_team_id,
    revelation_team_id,
    most_assists_text,
    most_cards_team_id,
    will_there_be_hat_trick,
    argentina_stage,
    final_goals,
    best_debutant_team_id,
    published_at,
    published_by
  ) values (
    p_tournament_id,
    p_champion_team_id,
    p_runner_up_team_id,
    p_third_place_team_id,
    p_top_scorer_text,
    p_best_player_text,
    p_best_goalkeeper_text,
    p_least_goals_conceded_team_id,
    p_revelation_team_id,
    p_most_assists_text,
    p_most_cards_team_id,
    p_will_there_be_hat_trick,
    p_argentina_stage,
    p_final_goals,
    p_best_debutant_team_id,
    now(),
    auth.uid()
  )
  on conflict (tournament_id)
  do update set
    champion_team_id = excluded.champion_team_id,
    runner_up_team_id = excluded.runner_up_team_id,
    third_place_team_id = excluded.third_place_team_id,
    top_scorer_text = excluded.top_scorer_text,
    best_player_text = excluded.best_player_text,
    best_goalkeeper_text = excluded.best_goalkeeper_text,
    least_goals_conceded_team_id = excluded.least_goals_conceded_team_id,
    revelation_team_id = excluded.revelation_team_id,
    most_assists_text = excluded.most_assists_text,
    most_cards_team_id = excluded.most_cards_team_id,
    will_there_be_hat_trick = excluded.will_there_be_hat_trick,
    argentina_stage = excluded.argentina_stage,
    final_goals = excluded.final_goals,
    best_debutant_team_id = excluded.best_debutant_team_id,
    published_at = now(),
    published_by = auth.uid(),
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$function$;

create or replace function public.admin_set_world_cup_lock(
  p_tournament_id uuid,
  p_enabled boolean,
  p_lock_at timestamp with time zone default null
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if not public.is_admin() then
    raise exception 'Solo admin';
  end if;

  insert into public.world_cup_bonus_config (tournament_id, enabled, lock_at)
  values (p_tournament_id, coalesce(p_enabled, true), p_lock_at)
  on conflict (tournament_id)
  do update set
    enabled = excluded.enabled,
    lock_at = excluded.lock_at,
    updated_at = now();
end;
$function$;

-- ROLLBACK
-- `create or replace` no puede sacar un default ("cannot remove parameter defaults from
-- existing function"): hay que borrar y recrear, y después devolver los permisos.
--
-- 1. Copiar las tres definiciones de antes de esta migración desde `supabase/schema.sql`
--    (la foto del 14/12) o desde el historial de git: son estos mismos cuerpos con las
--    firmas sin `default`.
-- 2. drop function public.upsert_world_cup_prediction(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid);
--    drop function public.admin_upsert_world_cup_official_results(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid);
--    drop function public.admin_set_world_cup_lock(uuid, boolean, timestamp with time zone);
-- 3. Ejecutar las tres definiciones copiadas.
-- 4. revoke all on function <cada una> from public, anon;
--    grant execute on function <cada una> to authenticated, service_role;
-- 5. El cliente vuelve a necesitar mandar `null` explícito: revertir también el commit.
