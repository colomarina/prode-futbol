-- El EXECUTE de anon venía de PUBLIC; authenticated conserva su grant explícito.
revoke execute on function public.admin_lock_world_cup_predictions(uuid) from public;
revoke execute on function public.admin_set_world_cup_lock(uuid, boolean, timestamptz) from public;
revoke execute on function public.admin_upsert_world_cup_official_results(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid) from public;
revoke execute on function public.recalculate_world_cup_bonus(uuid) from public;
revoke execute on function public.upsert_world_cup_prediction(uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, boolean, text, integer, uuid) from public;
revoke execute on function public.get_round_predictions_summary_by_tournament_v2(uuid, integer) from public;;
