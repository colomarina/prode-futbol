# Esquema de Supabase

Lo que el generador de tipos **no** muestra: CHECKs, scope por torneo, RLS, triggers y cómo se
calculan los puntos. Las columnas y sus tipos están en `src/types/database.ts` (`pnpm types:db`)
y el DDL completo en `supabase/schema.sql`: no se repiten acá.

Los cambios a la base van versionados en `supabase/migrations/` (ver `CLAUDE.md`,
"Migraciones"). Si una migración cambia algo de lo que sigue, actualizar este archivo en el mismo
PR.

## Estados (`text` + CHECK)

Los estados no son enums de Postgres, así que el esquema generado los da como `string | null`.
Valores válidos (verificado contra `supabase/schema.sql` el 15/12):

| Tabla.columna                 | Valores                                                                                                                 | Default    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------- |
| `tournaments.status`          | `upcoming`, `active`, `finished`                                                                                        | `upcoming` |
| `tournaments.type`            | `league`, `world_cup`, `cup`                                                                                            | `league`   |
| `rounds.status`               | `pending`, `open`, `locked`, `finished`                                                                                 | `pending`  |
| `matches.playoff_stage`       | `32avos`, `16avos`, `octavos`, `cuartos`, `semifinal`, `final` (o NULL)                                                 | NULL       |
| `profiles.role`               | `admin`, `user`                                                                                                         | `user`     |
| `world_cup_*.argentina_stage` | `fase_de_grupos`, `dieciseisavos`, `octavos`, `cuartos`, `semifinal`, `tercer_puesto`, `subcampeon`, `campeon` (o NULL) | NULL       |

Otros CHECKs: los goles de `predictions` son `>= 0` y `world_cup_bonus_scores.total_points` va de
0 a 50, igual que `WORLD_CUP_BONUS_MAX_POINTS` en `src/constants/worldCupBonus.ts`.

`rounds.status` ya no lo lee ni lo escribe nadie (ver `CLAUDE.md`, `leaderboardRounds`): la
columna sigue por su CHECK.

## Scope por torneo

Lo que no se ve en los tipos y decide cómo se consulta:

- **`teams` y `team_external_ids` son globales**, sin `tournament_id`: se comparten entre
  torneos. El alias de ESPN se busca por `(source, external_id)`.
- **`predictions` no tiene `tournament_id`**: el scope llega por join con `matches`
  (`matches!inner` + `matches.tournament_id`). Es único por `(user_id, match_id)`, que es el
  `onConflict` del upsert.
- **`round_scores`** es único por `(user_id, tournament_id, round_number)`. Los `round_number`
  se repiten entre torneos, así que una consulta sin `tournament_id` mezcla datos sin dar error.
- **`matches.external_id`** (el id de ESPN) es único por torneo
  (`matches_tournament_external_id_key`, parcial).
- **El cierre del bonus del Mundial** depende solo de `world_cup_bonus_config` (`lock_at`,
  `is_locked`), no de las fechas de los partidos.
- **Pagos** (`payments`, `payment_allocations`, `round_payments`, `round_finances`): sin UI, con
  datos reales. `payments` y `round_payments` no tienen `tournament_id`, y la PK de
  `round_finances` es solo `round_number`: retomar la feature exige arreglar eso primero. Sus
  RPCs se borraron el 15/12 (`supabase/migrations/20261215155716_limpieza_vistas_rol_pagos.sql`, con rollback). Quedan las tablas, sus policies y los dos
  triggers de `round_payments` (`updated_at` y la sincronización con `round_finances`).

## Vistas

No queda ninguna en `public`. `general_leaderboard` se borró el 15/12 (`supabase/migrations/20261215155716_limpieza_vistas_rol_pagos.sql`) y
las demás el 14/12 (`supabase/migrations/20261214202115_limpieza_esquema.sql`).

Las RPCs que usa el cliente están en `CLAUDE.md`, "Capa de datos".

## Políticas RLS y triggers

Inventario del 2026-12-14 (el trigger de `profiles`, del 15/12), después de `docs/sql/2026-12-14_seguridad_pronosticos.sql`. Para
volver a tomarlo: `select * from pg_policies where schemaname = 'public'`.

**El trigger de puntos y el recálculo saltean RLS.** Son `SECURITY DEFINER` con dueño
`postgres`, que tiene `BYPASSRLS` y es dueño de las tablas (ninguna tiene `FORCE RLS`). Por
eso `round_scores` no necesita ninguna policy de escritura.

| Tabla                                                                                               | Lectura                                                                           | Escritura                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `predictions`                                                                                       | Todos **+ RESTRICTIVE**: los propios, o los de partidos con `match_date <= now()` | INSERT y UPDATE del dueño. **RESTRICTIVE**: solo en torneos `active`. Además el trigger `trg_guard_prediction_write`                                             |
| `round_scores`                                                                                      | Todos                                                                             | **Ninguna** desde la API                                                                                                                                         |
| `matches`, `teams`, `rounds`                                                                        | Todos                                                                             | Solo `is_admin()`                                                                                                                                                |
| `tournaments`                                                                                       | Todos                                                                             | INSERT y UPDATE solo admin (por `profiles.role`)                                                                                                                 |
| `profiles`                                                                                          | Todos                                                                             | INSERT y UPDATE del dueño. El trigger `trg_prevent_profile_role_change` (BEFORE INSERT OR UPDATE) impide elegir el `role` al crear el perfil y cambiarlo después |
| `team_external_ids`                                                                                 | Solo admin                                                                        | Solo por `admin_sync_round`                                                                                                                                      |
| `world_cup_predictions`                                                                             | El dueño o el admin                                                               | INSERT y UPDATE del dueño si no está bloqueado (`world_cup_is_locked`)                                                                                           |
| `world_cup_teams`, `world_cup_bonus_config`, `world_cup_bonus_scores`, `world_cup_official_results` | Todos                                                                             | Solo `is_admin()`                                                                                                                                                |
| `payments`, `payment_allocations`, `round_finances`, `round_payments`                               | Admin. `round_finances` lo leen los autenticados; `round_payments`, el dueño      | Solo admin                                                                                                                                                       |

Triggers propios:

| Tabla                   | Trigger                                   | Qué hace                                                                                                                                                 |
| ----------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.users`            | `on_auth_user_created`                    | `handle_new_user`: crea el perfil copiando solo `username` y `full_name` de la metadata                                                                  |
| `matches`               | `update_points_on_match_result`           | Ver "Cálculo de puntos"                                                                                                                                  |
| `predictions`           | `trg_guard_prediction_write`              | Solo para escrituras de la API (`current_user` `authenticated`/`anon`): no deja escribir `points` y descarta sin error la fila de un partido ya empezado |
| `profiles`              | `trg_prevent_profile_role_change`         | Por la API (con JWT): un perfil nuevo nace `user` y el `role` no se puede cambiar. Sin JWT (panel, `service_role`, `handle_new_user`) no interviene      |
| `rounds`                | `check_round_status_transition`           | Valida transiciones de `status`                                                                                                                          |
| `world_cup_predictions` | `trg_validate_world_cup_prediction_teams` | Valida que los equipos sean del torneo                                                                                                                   |
| varias                  | `*_updated_at`                            | Mantienen `updated_at`                                                                                                                                   |

## Cálculo de puntos

Lo hace el trigger `update_points_on_match_result` (`AFTER UPDATE ON matches`, función
`update_prediction_points`). Cuando un partido queda `is_finished` con marcador, recalcula
`predictions.points` de ese partido y rehace `round_scores` de toda la fecha.

- **Una sola regla**: `prediction_points(...)` = `calculate_points(...)` + 1 si es playoff y se
  acertó el clasificado (también cuando el marcador tiene ganador). La usan el trigger,
  `admin_verify_scores` y `admin_recalculate_scores`.
- **Lock por (torneo, fecha)**: el trigger toma un advisory lock transaccional antes de calcular.
  Sin él, dos resultados de la misma fecha guardados a la vez se pisaban el total (pasó en
  clausura-2026, fecha 19).
- **Verificar y recalcular**: `admin_verify_scores(p_tournament_id)` solo lee y devuelve las
  diferencias por fecha y jugador; `admin_recalculate_scores(p_tournament_id)` reescribe solo lo
  que difiere. Las dos exigen `is_admin()`. Sus versiones internas (`_score_differences`,
  `_recalculate_scores`) no tienen permiso de ejecución para los clientes.
- El trigger **no** borra puntos si a un partido se le saca el resultado; el recálculo sí (sin
  resultado, `points` queda en `NULL`).

SQL completo en `docs/sql/2026-12-07_puntos_verificacion_y_carrera.sql`.
