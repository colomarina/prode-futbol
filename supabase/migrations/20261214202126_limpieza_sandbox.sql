-- Fechas 18 a 20 de test-sandbox: quedaron de probar el importador de ESPN y no sirven
-- para nada. Solo datos de prueba del torneo test-sandbox; ningún torneo real se toca.
--
-- Al 14/12: 14 partidos, 3 fechas, 2 pronósticos del admin (1-1 los dos) y 0 filas en
-- round_scores, round_finances y payment_allocations (las tres son FK RESTRICT a rounds:
-- si hubiera alguna, el delete de rounds falla y no se borra nada).
-- predictions tiene FK ON DELETE CASCADE a matches, pero se borran explícitamente igual
-- para que quede escrito.
--
-- El alias de Gimnasia en team_external_ids (ESPN 9) no se toca: los alias se comparten
-- entre torneos.

delete from public.predictions p
using public.matches m, public.tournaments t
where p.match_id = m.id
  and m.tournament_id = t.id
  and t.slug = 'test-sandbox'
  and m.round_number between 18 and 20;

delete from public.matches m
using public.tournaments t
where m.tournament_id = t.id
  and t.slug = 'test-sandbox'
  and m.round_number between 18 and 20;

delete from public.rounds r
using public.tournaments t
where r.tournament_id = t.id
  and t.slug = 'test-sandbox'
  and r.round_number between 18 and 20;

-- ROLLBACK: no hay. Son datos de prueba; se vuelven a generar con "Buscar próxima fecha"
-- en /admin/fechas del sandbox.
