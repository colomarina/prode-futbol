alter table public.matches add column external_id text;
create unique index matches_tournament_external_id_key
  on public.matches (tournament_id, external_id) where external_id is not null;

create table public.team_external_ids (
  source text not null default 'espn',
  external_id text not null,
  team_id uuid not null references public.teams(id),
  external_name text not null,
  created_at timestamptz not null default now(),
  primary key (source, external_id)
);
alter table public.team_external_ids enable row level security;
create policy "team_external_ids_select_admin" on public.team_external_ids
  for select to authenticated using (public.is_admin());

create or replace function public.admin_sync_round(
  p_tournament_id uuid, p_round_number integer, p_round_name text,
  p_matches jsonb, p_aliases jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  m jsonb;
  v_existing public.matches%rowtype;
  v_new_date timestamptz;
  v_inserted int := 0;
  v_updated int := 0;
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
      if v_existing.match_date is distinct from v_new_date then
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

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'skipped', v_skipped);
end;
$$;
revoke all on function public.admin_sync_round(uuid, integer, text, jsonb, jsonb) from public, anon;
grant execute on function public.admin_sync_round(uuid, integer, text, jsonb, jsonb) to authenticated;;
