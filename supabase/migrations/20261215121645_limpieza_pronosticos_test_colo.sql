-- Los dos pronósticos del usuario de prueba `test-colo` (14/12). Quedaron de probar RLS
-- en la fase 9: la policy no le deja borrar al dueño un pronóstico de un partido ya
-- empezado, así que se borran desde acá.
--
-- - test-sandbox, fecha 6, partido 4: 2-1
-- - mundial-2026, fecha 2, partido 7: 7-7
--
-- Los dos tienen points = 0 y test-colo no tiene filas en round_scores: no cambia ningún
-- total ni ninguna tabla. Se identifican por usuario, torneo, fecha y partido, no por id.

delete from public.predictions p
using public.profiles pr, public.matches m, public.tournaments t
where p.user_id = pr.id
  and p.match_id = m.id
  and m.tournament_id = t.id
  and pr.username = 'test-colo'
  and (
    (t.slug = 'test-sandbox' and m.round_number = 6 and m.match_number = 4)
    or (t.slug = 'mundial-2026' and m.round_number = 2 and m.match_number = 7)
  );

-- ROLLBACK
-- Como postgres (el guard de pronósticos solo actúa sobre la API):
--
-- insert into public.predictions (user_id, match_id, home_prediction, away_prediction, points)
-- select pr.id, m.id, v.home, v.away, 0
-- from (values ('test-sandbox', 6, 4, 2, 1), ('mundial-2026', 2, 7, 7, 7))
--   v(slug, round_number, match_number, home, away)
-- join public.tournaments t on t.slug = v.slug
-- join public.matches m on m.tournament_id = t.id
--   and m.round_number = v.round_number and m.match_number = v.match_number
-- join public.profiles pr on pr.username = 'test-colo';
