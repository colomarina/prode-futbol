# Esquema de Supabase

Snapshot del esquema tomado el 2026-08-07 desde el panel de Supabase. **No es una migración** —
el repo no tiene SQL versionado, este archivo es solo referencia. Si cambiás la base, actualizalo a mano.

Lo que **no** está capturado acá: el cuerpo de las funciones/RPCs. RLS y triggers están en
"Políticas RLS y triggers", tomados de `pg_policies` / `pg_trigger` el 2026-12-14.

## Enums implícitos (CHECK constraints)

Los estados se modelan con `text` + CHECK, no con tipos enum. Valores válidos:

| Tabla.columna | Valores | Default |
|---|---|---|
| `tournaments.status` | `upcoming`, `active`, `finished` | `upcoming` |
| `tournaments.type` | `league`, `world_cup`, `cup` | `league` |
| `rounds.status` | `pending`, `open`, `locked`, `finished` | `closed` ⚠️ |
| `matches.playoff_stage` | `32avos`, `16avos`, `octavos`, `cuartos`, `semifinal`, `final` (o NULL) | NULL |
| `profiles.role` | `admin`, `user` | `user` |
| `world_cup_predictions.argentina_stage` | `fase_de_grupos`, `dieciseisavos`, `octavos`, `cuartos`, `semifinal`, `tercer_puesto`, `subcampeon`, `campeon` | NULL |

⚠️ **Bug latente**: el default de `rounds.status` es `'closed'`, que **no está en su propio CHECK**
(`pending`/`open`/`locked`/`finished`). Cualquier INSERT en `rounds` que no especifique `status`
explícitamente va a fallar. Los INSERT actuales pasan el status, por eso no salta.

Ojo también con la asimetría: `rounds` usa `locked` y `matches` usa `closed` para el estado equivalente.

## Tablas

### Núcleo del prode

- **`tournaments`** — `id`, `slug` (unique), `name`, `season`, `type`, `status`. Es la raíz del scope
  multi-torneo. El `slug` es la clave que matchea con `src/config/tournaments.config.js`.
- **`teams`** — `id`, `name` (unique), `slug` (unique), `logo_url`. Global, **sin `tournament_id`**:
  los equipos se comparten entre torneos.
- **`rounds`** — `round_number`, `status`, `opens_at`, `closes_at`, `name`, `tournament_id`.
  `name` es opcional; si está vacío la UI cae a `Fecha N` (`src/utils/roundLabels.js`).
- **`matches`** — `match_date`, `home_score`, `away_score`, `is_finished`, `round_number`,
  `match_number`, `is_playoff`, `playoff_stage`, `qualifier_team_id`, `group_label`, `tournament_id`,
  `external_id`. FKs a `teams` para local, visitante y clasificado por penales.
  `external_id` (agregada el 27/11) es el id del partido en ESPN, nullable. Tiene un unique
  parcial con `tournament_id` (`matches_tournament_external_id_key`).
- **`team_external_ids`** (agregada el 27/11): `source`, `external_id`, `team_id` (FK a `teams`)
  y `external_name`. La clave es `(source, external_id)`. Es el alias de un equipo en una fuente
  externa (`espn`), compartido entre torneos. La leen solo los admins y la escribe solo
  `admin_sync_round`.
- **`predictions`** — `user_id` + `match_id`, `home_prediction`, `away_prediction` (ambos `>= 0`),
  `points`, `qualifier_prediction_id`. El upsert del cliente usa `onConflict: 'user_id,match_id'`,
  o sea que existe un unique sobre ese par (no aparece en el DDL de arriba pero está).
  **No tiene `tournament_id`**: el scope llega por join con `matches`.
- **`round_scores`** — `user_id`, `round_number`, `total_points`, `tournament_id` (NOT NULL).
  Lo escribe el servidor; el cliente solo lee. Es la fuente de la tabla de posiciones.

### Bonus del Mundial

- **`world_cup_bonus_config`** — PK `tournament_id`. `enabled`, `lock_at`, `is_locked`,
  `locked_at`, `locked_by`. **El cierre de las predicciones mundialistas depende solo de estas
  columnas**, no de fechas de partido.
- **`world_cup_teams`** — qué selecciones participan de cada mundial.
- **`world_cup_predictions`** — las 14 respuestas bonus por usuario y torneo.
- **`world_cup_official_results`** — PK `tournament_id`. Las respuestas correctas + `published_at`.
- **`world_cup_bonus_scores`** — PK (`tournament_id`, `user_id`). `breakdown` jsonb y `total_points`
  con CHECK `0..50`, que coincide con `WORLD_CUP_BONUS_MAX_POINTS` en `src/constants/worldCupBonus.js`.

### Pagos y finanzas (sin UI cableada)

Estas tablas tienen hooks y componentes (`AdminPayments/`, `AdminFinance/`) pero **no están
conectados a ninguna vista**.

- **`payments`** — pago global de un usuario. **Sin `tournament_id`.**
- **`payment_allocations`** — imputa un pago a una `round_number`. Sí tiene `tournament_id`.
- **`round_payments`** — PK (`round_number`, `user_id`), `has_paid`. **Sin `tournament_id`** —
  por eso existen las RPC `*_by_tournament` como variante nueva y las viejas como fallback.
- **`round_finances`** — PK `round_number` (⚠️ **no** incluye `tournament_id` en la PK, así que
  dos torneos no pueden tener finanzas para la misma `round_number`), `entry_fee_amount` (default 2000),
  `prize_amount`.

### Auth

- **`profiles`** — PK = `auth.users.id`. `username` (unique), `full_name`, `avatar_url`, `role`.
  `role = 'admin'` es lo que habilita la sección de administración (`isAdmin()` en `AuthContext`).

## Vistas y RPCs

`general_leaderboard` es la única vista, y desde el 15/12 no la usa nadie: `useLeaderboard` la leía solo sin torneo activo, y esa rama se borró. Las otras tres y `matches.status` se borraron el 14/12 (`supabase/migrations/20261214202115_limpieza_esquema.sql`); el estado de un partido es `is_finished` más `match_date`.

Las RPCs están inventariadas en `CLAUDE.md`. Varias existen en pares
`nombre` / `nombre_by_tournament` (la segunda, con scope de torneo). El cliente usa solo las
variantes con scope y **nunca cae a la legacy**.

## Políticas RLS y triggers

Inventario del 2026-12-14, después de `docs/sql/2026-12-14_seguridad_pronosticos.sql`. Para
volver a tomarlo: `select * from pg_policies where schemaname = 'public'`.

**El trigger de puntos y el recálculo saltean RLS.** Son `SECURITY DEFINER` con dueño
`postgres`, que tiene `BYPASSRLS` y es dueño de las tablas (ninguna tiene `FORCE RLS`). Por
eso `round_scores` no necesita ninguna policy de escritura.

| Tabla | Lectura | Escritura |
|---|---|---|
| `predictions` | Todos **+ RESTRICTIVE**: los propios, o los de partidos con `match_date <= now()` | INSERT y UPDATE del dueño. **RESTRICTIVE**: solo en torneos `active`. Además el trigger `trg_guard_prediction_write` |
| `round_scores` | Todos | **Ninguna** desde la API |
| `matches`, `teams`, `rounds` | Todos | Solo `is_admin()` |
| `tournaments` | Todos | INSERT y UPDATE solo admin (por `profiles.role`) |
| `profiles` | Todos | INSERT y UPDATE del dueño. El trigger `trg_prevent_profile_role_change` (BEFORE UPDATE) impide cambiarse el `role` |
| `team_external_ids` | Solo admin | Solo por `admin_sync_round` |
| `world_cup_predictions` | El dueño o el admin | INSERT y UPDATE del dueño si no está bloqueado (`world_cup_is_locked`) |
| `world_cup_teams`, `world_cup_bonus_config`, `world_cup_bonus_scores`, `world_cup_official_results` | Todos | Solo `is_admin()` |
| `payments`, `payment_allocations`, `round_finances`, `round_payments` | Admin. `round_finances` lo leen los autenticados; `round_payments`, el dueño | Solo admin |

Triggers propios:

| Tabla | Trigger | Qué hace |
|---|---|---|
| `auth.users` | `on_auth_user_created` | `handle_new_user`: crea el perfil copiando solo `username` y `full_name` de la metadata |
| `matches` | `update_points_on_match_result` | Ver "Cálculo de puntos" |
| `predictions` | `trg_guard_prediction_write` | Solo para escrituras de la API (`current_user` `authenticated`/`anon`): no deja escribir `points` y descarta sin error la fila de un partido ya empezado |
| `profiles` | `trg_prevent_profile_role_change` | No deja cambiarse el `role` por la API |
| `rounds` | `check_round_status_transition` | Valida transiciones de `status` |
| `world_cup_predictions` | `trg_validate_world_cup_prediction_teams` | Valida que los equipos sean del torneo |
| varias | `*_updated_at` | Mantienen `updated_at` |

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
- Se borraron `recalculate_round`, `recalculate_round_scores`, `reset_round` y
  `update_predictions_on_match_finished`: no filtraban por torneo y usaban una clave única que ya
  no existe.

SQL completo en `docs/sql/2026-12-07_puntos_verificacion_y_carrera.sql`.
