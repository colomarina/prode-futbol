


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE OR REPLACE FUNCTION "public"."_lock_round_scores"("p_tournament_id" "uuid", "p_round_number" integer) RETURNS "void"
    LANGUAGE "sql"
    SET "search_path" TO ''
    AS $$
  select pg_advisory_xact_lock(
    hashtextextended('round_scores:' || p_tournament_id::text || ':' || p_round_number::text, 0)
  )
$$;


ALTER FUNCTION "public"."_lock_round_scores"("p_tournament_id" "uuid", "p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_recalculate_scores"("p_tournament_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."_recalculate_scores"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_refresh_round_scores"("p_tournament_id" "uuid", "p_round_number" integer) RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."_refresh_round_scores"("p_tournament_id" "uuid", "p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_round_collides_with_other_tournament"("p_tournament_id" "uuid", "p_round_number" integer) RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
select exists (
  select 1
  from public.rounds r_current
  join public.rounds r_other
    on r_other.round_number = r_current.round_number
   and r_other.tournament_id <> r_current.tournament_id
  where r_current.tournament_id = p_tournament_id
    and r_current.round_number = p_round_number
);
$$;


ALTER FUNCTION "public"."_round_collides_with_other_tournament"("p_tournament_id" "uuid", "p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_score_differences"("p_tournament_id" "uuid") RETURNS TABLE("round_number" integer, "user_id" "uuid", "username" "text", "stored_total" integer, "expected_total" integer, "wrong_predictions" integer)
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."_score_differences"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."admin_lock_world_cup_predictions"("p_tournament_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if not public.is_admin() then
    raise exception 'Solo admin';
  end if;

  insert into public.world_cup_bonus_config (tournament_id, enabled, is_locked, locked_at, locked_by)
  values (p_tournament_id, true, true, now(), auth.uid())
  on conflict (tournament_id)
  do update set
    is_locked = true,
    locked_at = now(),
    locked_by = auth.uid(),
    updated_at = now();
end;
$$;


ALTER FUNCTION "public"."admin_lock_world_cup_predictions"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."admin_recalculate_scores"("p_tournament_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if not public.is_admin() then
    raise exception 'Solo admin' using errcode = '42501';
  end if;
  return public._recalculate_scores(p_tournament_id);
end;
$$;


ALTER FUNCTION "public"."admin_recalculate_scores"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."admin_set_world_cup_lock"("p_tournament_id" "uuid", "p_enabled" boolean, "p_lock_at" timestamp with time zone) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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
$$;


ALTER FUNCTION "public"."admin_set_world_cup_lock"("p_tournament_id" "uuid", "p_enabled" boolean, "p_lock_at" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."admin_sync_round"("p_tournament_id" "uuid", "p_round_number" integer, "p_round_name" "text", "p_matches" "jsonb", "p_aliases" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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
        away_team_id, match_date, is_playoff, playoff_stage, status, is_finished, external_id)
      values (p_tournament_id, p_round_number, (m->>'match_number')::int,
        (m->>'home_team_id')::uuid, (m->>'away_team_id')::uuid, v_new_date,
        coalesce((m->>'is_playoff')::boolean, false), m->>'playoff_stage', 'pending', false,
        m->>'external_id');
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'linked', v_linked, 'skipped', v_skipped);
end;
$$;


ALTER FUNCTION "public"."admin_sync_round"("p_tournament_id" "uuid", "p_round_number" integer, "p_round_name" "text", "p_matches" "jsonb", "p_aliases" "jsonb") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."world_cup_official_results" (
    "tournament_id" "uuid" NOT NULL,
    "champion_team_id" "uuid",
    "runner_up_team_id" "uuid",
    "third_place_team_id" "uuid",
    "top_scorer_text" "text",
    "best_player_text" "text",
    "best_goalkeeper_text" "text",
    "least_goals_conceded_team_id" "uuid",
    "revelation_team_id" "uuid",
    "most_assists_text" "text",
    "most_cards_team_id" "uuid",
    "will_there_be_hat_trick" boolean,
    "argentina_stage" "text",
    "final_goals" integer,
    "best_debutant_team_id" "uuid",
    "published_at" timestamp with time zone,
    "published_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "world_cup_official_results_argentina_stage_check" CHECK ((("argentina_stage" IS NULL) OR ("argentina_stage" = ANY (ARRAY['fase_de_grupos'::"text", 'dieciseisavos'::"text", 'octavos'::"text", 'cuartos'::"text", 'semifinal'::"text", 'tercer_puesto'::"text", 'subcampeon'::"text", 'campeon'::"text"])))),
    CONSTRAINT "world_cup_official_results_final_goals_check" CHECK ((("final_goals" IS NULL) OR ("final_goals" >= 0)))
);


ALTER TABLE "public"."world_cup_official_results" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."admin_upsert_world_cup_official_results"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") RETURNS "public"."world_cup_official_results"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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
$$;


ALTER FUNCTION "public"."admin_upsert_world_cup_official_results"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."admin_verify_scores"("p_tournament_id" "uuid") RETURNS TABLE("round_number" integer, "user_id" "uuid", "username" "text", "stored_total" integer, "expected_total" integer, "wrong_predictions" integer)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if not public.is_admin() then
    raise exception 'Solo admin' using errcode = '42501';
  end if;
  return query select * from public._score_differences(p_tournament_id);
end;
$$;


ALTER FUNCTION "public"."admin_verify_scores"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."calculate_points"("home_pred" integer, "away_pred" integer, "home_real" integer, "away_real" integer) RETURNS integer
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public, extensions'
    AS $$DECLARE
  points INTEGER := 0;
  total_real INTEGER;
  total_pred INTEGER;
BEGIN
  total_real := home_real + away_real;
  total_pred := home_pred + away_pred;

  -- 1️⃣ PLENO (resultado exacto)
  IF home_pred = home_real AND away_pred = away_real THEN
    IF total_real > 2 THEN
      -- Más de 2 goles → puntos = goles totales
      RETURN total_real;
    ELSE
      -- 2 goles o menos → pleno clásico
      RETURN 2;
    END IF;
  END IF;

  -- 2️⃣ Acertar ganador o empate → +1 punto
  IF SIGN(home_pred - away_pred) = SIGN(home_real - away_real) THEN
    points := points + 1;
  END IF;

  -- 3️⃣ Bonus por cantidad de goles (solo si hay más de 2 goles reales)
  IF total_real > 2 AND total_pred = total_real THEN
    points := points + 1;
  END IF;

  RETURN points;
END;$$;


ALTER FUNCTION "public"."calculate_points"("home_pred" integer, "away_pred" integer, "home_real" integer, "away_real" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."debug_match_update"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public, extensions'
    AS $$
BEGIN
  RAISE LOG 'Match %: is_finished=%, home_score=%, away_score=%, round=%', 
    NEW.id, NEW.is_finished, NEW.home_score, NEW.away_score, NEW.round_number;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."debug_match_update"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."fn_trigger_sync_payment_finance"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  PERFORM sync_one_round_payment_to_finance(
    NEW.user_id,
    NEW.round_number,
    NEW.has_paid,
    NEW.paid_at
  );
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."fn_trigger_sync_payment_finance"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_all_round_financial_summaries"() RETURNS TABLE("round_number" integer, "round_status" "text", "entry_fee_amount" integer, "prize_amount" integer, "paid_users" bigint, "pending_users" bigint, "collected_amount" bigint, "difference_amount" bigint, "running_balance" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_total_users bigint;
BEGIN
  IF (SELECT role FROM profiles WHERE id = auth.uid()) <> 'admin' THEN
    RAISE EXCEPTION 'Acceso denegado';
  END IF;

  SELECT COUNT(*)::bigint INTO v_total_users
  FROM profiles
  WHERE role <> 'admin';

  RETURN QUERY
  WITH base AS (
    SELECT
      r.round_number::integer                              AS round_number,
      r.status::text                                       AS round_status,
      COALESCE(rf.entry_fee_amount, 2000)::integer         AS entry_fee_amount,
      COALESCE(rf.prize_amount, 0)::integer                AS prize_amount,
      COUNT(DISTINCT pa.user_id)::bigint                   AS paid_users,
      COALESCE(SUM(pa.allocated_amount), 0)::bigint        AS collected_amount
    FROM rounds r
    LEFT JOIN round_finances rf      ON rf.round_number = r.round_number
    LEFT JOIN payment_allocations pa ON pa.round_number = r.round_number
    GROUP BY r.round_number, r.status, rf.entry_fee_amount, rf.prize_amount
  )
  SELECT
    b.round_number::integer                                               AS round_number,
    b.round_status::text                                                  AS round_status,
    b.entry_fee_amount::integer                                           AS entry_fee_amount,
    b.prize_amount::integer                                               AS prize_amount,
    b.paid_users::bigint                                                  AS paid_users,
    GREATEST(v_total_users - b.paid_users, 0::bigint)::bigint             AS pending_users,
    b.collected_amount::bigint                                            AS collected_amount,
    (b.collected_amount::bigint - b.prize_amount::bigint)::bigint         AS difference_amount,
    (SUM(b.collected_amount::bigint - b.prize_amount::bigint) OVER (
      ORDER BY b.round_number
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ))::bigint                                                            AS running_balance
  FROM base b
  ORDER BY b.round_number;
END;
$$;


ALTER FUNCTION "public"."get_all_round_financial_summaries"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_all_round_financial_summaries_by_tournament"("p_tournament_id" "uuid") RETURNS TABLE("round_number" integer, "round_status" "text", "entry_fee_amount" numeric, "prize_amount" numeric, "paid_users" integer, "pending_users" integer, "collected_amount" numeric, "difference_amount" numeric, "running_balance" numeric)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if exists (
    select 1
    from public.rounds rt
    join public.rounds ro
      on ro.round_number = rt.round_number
     and ro.tournament_id <> rt.tournament_id
    where rt.tournament_id = p_tournament_id
  ) then
    raise exception
      'Ambiguous round_number set for tournament %. Legacy finance summary is global by round_number.',
      p_tournament_id
      using hint = 'Migrate finance storage/functions to include tournament_id before enabling same round_number across tournaments.';
  end if;

  return query
  select
    s.round_number::integer,
    s.round_status::text,
    s.entry_fee_amount::numeric,
    s.prize_amount::numeric,
    s.paid_users::integer,
    s.pending_users::integer,
    s.collected_amount::numeric,
    s.difference_amount::numeric,
    s.running_balance::numeric
  from public.get_all_round_financial_summaries() s
  join public.rounds r
    on r.round_number = s.round_number
  where r.tournament_id = p_tournament_id
  order by s.round_number;
end;
$$;


ALTER FUNCTION "public"."get_all_round_financial_summaries_by_tournament"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_round_payment_status"("p_round_number" integer) RETURNS boolean
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
declare
  v_has_paid boolean;
begin
  if auth.uid() is null then
    return false;
  end if;

  select rp.has_paid
  into v_has_paid
  from public.round_payments rp
  where rp.round_number = p_round_number
    and rp.user_id = auth.uid()
  limit 1;

  return coalesce(v_has_paid, false);
end;
$$;


ALTER FUNCTION "public"."get_my_round_payment_status"("p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_my_round_payment_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) RETURNS boolean
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if not exists (
    select 1
    from public.rounds r
    where r.tournament_id = p_tournament_id
      and r.round_number = p_round_number
  ) then
    return false;
  end if;

  if public._round_collides_with_other_tournament(p_tournament_id, p_round_number) then
    raise exception
      'Ambiguous round_number % for tournament %. Legacy payment function is global by round_number.',
      p_round_number,
      p_tournament_id
      using hint = 'Migrate payment storage/functions to include tournament_id before enabling same round_number across tournaments.';
  end if;

  return public.get_my_round_payment_status(p_round_number);
end;
$$;


ALTER FUNCTION "public"."get_my_round_payment_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_personal_stats"() RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
with me as (
  select auth.uid() as user_id
),
finished_predictions as (
  select
    p.user_id,
    p.match_id,
    p.home_prediction,
    p.away_prediction,
    coalesce(p.points, 0)::int as points,
    m.home_score,
    m.away_score,
    (m.home_score + m.away_score) as total_real,
    (p.home_prediction + p.away_prediction) as total_pred,
    sign(p.home_prediction - p.away_prediction) as sign_pred,
    sign(m.home_score - m.away_score) as sign_real
  from predictions p
  join matches m on m.id = p.match_id
  join me on me.user_id = p.user_id
  where m.is_finished = true
),
rounds_data as (
  select
    rs.round_number,
    rs.total_points::int as total_points
  from round_scores rs
  join me on me.user_id = rs.user_id
),
finished_metrics as (
  select
    coalesce(sum(fp.points), 0)::int as total_points,
    case
      when count(*) = 0 then 0
      else round(100.0 * (count(*) filter (where fp.points > 0))::numeric / count(*), 1)
    end as hit_percentage,
    count(*)::int as finished_matches
  from finished_predictions fp
),
round_metrics as (
  select
    coalesce(round(avg(rd.total_points)::numeric, 1), 0) as avg_per_round,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'roundNumber', rd.round_number,
          'points', rd.total_points
        )
        order by rd.round_number
      ),
      '[]'::jsonb
    ) as evolution_by_round
  from rounds_data rd
),
best_round as (
  select rd.round_number, rd.total_points
  from rounds_data rd
  order by rd.total_points desc, rd.round_number asc
  limit 1
),
worst_round as (
  select rd.round_number, rd.total_points
  from rounds_data rd
  order by rd.total_points asc, rd.round_number asc
  limit 1
),
breakdown as (
  select
    count(*)::int as total_analyzed,

    -- Pleno
    count(*) filter (
      where fp.home_prediction = fp.home_score
        and fp.away_prediction = fp.away_score
    )::int as exact_scores,

    -- Acertó ganador/empate (sin pleno)
    count(*) filter (
      where not (
        fp.home_prediction = fp.home_score
        and fp.away_prediction = fp.away_score
      )
      and fp.sign_pred = fp.sign_real
    )::int as winner_hits,

    -- Bonus de goles: NO acertó signo, pero total goles sí, y partido con >2 goles
    count(*) filter (
      where not (
        fp.home_prediction = fp.home_score
        and fp.away_prediction = fp.away_score
      )
      and fp.sign_pred <> fp.sign_real
      and fp.total_real > 2
      and fp.total_pred = fp.total_real
    )::int as bonus_goals

  from finished_predictions fp
),
additional as (
  select
    (
      select count(*)::int
      from predictions p
      join me on me.user_id = p.user_id
    ) as total_predictions,
    case
      when fm.finished_matches = 0 then 0
      else round((fm.total_points::numeric / fm.finished_matches), 2)
    end as avg_points_per_match,
    fm.finished_matches
  from finished_metrics fm
)
select jsonb_build_object(
  'metrics', jsonb_build_object(
    'totalPoints', fm.total_points,
    'hitPercentage', fm.hit_percentage,
    'avgPerRound', rm.avg_per_round
  ),
  'evolutionByRound', rm.evolution_by_round,
  'bestRound', jsonb_build_object(
    'roundNumber', br.round_number,
    'points', coalesce(br.total_points, 0)
  ),
  'worstRound', jsonb_build_object(
    'roundNumber', wr.round_number,
    'points', coalesce(wr.total_points, 0)
  ),
  'accuracyBreakdown', jsonb_build_object(
    'exactScores', bd.exact_scores,
    'winnerHits', bd.winner_hits,
    'bonusGoals', bd.bonus_goals,
    'errors', (bd.total_analyzed - bd.exact_scores - bd.winner_hits - bd.bonus_goals),
    'totalAnalyzed', bd.total_analyzed
  ),
  'additionalStats', jsonb_build_object(
    'totalPredictions', ad.total_predictions,
    'avgPointsPerMatch', ad.avg_points_per_match,
    'finishedMatches', ad.finished_matches
  )
)
from finished_metrics fm
cross join round_metrics rm
cross join breakdown bd
cross join additional ad
left join best_round br on true
left join worst_round wr on true;
$$;


ALTER FUNCTION "public"."get_personal_stats"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_personal_stats_by_tournament"("p_tournament_id" "uuid") RETURNS "jsonb"
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
with me as (
  select auth.uid() as user_id
),
finished_predictions as (
  select
    p.user_id,
    p.match_id,
    p.home_prediction,
    p.away_prediction,
    coalesce(p.points, 0)::int as points,
    m.home_score,
    m.away_score,
    (m.home_score + m.away_score) as total_real,
    (p.home_prediction + p.away_prediction) as total_pred,
    sign(p.home_prediction - p.away_prediction) as sign_pred,
    sign(m.home_score - m.away_score) as sign_real
  from predictions p
  join matches m on m.id = p.match_id
  join me on me.user_id = p.user_id
  where m.is_finished = true
    and m.tournament_id = p_tournament_id
),
rounds_data as (
  select
    rs.round_number,
    rs.total_points::int as total_points
  from round_scores rs
  join me on me.user_id = rs.user_id
  where rs.tournament_id = p_tournament_id
),
finished_metrics as (
  select
    coalesce(sum(fp.points), 0)::int as total_points,
    case
      when count(*) = 0 then 0
      else round(100.0 * (count(*) filter (where fp.points > 0))::numeric / count(*), 1)
    end as hit_percentage,
    count(*)::int as finished_matches
  from finished_predictions fp
),
round_metrics as (
  select
    coalesce(round(avg(rd.total_points)::numeric, 1), 0) as avg_per_round,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'roundNumber', rd.round_number,
          'points', rd.total_points
        )
        order by rd.round_number
      ),
      '[]'::jsonb
    ) as evolution_by_round
  from rounds_data rd
),
best_round as (
  select rd.round_number, rd.total_points
  from rounds_data rd
  order by rd.total_points desc, rd.round_number asc
  limit 1
),
worst_round as (
  select rd.round_number, rd.total_points
  from rounds_data rd
  order by rd.total_points asc, rd.round_number asc
  limit 1
),
breakdown as (
  select
    count(*)::int as total_analyzed,
    count(*) filter (
      where fp.home_prediction = fp.home_score
        and fp.away_prediction = fp.away_score
    )::int as exact_scores,
    count(*) filter (
      where not (
        fp.home_prediction = fp.home_score
        and fp.away_prediction = fp.away_score
      )
      and fp.sign_pred = fp.sign_real
    )::int as winner_hits,
    count(*) filter (
      where not (
        fp.home_prediction = fp.home_score
        and fp.away_prediction = fp.away_score
      )
      and fp.sign_pred <> fp.sign_real
      and fp.total_real > 2
      and fp.total_pred = fp.total_real
    )::int as bonus_goals
  from finished_predictions fp
),
additional as (
  select
    (
      select count(*)::int
      from predictions p
      join matches m on m.id = p.match_id
      join me on me.user_id = p.user_id
      where m.tournament_id = p_tournament_id
    ) as total_predictions,
    case
      when fm.finished_matches = 0 then 0
      else round((fm.total_points::numeric / fm.finished_matches), 2)
    end as avg_points_per_match,
    fm.finished_matches
  from finished_metrics fm
)
select jsonb_build_object(
  'metrics', jsonb_build_object(
    'totalPoints', fm.total_points,
    'hitPercentage', fm.hit_percentage,
    'avgPerRound', rm.avg_per_round
  ),
  'evolutionByRound', rm.evolution_by_round,
  'bestRound', jsonb_build_object(
    'roundNumber', br.round_number,
    'points', coalesce(br.total_points, 0)
  ),
  'worstRound', jsonb_build_object(
    'roundNumber', wr.round_number,
    'points', coalesce(wr.total_points, 0)
  ),
  'accuracyBreakdown', jsonb_build_object(
    'exactScores', bd.exact_scores,
    'winnerHits', bd.winner_hits,
    'bonusGoals', bd.bonus_goals,
    'errors', (bd.total_analyzed - bd.exact_scores - bd.winner_hits - bd.bonus_goals),
    'totalAnalyzed', bd.total_analyzed
  ),
  'additionalStats', jsonb_build_object(
    'totalPredictions', ad.total_predictions,
    'avgPointsPerMatch', ad.avg_points_per_match,
    'finishedMatches', ad.finished_matches
  )
)
from finished_metrics fm
cross join round_metrics rm
cross join breakdown bd
cross join additional ad
left join best_round br on true
left join worst_round wr on true;
$$;


ALTER FUNCTION "public"."get_personal_stats_by_tournament"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_round_financial_summary"("p_round_number" integer) RETURNS TABLE("round_number" integer, "round_status" "text", "entry_fee_amount" integer, "prize_amount" integer, "paid_users" bigint, "pending_users" bigint, "collected_amount" bigint, "difference_amount" bigint)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_total_users bigint;
BEGIN
  IF (SELECT role FROM profiles WHERE id = auth.uid()) <> 'admin' THEN
    RAISE EXCEPTION 'Acceso denegado';
  END IF;

  SELECT COUNT(*) INTO v_total_users
  FROM profiles
  WHERE role <> 'admin';

  RETURN QUERY
  SELECT
    r.round_number,
    r.status::text,
    COALESCE(rf.entry_fee_amount, 2000),
    COALESCE(rf.prize_amount, 0),
    COUNT(DISTINCT pa.user_id),
    GREATEST(v_total_users - COUNT(DISTINCT pa.user_id), 0),
    COALESCE(SUM(pa.allocated_amount), 0)::bigint,
    COALESCE(SUM(pa.allocated_amount), 0)::bigint - COALESCE(rf.prize_amount, 0)
  FROM rounds r
  LEFT JOIN round_finances rf      ON rf.round_number = r.round_number
  LEFT JOIN payment_allocations pa ON pa.round_number = r.round_number
  WHERE r.round_number = p_round_number
  GROUP BY r.round_number, r.status, rf.entry_fee_amount, rf.prize_amount;
END;
$$;


ALTER FUNCTION "public"."get_round_financial_summary"("p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_round_payments_status"("p_round_number" integer) RETURNS TABLE("user_id" "uuid", "username" "text", "full_name" "text", "has_paid" boolean, "paid_at" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  is_admin boolean;
begin
  select (p.role = 'admin') into is_admin
  from public.profiles p
  where p.id = auth.uid();

  if coalesce(is_admin, false) = false then
    raise exception 'No autorizado';
  end if;

  return query
  select
    pr.id as user_id,
    pr.username,
    pr.full_name,
    coalesce(rp.has_paid, false) as has_paid,
    rp.paid_at
  from public.profiles pr
  left join public.round_payments rp
    on rp.user_id = pr.id
   and rp.round_number = p_round_number
  order by coalesce(pr.full_name, pr.username), pr.username;
end;
$$;


ALTER FUNCTION "public"."get_round_payments_status"("p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_round_payments_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) RETURNS TABLE("user_id" "uuid", "username" "text", "full_name" "text", "has_paid" boolean, "paid_at" timestamp with time zone)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if not exists (
    select 1
    from public.rounds r
    where r.tournament_id = p_tournament_id
      and r.round_number = p_round_number
  ) then
    return;
  end if;

  if public._round_collides_with_other_tournament(p_tournament_id, p_round_number) then
    raise exception
      'Ambiguous round_number % for tournament %. Legacy payment function is global by round_number.',
      p_round_number,
      p_tournament_id
      using hint = 'Migrate payment storage/functions to include tournament_id before enabling same round_number across tournaments.';
  end if;

  return query
  select
    s.user_id,
    s.username,
    s.full_name,
    s.has_paid,
    s.paid_at::timestamptz
  from public.get_round_payments_status(p_round_number) s;
end;
$$;


ALTER FUNCTION "public"."get_round_payments_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_round_predictions_summary"() RETURNS TABLE("round_number" integer, "user_id" "uuid", "user_name" "text", "total_matches" integer, "predicted_count" integer, "missing_matches" integer[], "progress" numeric)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public, extensions'
    AS $$DECLARE
  active_round_num INTEGER;
BEGIN
  -- Obtener la ronda abierta (con alias de tabla)
  SELECT r.round_number INTO active_round_num
  FROM public.rounds r
  WHERE r.status = 'open'
  LIMIT 1;

  -- Si no hay ronda abierta, salir sin resultados
  IF active_round_num IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH round_matches AS (
    SELECT m.id, m.match_number
    FROM public.matches m
    WHERE m.round_number = active_round_num   -- columna calificada
    ORDER BY m.match_number
  ),
  match_count AS (
    SELECT COUNT(*) as total
    FROM round_matches
  ),
  user_predictions AS (
    SELECT 
      p.id as user_id,
      p.full_name as user_full_name,
      COALESCE(p.full_name, p.username, 'Usuario')::TEXT as user_name,
      COALESCE(COUNT(DISTINCT pr.id), 0)::INTEGER as pred_count,
      ARRAY_AGG(DISTINCT rm.match_number ORDER BY rm.match_number) FILTER (WHERE pr.id IS NOT NULL) as predicted_matches
    FROM public.profiles p
    CROSS JOIN match_count mc
    LEFT JOIN round_matches rm ON true
    LEFT JOIN public.predictions pr ON pr.user_id = p.id AND pr.match_id = rm.id
    GROUP BY p.id, p.username, p.full_name
  )
  SELECT 
    active_round_num,                                          -- round_number
    up.user_id,
    up.user_name,
    (SELECT mc.total FROM match_count mc)::INTEGER,          -- total_matches
    up.pred_count,                                            -- predicted_count
    ARRAY(                                                     -- missing_matches
      SELECT rm2.match_number 
      FROM round_matches rm2
      WHERE rm2.match_number NOT IN (
        SELECT UNNEST(COALESCE(up.predicted_matches, ARRAY[]::INTEGER[]))
      )
      ORDER BY rm2.match_number
    ),
    CASE                                                        -- progress
      WHEN (SELECT mc.total FROM match_count mc) > 0 
      THEN ROUND((up.pred_count::NUMERIC / (SELECT mc.total FROM match_count mc)::NUMERIC) * 100, 2)
      ELSE 0
    END
  FROM user_predictions up
  ORDER BY up.user_name;
END;$$;


ALTER FUNCTION "public"."get_round_predictions_summary"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_round_predictions_summary"("round_num" integer) RETURNS TABLE("user_id" "uuid", "user_name" "text", "total_matches" integer, "predicted_count" integer, "missing_matches" integer[], "progress" numeric)
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public, extensions'
    AS $$BEGIN
  RETURN QUERY
  WITH round_matches AS (
    -- Obtener todos los partidos de la fecha
    SELECT id, match_number
    FROM matches
    WHERE round_number = round_num
    ORDER BY match_number
  ),
  match_count AS (
    -- Contar total de partidos
    SELECT COUNT(*) as total
    FROM round_matches
  ),
  user_predictions AS (
    -- Obtener predicciones por usuario
    SELECT 
      p.id as user_id,
      COALESCE(p.full_name, p.username, 'Usuario')::TEXT as user_name,
      COALESCE(COUNT(pr.id), 0)::INTEGER as pred_count,
      ARRAY_AGG(m.match_number ORDER BY m.match_number) FILTER (WHERE pr.id IS NOT NULL) as predicted_matches
    FROM profiles p
    CROSS JOIN match_count mc
    LEFT JOIN predictions pr ON pr.user_id = p.id
    LEFT JOIN round_matches m ON m.id = pr.match_id
    GROUP BY p.id, p.username, p.full_name
  )
  SELECT 
    up.user_id,
    up.user_name,
    (SELECT total FROM match_count)::INTEGER as total_matches,
    up.pred_count as predicted_count,
    -- Calcular partidos faltantes
    ARRAY(
      SELECT match_number 
      FROM round_matches 
      WHERE match_number NOT IN (
        SELECT UNNEST(COALESCE(up.predicted_matches, ARRAY[]::INTEGER[]))
      )
      ORDER BY match_number
    ) as missing_matches,
    -- Calcular progreso
    CASE 
      WHEN (SELECT total FROM match_count) > 0 
      THEN ROUND((up.pred_count::NUMERIC / (SELECT total FROM match_count)::NUMERIC) * 100, 2)
      ELSE 0
    END as progress
  FROM user_predictions up
  ORDER BY up.user_name;
END;$$;


ALTER FUNCTION "public"."get_round_predictions_summary"("round_num" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_round_predictions_summary_by_tournament_v2"("p_tournament_id" "uuid", "p_round_num" integer) RETURNS TABLE("round_number" integer, "user_id" "uuid", "user_name" "text", "total_matches" integer, "predicted_count" integer, "missing_matches" integer[], "progress" numeric)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if p_round_num is null then return; end if;
  return query
  with round_matches as (
    select m.id, m.match_number from public.matches m
    where m.round_number = p_round_num and m.tournament_id = p_tournament_id
    order by m.match_number
  ), match_count as (
    select count(*) as total from round_matches
  ), user_predictions as (
    select p.id as user_id,
      coalesce(p.full_name, p.username, 'Usuario')::text as user_name,
      coalesce(count(distinct pr.id), 0)::integer as pred_count,
      array_agg(distinct rm.match_number order by rm.match_number)
        filter (where pr.id is not null) as predicted_matches
    from public.profiles p
    cross join match_count mc
    left join round_matches rm on true
    left join public.predictions pr on pr.user_id = p.id and pr.match_id = rm.id
    where exists (
      select 1 from public.predictions pt
      join public.matches mt on mt.id = pt.match_id
      where pt.user_id = p.id and mt.tournament_id = p_tournament_id
    )
    group by p.id, p.username, p.full_name
  )
  select p_round_num, up.user_id, up.user_name,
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
$$;


ALTER FUNCTION "public"."get_round_predictions_summary_by_tournament_v2"("p_tournament_id" "uuid", "p_round_num" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_tournament_leaderboard_with_bonus"("p_tournament_id" "uuid") RETURNS TABLE("id" "uuid", "username" "text", "full_name" "text", "avatar_url" "text", "rounds_played" integer, "bonus_points" integer, "total_points" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with rs as (
    select
      r.user_id,
      coalesce(sum(r.total_points), 0)::bigint as base_points,
      count(distinct r.round_number)::integer as rounds_played
    from public.round_scores r
    where r.tournament_id = p_tournament_id
    group by r.user_id
  ),
  bs as (
    select
      b.user_id,
      coalesce(b.total_points, 0)::integer as bonus_points
    from public.world_cup_bonus_scores b
    where b.tournament_id = p_tournament_id
  )
  select
    p.id,
    p.username,
    p.full_name,
    p.avatar_url,
    coalesce(rs.rounds_played, 0) as rounds_played,
    coalesce(bs.bonus_points, 0) as bonus_points,
    (coalesce(rs.base_points, 0) + coalesce(bs.bonus_points, 0)) as total_points
  from public.profiles p
  left join rs on rs.user_id = p.id
  left join bs on bs.user_id = p.id
  order by (coalesce(rs.base_points, 0) + coalesce(bs.bonus_points, 0)) desc, p.username asc;
$$;


ALTER FUNCTION "public"."get_tournament_leaderboard_with_bonus"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."guard_prediction_write"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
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


ALTER FUNCTION "public"."guard_prediction_write"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
  INSERT INTO public.profiles (id, username, full_name)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data->>'username',
    NEW.raw_user_meta_data->>'full_name'
  );
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_admin"() RETURNS boolean
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
END;
$$;


ALTER FUNCTION "public"."is_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."normalize_prediction_text"("p_text" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select nullif(
    regexp_replace(
      lower(extensions.unaccent(trim(coalesce(p_text, '')))),
      '\s+',
      ' ',
      'g'
    ),
    ''
  );
$$;


ALTER FUNCTION "public"."normalize_prediction_text"("p_text" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prediction_points"("p_home_pred" integer, "p_away_pred" integer, "p_qualifier_pred" "uuid", "p_home_real" integer, "p_away_real" integer, "p_is_playoff" boolean, "p_qualifier_real" "uuid") RETURNS integer
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
  select public.calculate_points(p_home_pred, p_away_pred, p_home_real, p_away_real)
    + case
        when p_is_playoff and p_qualifier_real is not null
             and p_qualifier_pred = p_qualifier_real
        then 1 else 0
      end
$$;


ALTER FUNCTION "public"."prediction_points"("p_home_pred" integer, "p_away_pred" integer, "p_qualifier_pred" "uuid", "p_home_real" integer, "p_away_real" integer, "p_is_playoff" boolean, "p_qualifier_real" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_profile_role_change"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
  begin
    -- auth.uid() es null cuando el UPDATE viene del panel / service_role: ahí no
    -- interfiere y los roles se siguen gestionando desde la base. Solo se protege
    -- el cambio cuando lo intenta un usuario a través de la API (que sí lleva JWT).
    if auth.uid() is not null and new.role is distinct from old.role then
      new.role := old.role;
    end if;
    return new;
  end;
  $$;


ALTER FUNCTION "public"."prevent_profile_role_change"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."recalculate_world_cup_bonus"("p_tournament_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public, extensions'
    AS $$
begin
  if not public.is_admin() then
    raise exception 'Solo admin';
  end if;

  insert into public.world_cup_bonus_scores (
    tournament_id,
    user_id,
    breakdown,
    total_points,
    calculated_at
  )
  select
    p.tournament_id,
    p.user_id,
    jsonb_build_object(
      'champion', case when p.champion_team_id is not null and p.champion_team_id = r.champion_team_id then 8 else 0 end,
      'runner_up', case when p.runner_up_team_id is not null and p.runner_up_team_id = r.runner_up_team_id then 5 else 0 end,
      'third_place', case when p.third_place_team_id is not null and p.third_place_team_id = r.third_place_team_id then 3 else 0 end,
      'top_scorer', case when public.normalize_prediction_text(p.top_scorer_text) is not null and public.normalize_prediction_text(p.top_scorer_text) = public.normalize_prediction_text(r.top_scorer_text) then 5 else 0 end,
      'best_player', case when public.normalize_prediction_text(p.best_player_text) is not null and public.normalize_prediction_text(p.best_player_text) = public.normalize_prediction_text(r.best_player_text) then 4 else 0 end,
      'best_goalkeeper', case when public.normalize_prediction_text(p.best_goalkeeper_text) is not null and public.normalize_prediction_text(p.best_goalkeeper_text) = public.normalize_prediction_text(r.best_goalkeeper_text) then 4 else 0 end,
      'least_goals_conceded', case when p.least_goals_conceded_team_id is not null and p.least_goals_conceded_team_id = r.least_goals_conceded_team_id then 3 else 0 end,
      'revelation', case when p.revelation_team_id is not null and p.revelation_team_id = r.revelation_team_id then 3 else 0 end,
      'most_assists', case when public.normalize_prediction_text(p.most_assists_text) is not null and public.normalize_prediction_text(p.most_assists_text) = public.normalize_prediction_text(r.most_assists_text) then 3 else 0 end,
      'most_cards', case when p.most_cards_team_id is not null and p.most_cards_team_id = r.most_cards_team_id then 2 else 0 end,
      'hat_trick', case when p.will_there_be_hat_trick is not null and p.will_there_be_hat_trick = r.will_there_be_hat_trick then 2 else 0 end,
      'argentina_stage', case when p.argentina_stage is not null and p.argentina_stage = r.argentina_stage then 4 else 0 end,
      'final_goals', case when p.final_goals is not null and p.final_goals = r.final_goals then 2 else 0 end,
      'best_debutant', case when p.best_debutant_team_id is not null and p.best_debutant_team_id = r.best_debutant_team_id then 2 else 0 end
    ) as breakdown,
    least(
      50,
      (
        case when p.champion_team_id is not null and p.champion_team_id = r.champion_team_id then 8 else 0 end
        + case when p.runner_up_team_id is not null and p.runner_up_team_id = r.runner_up_team_id then 5 else 0 end
        + case when p.third_place_team_id is not null and p.third_place_team_id = r.third_place_team_id then 3 else 0 end
        + case when public.normalize_prediction_text(p.top_scorer_text) is not null and public.normalize_prediction_text(p.top_scorer_text) = public.normalize_prediction_text(r.top_scorer_text) then 5 else 0 end
        + case when public.normalize_prediction_text(p.best_player_text) is not null and public.normalize_prediction_text(p.best_player_text) = public.normalize_prediction_text(r.best_player_text) then 4 else 0 end
        + case when public.normalize_prediction_text(p.best_goalkeeper_text) is not null and public.normalize_prediction_text(p.best_goalkeeper_text) = public.normalize_prediction_text(r.best_goalkeeper_text) then 4 else 0 end
        + case when p.least_goals_conceded_team_id is not null and p.least_goals_conceded_team_id = r.least_goals_conceded_team_id then 3 else 0 end
        + case when p.revelation_team_id is not null and p.revelation_team_id = r.revelation_team_id then 3 else 0 end
        + case when public.normalize_prediction_text(p.most_assists_text) is not null and public.normalize_prediction_text(p.most_assists_text) = public.normalize_prediction_text(r.most_assists_text) then 3 else 0 end
        + case when p.most_cards_team_id is not null and p.most_cards_team_id = r.most_cards_team_id then 2 else 0 end
        + case when p.will_there_be_hat_trick is not null and p.will_there_be_hat_trick = r.will_there_be_hat_trick then 2 else 0 end
        + case when p.argentina_stage is not null and p.argentina_stage = r.argentina_stage then 4 else 0 end
        + case when p.final_goals is not null and p.final_goals = r.final_goals then 2 else 0 end
        + case when p.best_debutant_team_id is not null and p.best_debutant_team_id = r.best_debutant_team_id then 2 else 0 end
      )
    )::integer as total_points,
    now()
  from public.world_cup_predictions p
  join public.world_cup_official_results r
    on r.tournament_id = p.tournament_id
  where p.tournament_id = p_tournament_id
  on conflict (tournament_id, user_id)
  do update set
    breakdown = excluded.breakdown,
    total_points = excluded.total_points,
    calculated_at = excluded.calculated_at;
end;
$$;


ALTER FUNCTION "public"."recalculate_world_cup_bonus"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."register_payment"("p_user_id" "uuid", "p_total_amount" integer, "p_payment_date" "date" DEFAULT CURRENT_DATE, "p_payment_method" "text" DEFAULT 'Transferencia'::"text", "p_notes" "text" DEFAULT NULL::"text", "p_allocations" "jsonb" DEFAULT '[]'::"jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_payment_id  uuid;
  v_alloc       jsonb;
  v_round_n     integer;
  v_amount      integer;
BEGIN
  IF (SELECT role FROM profiles WHERE id = auth.uid()) <> 'admin' THEN
    RAISE EXCEPTION 'Acceso denegado';
  END IF;

  -- Crear el comprobante de pago
  INSERT INTO payments (user_id, total_amount, payment_date, payment_method, notes, created_by)
  VALUES (p_user_id, p_total_amount, p_payment_date, p_payment_method, p_notes, auth.uid())
  RETURNING id INTO v_payment_id;

  -- Crear una allocation por cada fecha incluida en el pago
  FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_allocations) LOOP
    v_round_n := (v_alloc->>'round_number')::integer;
    v_amount  := (v_alloc->>'allocated_amount')::integer;

    INSERT INTO payment_allocations (payment_id, user_id, round_number, allocated_amount)
    VALUES (v_payment_id, p_user_id, v_round_n, v_amount)
    ON CONFLICT (user_id, round_number) DO NOTHING;
    -- Si ya existe una allocation para ese user+round, no pisamos.
    -- En el futuro esto puede evolucionar a un UPDATE o a lanzar un error.

    -- Sincronizar has_paid en la tabla existente de pagos para backward compat
    PERFORM set_round_payment_status(v_round_n, p_user_id, true);
  END LOOP;

  RETURN v_payment_id;
END;
$$;


ALTER FUNCTION "public"."register_payment"("p_user_id" "uuid", "p_total_amount" integer, "p_payment_date" "date", "p_payment_method" "text", "p_notes" "text", "p_allocations" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."register_payment_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_total_amount" numeric, "p_payment_method" "text", "p_allocations" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_item jsonb;
  v_round_number integer;
begin
  for v_item in
    select value
    from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb))
  loop
    v_round_number := nullif(v_item ->> 'round_number', '')::integer;

    if v_round_number is null then
      raise exception 'Each allocation must include round_number';
    end if;

    if not exists (
      select 1
      from public.rounds r
      where r.tournament_id = p_tournament_id
        and r.round_number = v_round_number
    ) then
      raise exception 'Round % does not belong to tournament %', v_round_number, p_tournament_id;
    end if;

    if public._round_collides_with_other_tournament(p_tournament_id, v_round_number) then
      raise exception
        'Ambiguous round_number % for tournament %. Legacy payment registration is global by round_number.',
        v_round_number,
        p_tournament_id
        using hint = 'Migrate payment storage/functions to include tournament_id before enabling same round_number across tournaments.';
    end if;
  end loop;

  perform public.register_payment(
    p_user_id,
    p_total_amount,
    p_payment_method,
    p_allocations
  );
end;
$$;


ALTER FUNCTION "public"."register_payment_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_total_amount" numeric, "p_payment_method" "text", "p_allocations" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."remove_round_allocation"("p_user_id" "uuid", "p_round_number" integer) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF (SELECT role FROM profiles WHERE id = auth.uid()) <> 'admin' THEN
    RAISE EXCEPTION 'Acceso denegado';
  END IF;

  DELETE FROM payment_allocations
  WHERE user_id    = p_user_id
    AND round_number = p_round_number;

  -- Sincronizar has_paid = false en tabla existente
  PERFORM set_round_payment_status(p_round_number, p_user_id, false);
END;
$$;


ALTER FUNCTION "public"."remove_round_allocation"("p_user_id" "uuid", "p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."remove_round_allocation_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_round_number" integer) RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if not exists (
    select 1
    from public.rounds r
    where r.tournament_id = p_tournament_id
      and r.round_number = p_round_number
  ) then
    raise exception 'Round % does not belong to tournament %', p_round_number, p_tournament_id;
  end if;

  if public._round_collides_with_other_tournament(p_tournament_id, p_round_number) then
    raise exception
      'Ambiguous round_number % for tournament %. Legacy allocation removal is global by round_number.',
      p_round_number,
      p_tournament_id
      using hint = 'Migrate payment storage/functions to include tournament_id before enabling same round_number across tournaments.';
  end if;

  perform public.remove_round_allocation(p_user_id, p_round_number);
end;
$$;


ALTER FUNCTION "public"."remove_round_allocation_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_round_number" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_round_payment_status"("p_round_number" integer, "p_user_id" "uuid", "p_has_paid" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  is_admin boolean;
begin
  select (p.role = 'admin') into is_admin
  from public.profiles p
  where p.id = auth.uid();

  if coalesce(is_admin, false) = false then
    raise exception 'No autorizado';
  end if;

  insert into public.round_payments (
    round_number,
    user_id,
    has_paid,
    paid_at,
    updated_by
  )
  values (
    p_round_number,
    p_user_id,
    p_has_paid,
    case when p_has_paid then now() else null end,
    auth.uid()
  )
  on conflict (round_number, user_id)
  do update
  set has_paid = excluded.has_paid,
      paid_at = excluded.paid_at,
      updated_by = auth.uid(),
      updated_at = now();
end;
$$;


ALTER FUNCTION "public"."set_round_payment_status"("p_round_number" integer, "p_user_id" "uuid", "p_has_paid" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at_round_payments"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."set_updated_at_round_payments"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at_timestamp"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."set_updated_at_timestamp"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_one_round_payment_to_finance"("p_user_id" "uuid", "p_round_number" integer, "p_has_paid" boolean, "p_paid_at" timestamp with time zone) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_entry_fee integer DEFAULT 2000;
  v_round_fee integer;
  v_allocation_amount integer;
  v_payment_id uuid;
BEGIN
  -- Get entry fee for this round (if it exists in round_finances)
  SELECT entry_fee_amount INTO v_round_fee
  FROM round_finances
  WHERE round_number = p_round_number
  LIMIT 1;
  
  -- Use default if not found
  v_round_fee := COALESCE(v_round_fee, v_entry_fee);
  v_allocation_amount := v_round_fee;

  IF p_has_paid THEN
    -- User marked as paid: Find or create payment record
    -- First try to find existing payment for this user
    SELECT id INTO v_payment_id
    FROM payments
    WHERE user_id = p_user_id
    LIMIT 1;
    
    -- If no payment exists, create one
    IF v_payment_id IS NULL THEN
      v_payment_id := gen_random_uuid();
      INSERT INTO payments (id, user_id, total_amount)
      VALUES (v_payment_id, p_user_id, v_allocation_amount)
      ON CONFLICT DO NOTHING;
    END IF;

    -- Now create or update the allocation
    INSERT INTO payment_allocations (
      id,
      payment_id,
      user_id,
      round_number,
      allocated_amount
    )
    VALUES (
      gen_random_uuid(),
      v_payment_id,
      p_user_id,
      p_round_number,
      v_allocation_amount
    )
    ON CONFLICT (user_id, round_number) DO UPDATE
    SET
      allocated_amount = v_allocation_amount;
  ELSE
    -- User marked as NOT paid: DELETE allocation
    DELETE FROM payment_allocations
    WHERE user_id = p_user_id
      AND round_number = p_round_number;
  END IF;
END;
$$;


ALTER FUNCTION "public"."sync_one_round_payment_to_finance"("p_user_id" "uuid", "p_round_number" integer, "p_has_paid" boolean, "p_paid_at" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_prediction_points"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."update_prediction_points"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."upsert_round_finance"("p_round_number" integer, "p_entry_fee" integer, "p_prize_amount" integer, "p_notes" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF (SELECT role FROM profiles WHERE id = auth.uid()) <> 'admin' THEN
    RAISE EXCEPTION 'Acceso denegado';
  END IF;

  INSERT INTO round_finances (round_number, entry_fee_amount, prize_amount, notes)
  VALUES (p_round_number, p_entry_fee, p_prize_amount, p_notes)
  ON CONFLICT (round_number) DO UPDATE SET
    entry_fee_amount = EXCLUDED.entry_fee_amount,
    prize_amount     = EXCLUDED.prize_amount,
    notes            = COALESCE(EXCLUDED.notes, round_finances.notes),
    updated_at       = now();
END;
$$;


ALTER FUNCTION "public"."upsert_round_finance"("p_round_number" integer, "p_entry_fee" integer, "p_prize_amount" integer, "p_notes" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."upsert_round_finance_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer, "p_entry_fee" numeric, "p_prize_amount" numeric) RETURNS "void"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if not exists (
    select 1
    from public.rounds r
    where r.tournament_id = p_tournament_id
      and r.round_number = p_round_number
  ) then
    raise exception 'Round % does not belong to tournament %', p_round_number, p_tournament_id;
  end if;

  if public._round_collides_with_other_tournament(p_tournament_id, p_round_number) then
    raise exception
      'Ambiguous round_number % for tournament %. Legacy finance upsert is global by round_number.',
      p_round_number,
      p_tournament_id
      using hint = 'Migrate finance storage/functions to include tournament_id before enabling same round_number across tournaments.';
  end if;

  perform public.upsert_round_finance(p_round_number, p_entry_fee, p_prize_amount);
end;
$$;


ALTER FUNCTION "public"."upsert_round_finance_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer, "p_entry_fee" numeric, "p_prize_amount" numeric) OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."world_cup_predictions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tournament_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "champion_team_id" "uuid",
    "runner_up_team_id" "uuid",
    "third_place_team_id" "uuid",
    "top_scorer_text" "text",
    "best_player_text" "text",
    "best_goalkeeper_text" "text",
    "least_goals_conceded_team_id" "uuid",
    "revelation_team_id" "uuid",
    "most_assists_text" "text",
    "most_cards_team_id" "uuid",
    "will_there_be_hat_trick" boolean,
    "argentina_stage" "text",
    "final_goals" integer,
    "best_debutant_team_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "world_cup_predictions_argentina_stage_check" CHECK ((("argentina_stage" IS NULL) OR ("argentina_stage" = ANY (ARRAY['fase_de_grupos'::"text", 'dieciseisavos'::"text", 'octavos'::"text", 'cuartos'::"text", 'semifinal'::"text", 'tercer_puesto'::"text", 'subcampeon'::"text", 'campeon'::"text"])))),
    CONSTRAINT "world_cup_predictions_final_goals_check" CHECK ((("final_goals" IS NULL) OR ("final_goals" >= 0)))
);


ALTER TABLE "public"."world_cup_predictions" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."upsert_world_cup_prediction"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") RETURNS "public"."world_cup_predictions"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public, extensions'
    AS $$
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
$$;


ALTER FUNCTION "public"."upsert_world_cup_prediction"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_round_status_transition"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public, extensions'
    AS $$
BEGIN
  IF OLD.status = 'finished' AND NEW.status != 'finished' THEN
    RAISE EXCEPTION 'No se puede cambiar el estado de una fecha finalizada';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."validate_round_status_transition"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_single_open_round"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public, extensions'
    AS $$
declare
  open_count integer;
begin
  if new.status = 'open' then
    -- Una sola fecha abierta POR TORNEO: los round_number y los estados se
    -- repiten entre torneos, contarlos sin scope mezcla torneos distintos.
    select count(*) into open_count
    from public.rounds
    where status = 'open'
      and id != new.id
      and tournament_id is not distinct from new.tournament_id;

    if open_count > 0 then
      raise exception 'Ya existe una fecha abierta en este torneo. Cerrá o bloqueá la fecha actual antes de abrir otra.';
    end if;
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."validate_single_open_round"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_world_cup_prediction_teams"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
begin
  if new.champion_team_id is not null and not public.world_cup_team_is_allowed(new.tournament_id, new.champion_team_id) then
    raise exception 'champion_team_id no pertenece a selecciones del Mundial de este torneo';
  end if;

  if new.runner_up_team_id is not null and not public.world_cup_team_is_allowed(new.tournament_id, new.runner_up_team_id) then
    raise exception 'runner_up_team_id no pertenece a selecciones del Mundial de este torneo';
  end if;

  if new.third_place_team_id is not null and not public.world_cup_team_is_allowed(new.tournament_id, new.third_place_team_id) then
    raise exception 'third_place_team_id no pertenece a selecciones del Mundial de este torneo';
  end if;

  if new.least_goals_conceded_team_id is not null and not public.world_cup_team_is_allowed(new.tournament_id, new.least_goals_conceded_team_id) then
    raise exception 'least_goals_conceded_team_id no pertenece a selecciones del Mundial de este torneo';
  end if;

  if new.revelation_team_id is not null and not public.world_cup_team_is_allowed(new.tournament_id, new.revelation_team_id) then
    raise exception 'revelation_team_id no pertenece a selecciones del Mundial de este torneo';
  end if;

  if new.most_cards_team_id is not null and not public.world_cup_team_is_allowed(new.tournament_id, new.most_cards_team_id) then
    raise exception 'most_cards_team_id no pertenece a selecciones del Mundial de este torneo';
  end if;

  if new.best_debutant_team_id is not null and not public.world_cup_team_is_allowed(new.tournament_id, new.best_debutant_team_id) then
    raise exception 'best_debutant_team_id no pertenece a selecciones del Mundial de este torneo';
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."validate_world_cup_prediction_teams"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."world_cup_is_locked"("p_tournament_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select coalesce(
    (
      select
        c.is_locked
        or (c.lock_at is not null and now() >= c.lock_at)
      from public.world_cup_bonus_config c
      where c.tournament_id = p_tournament_id
    ),
    false
  );
$$;


ALTER FUNCTION "public"."world_cup_is_locked"("p_tournament_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."world_cup_team_is_allowed"("p_tournament_id" "uuid", "p_team_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select exists (
    select 1
    from public.world_cup_teams wct
    where wct.tournament_id = p_tournament_id
      and wct.team_id = p_team_id
  );
$$;


ALTER FUNCTION "public"."world_cup_team_is_allowed"("p_tournament_id" "uuid", "p_team_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "username" "text" NOT NULL,
    "full_name" "text",
    "avatar_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "role" "text" DEFAULT 'user'::"text",
    CONSTRAINT "profiles_role_check" CHECK (("role" = ANY (ARRAY['admin'::"text", 'user'::"text"])))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."round_scores" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "round_number" integer NOT NULL,
    "total_points" integer DEFAULT 0,
    "tournament_id" "uuid" NOT NULL
);


ALTER TABLE "public"."round_scores" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."general_leaderboard" WITH ("security_invoker"='on') AS
 SELECT "p"."id",
    "p"."username",
    "p"."full_name",
    "p"."avatar_url",
    COALESCE("sum"("rs"."total_points"), (0)::bigint) AS "total_points",
    ("count"(DISTINCT "rs"."round_number"))::integer AS "rounds_played"
   FROM ("public"."profiles" "p"
     LEFT JOIN "public"."round_scores" "rs" ON (("p"."id" = "rs"."user_id")))
  GROUP BY "p"."id", "p"."username", "p"."full_name", "p"."avatar_url"
  ORDER BY COALESCE("sum"("rs"."total_points"), (0)::bigint) DESC, "p"."username";


ALTER VIEW "public"."general_leaderboard" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."general_leaderboard_by_tournament" WITH ("security_invoker"='true') AS
 SELECT "rs"."tournament_id",
    "p"."id",
    "p"."username",
    "p"."full_name",
    "p"."avatar_url",
    COALESCE("sum"("rs"."total_points"), (0)::bigint) AS "total_points",
    ("count"(DISTINCT "rs"."round_number"))::integer AS "rounds_played"
   FROM ("public"."profiles" "p"
     LEFT JOIN "public"."round_scores" "rs" ON (("rs"."user_id" = "p"."id")))
  GROUP BY "rs"."tournament_id", "p"."id", "p"."username", "p"."full_name", "p"."avatar_url";


ALTER VIEW "public"."general_leaderboard_by_tournament" OWNER TO "postgres";


CREATE OR REPLACE VIEW "public"."leaderboard" WITH ("security_invoker"='on') AS
 SELECT "p"."id",
    "p"."username",
    "p"."full_name",
    COALESCE("sum"("rs"."total_points"), (0)::bigint) AS "total_points",
    "count"(DISTINCT "rs"."round_number") AS "rounds_played"
   FROM ("public"."profiles" "p"
     LEFT JOIN "public"."round_scores" "rs" ON (("p"."id" = "rs"."user_id")))
  GROUP BY "p"."id", "p"."username", "p"."full_name"
  ORDER BY COALESCE("sum"("rs"."total_points"), (0)::bigint) DESC;


ALTER VIEW "public"."leaderboard" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."matches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "match_date" timestamp with time zone NOT NULL,
    "home_score" integer,
    "away_score" integer,
    "is_finished" boolean DEFAULT false,
    "round_number" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "home_team_id" "uuid" NOT NULL,
    "away_team_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text",
    "match_number" integer NOT NULL,
    "is_playoff" boolean DEFAULT false NOT NULL,
    "playoff_stage" "text",
    "qualifier_team_id" "uuid",
    "tournament_id" "uuid",
    "group_label" "text",
    "external_id" "text",
    CONSTRAINT "matches_playoff_stage_check" CHECK ((("playoff_stage" IS NULL) OR ("playoff_stage" = ANY (ARRAY['32avos'::"text", '16avos'::"text", 'octavos'::"text", 'cuartos'::"text", 'semifinal'::"text", 'final'::"text"])))),
    CONSTRAINT "matches_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'open'::"text", 'closed'::"text", 'finished'::"text"])))
);


ALTER TABLE "public"."matches" OWNER TO "postgres";


COMMENT ON COLUMN "public"."matches"."group_label" IS 'Optional label for match grouping (e.g., Grupo A, Grupo B / Grupo C).';



CREATE TABLE IF NOT EXISTS "public"."payment_allocations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "payment_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "round_number" integer NOT NULL,
    "allocated_amount" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "tournament_id" "uuid" NOT NULL,
    CONSTRAINT "payment_allocations_allocated_amount_check" CHECK (("allocated_amount" > 0))
);


ALTER TABLE "public"."payment_allocations" OWNER TO "postgres";


COMMENT ON TABLE "public"."payment_allocations" IS 'Asignacion de un pago a una fecha especifica del torneo.';



COMMENT ON COLUMN "public"."payment_allocations"."allocated_amount" IS 'Monto asignado a esta fecha puntual dentro del pago.';



CREATE TABLE IF NOT EXISTS "public"."payments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "total_amount" integer NOT NULL,
    "payment_date" "date" DEFAULT CURRENT_DATE NOT NULL,
    "payment_method" "text" DEFAULT 'Transferencia'::"text" NOT NULL,
    "notes" "text",
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "payments_total_amount_check" CHECK (("total_amount" > 0))
);


ALTER TABLE "public"."payments" OWNER TO "postgres";


COMMENT ON TABLE "public"."payments" IS 'Comprobante de pago real recibido de un jugador.';



COMMENT ON COLUMN "public"."payments"."total_amount" IS 'Monto total abonado en este pago (puede cubrir varias fechas).';



COMMENT ON COLUMN "public"."payments"."payment_method" IS 'Medio de pago: Transferencia, Efectivo, etc.';



COMMENT ON COLUMN "public"."payments"."created_by" IS 'Admin que registro el pago.';



CREATE TABLE IF NOT EXISTS "public"."predictions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "match_id" "uuid" NOT NULL,
    "home_prediction" integer NOT NULL,
    "away_prediction" integer NOT NULL,
    "points" integer DEFAULT 0,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "qualifier_prediction_id" "uuid",
    CONSTRAINT "predictions_away_prediction_check" CHECK (("away_prediction" >= 0)),
    CONSTRAINT "predictions_home_prediction_check" CHECK (("home_prediction" >= 0))
);


ALTER TABLE "public"."predictions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."round_finances" (
    "round_number" integer NOT NULL,
    "entry_fee_amount" integer DEFAULT 2000 NOT NULL,
    "prize_amount" integer DEFAULT 0 NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "tournament_id" "uuid" NOT NULL,
    CONSTRAINT "round_finances_entry_fee_amount_check" CHECK (("entry_fee_amount" >= 0)),
    CONSTRAINT "round_finances_prize_amount_check" CHECK (("prize_amount" >= 0))
);


ALTER TABLE "public"."round_finances" OWNER TO "postgres";


COMMENT ON TABLE "public"."round_finances" IS 'Configuracion economica por fecha del torneo.';



COMMENT ON COLUMN "public"."round_finances"."entry_fee_amount" IS 'Valor que paga cada jugador por esta fecha (en centavos o pesos enteros segun convencion del proyecto).';



COMMENT ON COLUMN "public"."round_finances"."prize_amount" IS 'Premio entregado al ganador de esta fecha.';



CREATE OR REPLACE VIEW "public"."round_leaderboard" WITH ("security_invoker"='on') AS
 SELECT "p"."id",
    "p"."username",
    "p"."full_name",
    "rs"."round_number",
    "rs"."total_points"
   FROM ("public"."profiles" "p"
     JOIN "public"."round_scores" "rs" ON (("p"."id" = "rs"."user_id")))
  ORDER BY "rs"."round_number" DESC, "rs"."total_points" DESC;


ALTER VIEW "public"."round_leaderboard" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."round_payments" (
    "round_number" integer NOT NULL,
    "user_id" "uuid" NOT NULL,
    "has_paid" boolean DEFAULT false NOT NULL,
    "paid_at" timestamp with time zone,
    "updated_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."round_payments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."rounds" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "round_number" integer NOT NULL,
    "status" "text" DEFAULT 'pending'::"text",
    "opens_at" timestamp with time zone,
    "closes_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "tournament_id" "uuid",
    "name" "text",
    CONSTRAINT "rounds_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'open'::"text", 'locked'::"text", 'finished'::"text"])))
);


ALTER TABLE "public"."rounds" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."team_external_ids" (
    "source" "text" DEFAULT 'espn'::"text" NOT NULL,
    "external_id" "text" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "external_name" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."team_external_ids" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."teams" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "logo_url" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."teams" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tournaments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "season" "text",
    "type" "text" DEFAULT 'league'::"text",
    "status" "text" DEFAULT 'upcoming'::"text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "tournaments_status_check" CHECK (("status" = ANY (ARRAY['upcoming'::"text", 'active'::"text", 'finished'::"text"]))),
    CONSTRAINT "tournaments_type_check" CHECK (("type" = ANY (ARRAY['league'::"text", 'world_cup'::"text", 'cup'::"text"])))
);


ALTER TABLE "public"."tournaments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."world_cup_bonus_config" (
    "tournament_id" "uuid" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "lock_at" timestamp with time zone,
    "is_locked" boolean DEFAULT false NOT NULL,
    "locked_at" timestamp with time zone,
    "locked_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."world_cup_bonus_config" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."world_cup_bonus_scores" (
    "tournament_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "breakdown" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "total_points" integer DEFAULT 0 NOT NULL,
    "calculated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "world_cup_bonus_scores_range" CHECK ((("total_points" >= 0) AND ("total_points" <= 50)))
);


ALTER TABLE "public"."world_cup_bonus_scores" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."world_cup_teams" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tournament_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."world_cup_teams" OWNER TO "postgres";


ALTER TABLE ONLY "public"."matches"
    ADD CONSTRAINT "matches_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_allocations"
    ADD CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payment_allocations"
    ADD CONSTRAINT "payment_allocations_user_tournament_round_key" UNIQUE ("user_id", "tournament_id", "round_number");



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."predictions"
    ADD CONSTRAINT "predictions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."predictions"
    ADD CONSTRAINT "predictions_user_id_match_id_key" UNIQUE ("user_id", "match_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_username_key" UNIQUE ("username");



ALTER TABLE ONLY "public"."round_finances"
    ADD CONSTRAINT "round_finances_pkey" PRIMARY KEY ("round_number");



ALTER TABLE ONLY "public"."round_finances"
    ADD CONSTRAINT "round_finances_tournament_round_number_key" UNIQUE ("tournament_id", "round_number");



ALTER TABLE ONLY "public"."round_payments"
    ADD CONSTRAINT "round_payments_pkey" PRIMARY KEY ("round_number", "user_id");



ALTER TABLE ONLY "public"."round_scores"
    ADD CONSTRAINT "round_scores_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."round_scores"
    ADD CONSTRAINT "round_scores_user_tournament_round_key" UNIQUE ("user_id", "tournament_id", "round_number");



ALTER TABLE ONLY "public"."rounds"
    ADD CONSTRAINT "rounds_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."rounds"
    ADD CONSTRAINT "rounds_tournament_round_number_key" UNIQUE ("tournament_id", "round_number");



ALTER TABLE ONLY "public"."team_external_ids"
    ADD CONSTRAINT "team_external_ids_pkey" PRIMARY KEY ("source", "external_id");



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_name_key" UNIQUE ("name");



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."teams"
    ADD CONSTRAINT "teams_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."tournaments"
    ADD CONSTRAINT "tournaments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."tournaments"
    ADD CONSTRAINT "tournaments_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."world_cup_bonus_config"
    ADD CONSTRAINT "world_cup_bonus_config_pkey" PRIMARY KEY ("tournament_id");



ALTER TABLE ONLY "public"."world_cup_bonus_scores"
    ADD CONSTRAINT "world_cup_bonus_scores_pkey" PRIMARY KEY ("tournament_id", "user_id");



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_pkey" PRIMARY KEY ("tournament_id");



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_tournament_id_user_id_key" UNIQUE ("tournament_id", "user_id");



ALTER TABLE ONLY "public"."world_cup_teams"
    ADD CONSTRAINT "world_cup_teams_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."world_cup_teams"
    ADD CONSTRAINT "world_cup_teams_tournament_id_team_id_key" UNIQUE ("tournament_id", "team_id");



CREATE INDEX "idx_matches_away_team" ON "public"."matches" USING "btree" ("away_team_id");



CREATE INDEX "idx_matches_date" ON "public"."matches" USING "btree" ("match_date");



CREATE INDEX "idx_matches_finished" ON "public"."matches" USING "btree" ("is_finished") WHERE ("is_finished" = true);



CREATE INDEX "idx_matches_home_team" ON "public"."matches" USING "btree" ("home_team_id");



CREATE INDEX "idx_matches_number" ON "public"."matches" USING "btree" ("match_number", "round_number");



CREATE INDEX "idx_matches_round" ON "public"."matches" USING "btree" ("round_number");



CREATE INDEX "idx_matches_round_order" ON "public"."matches" USING "btree" ("round_number", "match_number", "match_date");



CREATE INDEX "idx_matches_tournament_id" ON "public"."matches" USING "btree" ("tournament_id");



CREATE INDEX "idx_matches_tournament_round" ON "public"."matches" USING "btree" ("tournament_id", "round_number");



CREATE INDEX "idx_predictions_match" ON "public"."predictions" USING "btree" ("match_id");



CREATE INDEX "idx_predictions_user" ON "public"."predictions" USING "btree" ("user_id");



CREATE INDEX "idx_predictions_user_match" ON "public"."predictions" USING "btree" ("user_id", "match_id");



CREATE INDEX "idx_round_payments_round" ON "public"."round_payments" USING "btree" ("round_number");



CREATE INDEX "idx_round_payments_user" ON "public"."round_payments" USING "btree" ("user_id");



CREATE INDEX "idx_round_scores_tournament_round" ON "public"."round_scores" USING "btree" ("tournament_id", "round_number");



CREATE INDEX "idx_round_scores_tournament_user" ON "public"."round_scores" USING "btree" ("tournament_id", "user_id");



CREATE INDEX "idx_round_scores_user" ON "public"."round_scores" USING "btree" ("user_id", "round_number");



CREATE INDEX "idx_rounds_tournament_id" ON "public"."rounds" USING "btree" ("tournament_id");



CREATE INDEX "idx_rounds_tournament_round" ON "public"."rounds" USING "btree" ("tournament_id", "round_number");



CREATE INDEX "idx_teams_name" ON "public"."teams" USING "btree" ("name");



CREATE INDEX "idx_teams_slug" ON "public"."teams" USING "btree" ("slug");



CREATE INDEX "idx_world_cup_bonus_config_lock_at" ON "public"."world_cup_bonus_config" USING "btree" ("lock_at");



CREATE INDEX "idx_world_cup_bonus_scores_tournament" ON "public"."world_cup_bonus_scores" USING "btree" ("tournament_id");



CREATE INDEX "idx_world_cup_predictions_tournament_user" ON "public"."world_cup_predictions" USING "btree" ("tournament_id", "user_id");



CREATE INDEX "idx_world_cup_teams_tournament" ON "public"."world_cup_teams" USING "btree" ("tournament_id");



CREATE UNIQUE INDEX "matches_tournament_external_id_key" ON "public"."matches" USING "btree" ("tournament_id", "external_id") WHERE ("external_id" IS NOT NULL);



CREATE OR REPLACE TRIGGER "check_round_status_transition" BEFORE UPDATE ON "public"."rounds" FOR EACH ROW EXECUTE FUNCTION "public"."validate_round_status_transition"();



CREATE OR REPLACE TRIGGER "check_single_open_round" BEFORE UPDATE ON "public"."rounds" FOR EACH ROW EXECUTE FUNCTION "public"."validate_single_open_round"();

ALTER TABLE "public"."rounds" DISABLE TRIGGER "check_single_open_round";



CREATE OR REPLACE TRIGGER "trg_guard_prediction_write" BEFORE INSERT OR UPDATE ON "public"."predictions" FOR EACH ROW EXECUTE FUNCTION "public"."guard_prediction_write"();



CREATE OR REPLACE TRIGGER "trg_payments_updated_at" BEFORE UPDATE ON "public"."payments" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_prevent_profile_role_change" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_profile_role_change"();



CREATE OR REPLACE TRIGGER "trg_round_finances_updated_at" BEFORE UPDATE ON "public"."round_finances" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_round_payments_sync_finance" AFTER INSERT OR UPDATE OF "has_paid", "paid_at" ON "public"."round_payments" FOR EACH ROW EXECUTE FUNCTION "public"."fn_trigger_sync_payment_finance"();



CREATE OR REPLACE TRIGGER "trg_round_payments_updated_at" BEFORE UPDATE ON "public"."round_payments" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at_round_payments"();



CREATE OR REPLACE TRIGGER "trg_validate_world_cup_prediction_teams" BEFORE INSERT OR UPDATE ON "public"."world_cup_predictions" FOR EACH ROW EXECUTE FUNCTION "public"."validate_world_cup_prediction_teams"();



CREATE OR REPLACE TRIGGER "trg_world_cup_bonus_config_updated_at" BEFORE UPDATE ON "public"."world_cup_bonus_config" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at_timestamp"();



CREATE OR REPLACE TRIGGER "trg_world_cup_official_results_updated_at" BEFORE UPDATE ON "public"."world_cup_official_results" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at_timestamp"();



CREATE OR REPLACE TRIGGER "trg_world_cup_predictions_updated_at" BEFORE UPDATE ON "public"."world_cup_predictions" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at_timestamp"();



CREATE OR REPLACE TRIGGER "update_points_on_match_result" AFTER UPDATE ON "public"."matches" FOR EACH ROW EXECUTE FUNCTION "public"."update_prediction_points"();



ALTER TABLE ONLY "public"."matches"
    ADD CONSTRAINT "matches_away_team_id_fkey" FOREIGN KEY ("away_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."matches"
    ADD CONSTRAINT "matches_home_team_id_fkey" FOREIGN KEY ("home_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."matches"
    ADD CONSTRAINT "matches_qualifier_team_id_fkey" FOREIGN KEY ("qualifier_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."matches"
    ADD CONSTRAINT "matches_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."payment_allocations"
    ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payment_allocations"
    ADD CONSTRAINT "payment_allocations_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id");



ALTER TABLE ONLY "public"."payment_allocations"
    ADD CONSTRAINT "payment_allocations_tournament_round_fkey" FOREIGN KEY ("tournament_id", "round_number") REFERENCES "public"."rounds"("tournament_id", "round_number") ON UPDATE CASCADE ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."payment_allocations"
    ADD CONSTRAINT "payment_allocations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id");



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."predictions"
    ADD CONSTRAINT "predictions_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."predictions"
    ADD CONSTRAINT "predictions_qualifier_prediction_id_fkey" FOREIGN KEY ("qualifier_prediction_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."predictions"
    ADD CONSTRAINT "predictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."round_finances"
    ADD CONSTRAINT "round_finances_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id");



ALTER TABLE ONLY "public"."round_finances"
    ADD CONSTRAINT "round_finances_tournament_round_fkey" FOREIGN KEY ("tournament_id", "round_number") REFERENCES "public"."rounds"("tournament_id", "round_number") ON UPDATE CASCADE ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."round_payments"
    ADD CONSTRAINT "round_payments_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."round_payments"
    ADD CONSTRAINT "round_payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."round_scores"
    ADD CONSTRAINT "round_scores_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id");



ALTER TABLE ONLY "public"."round_scores"
    ADD CONSTRAINT "round_scores_tournament_round_fkey" FOREIGN KEY ("tournament_id", "round_number") REFERENCES "public"."rounds"("tournament_id", "round_number") ON UPDATE CASCADE ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."round_scores"
    ADD CONSTRAINT "round_scores_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rounds"
    ADD CONSTRAINT "rounds_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."team_external_ids"
    ADD CONSTRAINT "team_external_ids_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_bonus_config"
    ADD CONSTRAINT "world_cup_bonus_config_locked_by_fkey" FOREIGN KEY ("locked_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."world_cup_bonus_config"
    ADD CONSTRAINT "world_cup_bonus_config_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."world_cup_bonus_scores"
    ADD CONSTRAINT "world_cup_bonus_scores_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."world_cup_bonus_scores"
    ADD CONSTRAINT "world_cup_bonus_scores_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_best_debutant_team_id_fkey" FOREIGN KEY ("best_debutant_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_champion_team_id_fkey" FOREIGN KEY ("champion_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_least_goals_conceded_team_id_fkey" FOREIGN KEY ("least_goals_conceded_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_most_cards_team_id_fkey" FOREIGN KEY ("most_cards_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_published_by_fkey" FOREIGN KEY ("published_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_revelation_team_id_fkey" FOREIGN KEY ("revelation_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_runner_up_team_id_fkey" FOREIGN KEY ("runner_up_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_third_place_team_id_fkey" FOREIGN KEY ("third_place_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_official_results"
    ADD CONSTRAINT "world_cup_official_results_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_best_debutant_team_id_fkey" FOREIGN KEY ("best_debutant_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_champion_team_id_fkey" FOREIGN KEY ("champion_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_least_goals_conceded_team_id_fkey" FOREIGN KEY ("least_goals_conceded_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_most_cards_team_id_fkey" FOREIGN KEY ("most_cards_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_revelation_team_id_fkey" FOREIGN KEY ("revelation_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_runner_up_team_id_fkey" FOREIGN KEY ("runner_up_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_third_place_team_id_fkey" FOREIGN KEY ("third_place_team_id") REFERENCES "public"."teams"("id");



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."world_cup_predictions"
    ADD CONSTRAINT "world_cup_predictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."world_cup_teams"
    ADD CONSTRAINT "world_cup_teams_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."world_cup_teams"
    ADD CONSTRAINT "world_cup_teams_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE CASCADE;



CREATE POLICY "Matches are viewable by everyone" ON "public"."matches" FOR SELECT USING (true);



CREATE POLICY "Only admins can delete matches" ON "public"."matches" FOR DELETE TO "authenticated" USING ("public"."is_admin"());



CREATE POLICY "Only admins can delete teams" ON "public"."teams" FOR DELETE TO "authenticated" USING ("public"."is_admin"());



CREATE POLICY "Only admins can insert matches" ON "public"."matches" FOR INSERT TO "authenticated" WITH CHECK ("public"."is_admin"());



CREATE POLICY "Only admins can insert teams" ON "public"."teams" FOR INSERT TO "authenticated" WITH CHECK ("public"."is_admin"());



CREATE POLICY "Only admins can manage rounds" ON "public"."rounds" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Only admins can update matches" ON "public"."matches" FOR UPDATE TO "authenticated" USING ("public"."is_admin"());



CREATE POLICY "Only admins can update teams" ON "public"."teams" FOR UPDATE TO "authenticated" USING ("public"."is_admin"());



CREATE POLICY "Predictions are viewable by everyone" ON "public"."predictions" FOR SELECT USING (true);



CREATE POLICY "Profiles are viewable by everyone" ON "public"."profiles" FOR SELECT USING (true);



CREATE POLICY "Round scores are viewable by everyone" ON "public"."round_scores" FOR SELECT USING (true);



CREATE POLICY "Rounds are viewable by everyone" ON "public"."rounds" FOR SELECT USING (true);



CREATE POLICY "Teams are viewable by everyone" ON "public"."teams" FOR SELECT USING (true);



CREATE POLICY "Users can insert own predictions" ON "public"."predictions" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can insert own profile" ON "public"."profiles" FOR INSERT TO "authenticated" WITH CHECK ((( SELECT "auth"."uid"() AS "uid") = "id"));



CREATE POLICY "Users can update own predictions" ON "public"."predictions" FOR UPDATE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Users can update own profile" ON "public"."profiles" FOR UPDATE TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "id"));



ALTER TABLE "public"."matches" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."payment_allocations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payment_allocations: solo admins" ON "public"."payment_allocations" TO "authenticated" USING ((( SELECT "profiles"."role"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())) = 'admin'::"text")) WITH CHECK ((( SELECT "profiles"."role"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())) = 'admin'::"text"));



ALTER TABLE "public"."payments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "payments: solo admins" ON "public"."payments" TO "authenticated" USING ((( SELECT "profiles"."role"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())) = 'admin'::"text")) WITH CHECK ((( SELECT "profiles"."role"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())) = 'admin'::"text"));



ALTER TABLE "public"."predictions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "predictions_insert_torneo_activo" ON "public"."predictions" AS RESTRICTIVE FOR INSERT TO "authenticated" WITH CHECK ((EXISTS ( SELECT 1
   FROM ("public"."matches" "m"
     JOIN "public"."tournaments" "t" ON (("t"."id" = "m"."tournament_id")))
  WHERE (("m"."id" = "predictions"."match_id") AND ("t"."status" = 'active'::"text")))));



CREATE POLICY "predictions_select_propias_o_partido_empezado" ON "public"."predictions" AS RESTRICTIVE FOR SELECT USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR (EXISTS ( SELECT 1
   FROM "public"."matches" "m"
  WHERE (("m"."id" = "predictions"."match_id") AND ("m"."match_date" <= "now"()))))));



CREATE POLICY "predictions_update_torneo_activo" ON "public"."predictions" AS RESTRICTIVE FOR UPDATE TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM ("public"."matches" "m"
     JOIN "public"."tournaments" "t" ON (("t"."id" = "m"."tournament_id")))
  WHERE (("m"."id" = "predictions"."match_id") AND ("t"."status" = 'active'::"text"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM ("public"."matches" "m"
     JOIN "public"."tournaments" "t" ON (("t"."id" = "m"."tournament_id")))
  WHERE (("m"."id" = "predictions"."match_id") AND ("t"."status" = 'active'::"text")))));



ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."round_finances" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "round_finances: escritura solo admins" ON "public"."round_finances" TO "authenticated" USING ((( SELECT "profiles"."role"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())) = 'admin'::"text")) WITH CHECK ((( SELECT "profiles"."role"
   FROM "public"."profiles"
  WHERE ("profiles"."id" = "auth"."uid"())) = 'admin'::"text"));



CREATE POLICY "round_finances: lectura para autenticados" ON "public"."round_finances" FOR SELECT TO "authenticated" USING (true);



ALTER TABLE "public"."round_payments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "round_payments_admin_insert" ON "public"."round_payments" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text")))));



CREATE POLICY "round_payments_admin_select" ON "public"."round_payments" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text")))));



CREATE POLICY "round_payments_admin_update" ON "public"."round_payments" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text"))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles" "p"
  WHERE (("p"."id" = "auth"."uid"()) AND ("p"."role" = 'admin'::"text")))));



CREATE POLICY "round_payments_select_own" ON "public"."round_payments" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."round_scores" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."rounds" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."team_external_ids" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "team_external_ids_select_admin" ON "public"."team_external_ids" FOR SELECT TO "authenticated" USING ("public"."is_admin"());



ALTER TABLE "public"."teams" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tournaments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tournaments_insert_admin" ON "public"."tournaments" FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'admin'::"text")))));



CREATE POLICY "tournaments_select_all" ON "public"."tournaments" FOR SELECT USING (true);



CREATE POLICY "tournaments_update_admin" ON "public"."tournaments" FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."role" = 'admin'::"text")))));



ALTER TABLE "public"."world_cup_bonus_config" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "world_cup_bonus_config_admin_all" ON "public"."world_cup_bonus_config" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "world_cup_bonus_config_select_all" ON "public"."world_cup_bonus_config" FOR SELECT USING (true);



ALTER TABLE "public"."world_cup_bonus_scores" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "world_cup_bonus_scores_admin_write" ON "public"."world_cup_bonus_scores" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "world_cup_bonus_scores_select_all" ON "public"."world_cup_bonus_scores" FOR SELECT USING (true);



ALTER TABLE "public"."world_cup_official_results" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "world_cup_official_results_admin_all" ON "public"."world_cup_official_results" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "world_cup_official_results_select_all" ON "public"."world_cup_official_results" FOR SELECT USING (true);



ALTER TABLE "public"."world_cup_predictions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "world_cup_predictions_insert_own_unlocked" ON "public"."world_cup_predictions" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" = "auth"."uid"()) AND (NOT "public"."world_cup_is_locked"("tournament_id"))));



CREATE POLICY "world_cup_predictions_select_own_or_admin" ON "public"."world_cup_predictions" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) OR "public"."is_admin"()));



CREATE POLICY "world_cup_predictions_update_own_unlocked" ON "public"."world_cup_predictions" FOR UPDATE TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND (NOT "public"."world_cup_is_locked"("tournament_id")))) WITH CHECK ((("user_id" = "auth"."uid"()) AND (NOT "public"."world_cup_is_locked"("tournament_id"))));



ALTER TABLE "public"."world_cup_teams" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "world_cup_teams_admin_all" ON "public"."world_cup_teams" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "world_cup_teams_select_all" ON "public"."world_cup_teams" FOR SELECT USING (true);



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."_lock_round_scores"("p_tournament_id" "uuid", "p_round_number" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_lock_round_scores"("p_tournament_id" "uuid", "p_round_number" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."_recalculate_scores"("p_tournament_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_recalculate_scores"("p_tournament_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."_refresh_round_scores"("p_tournament_id" "uuid", "p_round_number" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_refresh_round_scores"("p_tournament_id" "uuid", "p_round_number" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."_round_collides_with_other_tournament"("p_tournament_id" "uuid", "p_round_number" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."_round_collides_with_other_tournament"("p_tournament_id" "uuid", "p_round_number" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."_round_collides_with_other_tournament"("p_tournament_id" "uuid", "p_round_number" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."_score_differences"("p_tournament_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_score_differences"("p_tournament_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."admin_lock_world_cup_predictions"("p_tournament_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."admin_lock_world_cup_predictions"("p_tournament_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."admin_lock_world_cup_predictions"("p_tournament_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."admin_recalculate_scores"("p_tournament_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."admin_recalculate_scores"("p_tournament_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."admin_recalculate_scores"("p_tournament_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."admin_set_world_cup_lock"("p_tournament_id" "uuid", "p_enabled" boolean, "p_lock_at" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."admin_set_world_cup_lock"("p_tournament_id" "uuid", "p_enabled" boolean, "p_lock_at" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."admin_set_world_cup_lock"("p_tournament_id" "uuid", "p_enabled" boolean, "p_lock_at" timestamp with time zone) TO "service_role";



REVOKE ALL ON FUNCTION "public"."admin_sync_round"("p_tournament_id" "uuid", "p_round_number" integer, "p_round_name" "text", "p_matches" "jsonb", "p_aliases" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."admin_sync_round"("p_tournament_id" "uuid", "p_round_number" integer, "p_round_name" "text", "p_matches" "jsonb", "p_aliases" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."admin_sync_round"("p_tournament_id" "uuid", "p_round_number" integer, "p_round_name" "text", "p_matches" "jsonb", "p_aliases" "jsonb") TO "service_role";



GRANT ALL ON TABLE "public"."world_cup_official_results" TO "anon";
GRANT ALL ON TABLE "public"."world_cup_official_results" TO "authenticated";
GRANT ALL ON TABLE "public"."world_cup_official_results" TO "service_role";



REVOKE ALL ON FUNCTION "public"."admin_upsert_world_cup_official_results"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."admin_upsert_world_cup_official_results"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."admin_upsert_world_cup_official_results"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."admin_verify_scores"("p_tournament_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."admin_verify_scores"("p_tournament_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."admin_verify_scores"("p_tournament_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."calculate_points"("home_pred" integer, "away_pred" integer, "home_real" integer, "away_real" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."calculate_points"("home_pred" integer, "away_pred" integer, "home_real" integer, "away_real" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."calculate_points"("home_pred" integer, "away_pred" integer, "home_real" integer, "away_real" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."debug_match_update"() TO "anon";
GRANT ALL ON FUNCTION "public"."debug_match_update"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."debug_match_update"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."fn_trigger_sync_payment_finance"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."get_all_round_financial_summaries"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_all_round_financial_summaries"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_all_round_financial_summaries"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_all_round_financial_summaries_by_tournament"("p_tournament_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_all_round_financial_summaries_by_tournament"("p_tournament_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_all_round_financial_summaries_by_tournament"("p_tournament_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_my_round_payment_status"("p_round_number" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_my_round_payment_status"("p_round_number" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_round_payment_status"("p_round_number" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_my_round_payment_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_my_round_payment_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_my_round_payment_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_personal_stats"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_personal_stats"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_personal_stats"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_personal_stats_by_tournament"("p_tournament_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_personal_stats_by_tournament"("p_tournament_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_personal_stats_by_tournament"("p_tournament_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_round_financial_summary"("p_round_number" integer) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."get_round_payments_status"("p_round_number" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_round_payments_status"("p_round_number" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_round_payments_status"("p_round_number" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_round_payments_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_round_payments_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_round_payments_status_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_round_predictions_summary"() TO "anon";
GRANT ALL ON FUNCTION "public"."get_round_predictions_summary"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_round_predictions_summary"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_round_predictions_summary"("round_num" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_round_predictions_summary"("round_num" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_round_predictions_summary"("round_num" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_round_predictions_summary_by_tournament_v2"("p_tournament_id" "uuid", "p_round_num" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_round_predictions_summary_by_tournament_v2"("p_tournament_id" "uuid", "p_round_num" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_round_predictions_summary_by_tournament_v2"("p_tournament_id" "uuid", "p_round_num" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_tournament_leaderboard_with_bonus"("p_tournament_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_tournament_leaderboard_with_bonus"("p_tournament_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_tournament_leaderboard_with_bonus"("p_tournament_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."guard_prediction_write"() TO "anon";
GRANT ALL ON FUNCTION "public"."guard_prediction_write"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."guard_prediction_write"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM PUBLIC;



GRANT ALL ON FUNCTION "public"."is_admin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "service_role";



GRANT ALL ON FUNCTION "public"."normalize_prediction_text"("p_text" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."normalize_prediction_text"("p_text" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."normalize_prediction_text"("p_text" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."prediction_points"("p_home_pred" integer, "p_away_pred" integer, "p_qualifier_pred" "uuid", "p_home_real" integer, "p_away_real" integer, "p_is_playoff" boolean, "p_qualifier_real" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."prediction_points"("p_home_pred" integer, "p_away_pred" integer, "p_qualifier_pred" "uuid", "p_home_real" integer, "p_away_real" integer, "p_is_playoff" boolean, "p_qualifier_real" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."prediction_points"("p_home_pred" integer, "p_away_pred" integer, "p_qualifier_pred" "uuid", "p_home_real" integer, "p_away_real" integer, "p_is_playoff" boolean, "p_qualifier_real" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_profile_role_change"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_profile_role_change"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_profile_role_change"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."recalculate_world_cup_bonus"("p_tournament_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."recalculate_world_cup_bonus"("p_tournament_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."recalculate_world_cup_bonus"("p_tournament_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."register_payment"("p_user_id" "uuid", "p_total_amount" integer, "p_payment_date" "date", "p_payment_method" "text", "p_notes" "text", "p_allocations" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."register_payment"("p_user_id" "uuid", "p_total_amount" integer, "p_payment_date" "date", "p_payment_method" "text", "p_notes" "text", "p_allocations" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."register_payment"("p_user_id" "uuid", "p_total_amount" integer, "p_payment_date" "date", "p_payment_method" "text", "p_notes" "text", "p_allocations" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."register_payment_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_total_amount" numeric, "p_payment_method" "text", "p_allocations" "jsonb") TO "anon";
GRANT ALL ON FUNCTION "public"."register_payment_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_total_amount" numeric, "p_payment_method" "text", "p_allocations" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."register_payment_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_total_amount" numeric, "p_payment_method" "text", "p_allocations" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."remove_round_allocation"("p_user_id" "uuid", "p_round_number" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."remove_round_allocation"("p_user_id" "uuid", "p_round_number" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."remove_round_allocation"("p_user_id" "uuid", "p_round_number" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."remove_round_allocation_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_round_number" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."remove_round_allocation_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_round_number" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."remove_round_allocation_by_tournament"("p_tournament_id" "uuid", "p_user_id" "uuid", "p_round_number" integer) TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_round_payment_status"("p_round_number" integer, "p_user_id" "uuid", "p_has_paid" boolean) FROM PUBLIC;



GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."set_updated_at_round_payments"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at_round_payments"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at_round_payments"() TO "service_role";



GRANT ALL ON FUNCTION "public"."set_updated_at_timestamp"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at_timestamp"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at_timestamp"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."sync_one_round_payment_to_finance"("p_user_id" "uuid", "p_round_number" integer, "p_has_paid" boolean, "p_paid_at" timestamp with time zone) FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."update_prediction_points"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."upsert_round_finance"("p_round_number" integer, "p_entry_fee" integer, "p_prize_amount" integer, "p_notes" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."upsert_round_finance"("p_round_number" integer, "p_entry_fee" integer, "p_prize_amount" integer, "p_notes" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."upsert_round_finance"("p_round_number" integer, "p_entry_fee" integer, "p_prize_amount" integer, "p_notes" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."upsert_round_finance_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer, "p_entry_fee" numeric, "p_prize_amount" numeric) TO "anon";
GRANT ALL ON FUNCTION "public"."upsert_round_finance_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer, "p_entry_fee" numeric, "p_prize_amount" numeric) TO "authenticated";
GRANT ALL ON FUNCTION "public"."upsert_round_finance_by_tournament"("p_tournament_id" "uuid", "p_round_number" integer, "p_entry_fee" numeric, "p_prize_amount" numeric) TO "service_role";



GRANT ALL ON TABLE "public"."world_cup_predictions" TO "anon";
GRANT ALL ON TABLE "public"."world_cup_predictions" TO "authenticated";
GRANT ALL ON TABLE "public"."world_cup_predictions" TO "service_role";



REVOKE ALL ON FUNCTION "public"."upsert_world_cup_prediction"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."upsert_world_cup_prediction"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."upsert_world_cup_prediction"("p_tournament_id" "uuid", "p_champion_team_id" "uuid", "p_runner_up_team_id" "uuid", "p_third_place_team_id" "uuid", "p_top_scorer_text" "text", "p_best_player_text" "text", "p_best_goalkeeper_text" "text", "p_least_goals_conceded_team_id" "uuid", "p_revelation_team_id" "uuid", "p_most_assists_text" "text", "p_most_cards_team_id" "uuid", "p_will_there_be_hat_trick" boolean, "p_argentina_stage" "text", "p_final_goals" integer, "p_best_debutant_team_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_round_status_transition"() TO "anon";
GRANT ALL ON FUNCTION "public"."validate_round_status_transition"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_round_status_transition"() TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_single_open_round"() TO "anon";
GRANT ALL ON FUNCTION "public"."validate_single_open_round"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_single_open_round"() TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_world_cup_prediction_teams"() TO "anon";
GRANT ALL ON FUNCTION "public"."validate_world_cup_prediction_teams"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_world_cup_prediction_teams"() TO "service_role";



GRANT ALL ON FUNCTION "public"."world_cup_is_locked"("p_tournament_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."world_cup_is_locked"("p_tournament_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."world_cup_is_locked"("p_tournament_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."world_cup_team_is_allowed"("p_tournament_id" "uuid", "p_team_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."world_cup_team_is_allowed"("p_tournament_id" "uuid", "p_team_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."world_cup_team_is_allowed"("p_tournament_id" "uuid", "p_team_id" "uuid") TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."round_scores" TO "anon";
GRANT ALL ON TABLE "public"."round_scores" TO "authenticated";
GRANT ALL ON TABLE "public"."round_scores" TO "service_role";



GRANT ALL ON TABLE "public"."general_leaderboard" TO "anon";
GRANT ALL ON TABLE "public"."general_leaderboard" TO "authenticated";
GRANT ALL ON TABLE "public"."general_leaderboard" TO "service_role";



GRANT ALL ON TABLE "public"."general_leaderboard_by_tournament" TO "anon";
GRANT ALL ON TABLE "public"."general_leaderboard_by_tournament" TO "authenticated";
GRANT ALL ON TABLE "public"."general_leaderboard_by_tournament" TO "service_role";



GRANT ALL ON TABLE "public"."leaderboard" TO "anon";
GRANT ALL ON TABLE "public"."leaderboard" TO "authenticated";
GRANT ALL ON TABLE "public"."leaderboard" TO "service_role";



GRANT ALL ON TABLE "public"."matches" TO "anon";
GRANT ALL ON TABLE "public"."matches" TO "authenticated";
GRANT ALL ON TABLE "public"."matches" TO "service_role";



GRANT ALL ON TABLE "public"."payment_allocations" TO "anon";
GRANT ALL ON TABLE "public"."payment_allocations" TO "authenticated";
GRANT ALL ON TABLE "public"."payment_allocations" TO "service_role";



GRANT ALL ON TABLE "public"."payments" TO "anon";
GRANT ALL ON TABLE "public"."payments" TO "authenticated";
GRANT ALL ON TABLE "public"."payments" TO "service_role";



GRANT ALL ON TABLE "public"."predictions" TO "anon";
GRANT ALL ON TABLE "public"."predictions" TO "authenticated";
GRANT ALL ON TABLE "public"."predictions" TO "service_role";



GRANT ALL ON TABLE "public"."round_finances" TO "anon";
GRANT ALL ON TABLE "public"."round_finances" TO "authenticated";
GRANT ALL ON TABLE "public"."round_finances" TO "service_role";



GRANT ALL ON TABLE "public"."round_leaderboard" TO "anon";
GRANT ALL ON TABLE "public"."round_leaderboard" TO "authenticated";
GRANT ALL ON TABLE "public"."round_leaderboard" TO "service_role";



GRANT ALL ON TABLE "public"."round_payments" TO "anon";
GRANT ALL ON TABLE "public"."round_payments" TO "authenticated";
GRANT ALL ON TABLE "public"."round_payments" TO "service_role";



GRANT ALL ON TABLE "public"."rounds" TO "anon";
GRANT ALL ON TABLE "public"."rounds" TO "authenticated";
GRANT ALL ON TABLE "public"."rounds" TO "service_role";



GRANT ALL ON TABLE "public"."team_external_ids" TO "anon";
GRANT ALL ON TABLE "public"."team_external_ids" TO "authenticated";
GRANT ALL ON TABLE "public"."team_external_ids" TO "service_role";



GRANT ALL ON TABLE "public"."teams" TO "anon";
GRANT ALL ON TABLE "public"."teams" TO "authenticated";
GRANT ALL ON TABLE "public"."teams" TO "service_role";



GRANT ALL ON TABLE "public"."tournaments" TO "anon";
GRANT ALL ON TABLE "public"."tournaments" TO "authenticated";
GRANT ALL ON TABLE "public"."tournaments" TO "service_role";



GRANT ALL ON TABLE "public"."world_cup_bonus_config" TO "anon";
GRANT ALL ON TABLE "public"."world_cup_bonus_config" TO "authenticated";
GRANT ALL ON TABLE "public"."world_cup_bonus_config" TO "service_role";



GRANT ALL ON TABLE "public"."world_cup_bonus_scores" TO "anon";
GRANT ALL ON TABLE "public"."world_cup_bonus_scores" TO "authenticated";
GRANT ALL ON TABLE "public"."world_cup_bonus_scores" TO "service_role";



GRANT ALL ON TABLE "public"."world_cup_teams" TO "anon";
GRANT ALL ON TABLE "public"."world_cup_teams" TO "authenticated";
GRANT ALL ON TABLE "public"."world_cup_teams" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







