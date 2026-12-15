# Pendientes

Lo único que queda abierto del proyecto, en un solo lugar. Para **arrancar una conversación
nueva sin contexto previo**. Verificado contra el código y la base el **2026-12-15**.

**El refactor (fases 0 a 9) está terminado y en `main`** (fases 5 a 8 con el PR #9). Los
registros de cada fase se borraron: están en el historial de git. El último commit que los
tiene es `4f3c8ff`. Ahí también está el SQL que se aplicó en la fase 9 (`docs/plan-fase-9.md`):
A1, el trigger que impide cambiarse el `role`, y A2, las policies que rechazan escrituras en
torneos no `active`.
El SQL que se aplicó el 27/11 para el admin nuevo (progreso solo con jugadores del torneo y
default de `rounds.status`), con su rollback, está en `docs/plan-admin.md`, Task 1, en el
historial de git.
La seguridad de pronósticos y puntos (14/12) quedó aplicada; su SQL, con rollback, está en
`docs/sql/2026-12-14_seguridad_pronosticos.sql`, y el resumen en `CLAUDE.md`, "Seguridad en la base".
**Desde el 14/12 los cambios de la base van versionados en `supabase/migrations/`** (PR #22): ahí
están también la limpieza de esquema y la del sandbox. La regla está en `CLAUDE.md`, "Migraciones".
El importador de ESPN (PR #17, 30/11) dejó su diseño, sus tres planes y el SQL aplicado, con su
rollback, en el historial de git: el último commit que los tiene es `eaac091`
(`docs/diseno-importar-fecha-espn.md` y `docs/plan-*.md`).

**Hoy no hay ningún torneo real en juego**: `clausura-2026` pasó a `finished` el 14/12 y el
único `active` es `test-sandbox`. Es la ventana para lo que toca la base o el guardado sin riesgo
de pisar una fecha en curso. Al arrancar el torneo nuevo: crearlo en
`tournaments`, sumar su paleta en `config/tournaments.config.ts` y su fuente en
`ESPN_SOURCES` (punto 2).

Nada de esta lista bloquea nada. Cada punto dice qué es y si conviene hacerlo.

| #   | Qué                                                                                        | Tipo       | Riesgo si no se hace                               |
| --- | ------------------------------------------------------------------------------------------ | ---------- | -------------------------------------------------- |
| 1   | [Seguridad: lo que queda](#1-seguridad-lo-que-queda)                                       | config     | bajo: queda solo una opción del plan Pro           |
| 2   | [Importador de ESPN: limitaciones conocidas](#2-importador-de-espn-limitaciones-conocidas) | limitación | nulo: validado en producción                       |
| 3   | [Esquema: lo que queda](#3-esquema-lo-que-queda)                                           | SQL        | nulo: quedan solo las tablas de pagos, a propósito |
| 4   | [Decisiones de producto chicas](#4-decisiones-de-producto-chicas)                          | producto   | nulo: queda solo `/admin/mundial`                  |
| 5   | [TypeScript: hooks sin scope](#5-typescript-hooks-sin-scope)                               | código     | ninguno: resuelto                                  |
| 6   | [Bancos de prueba](#6-bancos-de-prueba)                                                    | referencia | nulo                                               |

---

## 1. Seguridad: lo que queda

**Lo grave se cerró el 14/12** (`docs/sql/2026-12-14_seguridad_pronosticos.sql`, verificado en
transacciones con `ROLLBACK` como `test-colo` y como admin):

- `round_scores` ya no se escribe desde la API. Era el agujero más grave: cualquiera se ponía
  primero en la tabla con un PATCH.
- `predictions.points` ya no lo puede cambiar el dueño.
- El cierre de pronósticos lo hace la base, al inicio del partido.
- Los pronósticos ajenos se ven recién con el partido empezado.
- Sin acceso anónimo a las RPC `SECURITY DEFINER`; `search_path` fijo en todas.

**Contraseña mínima de 8** (14/12): configurada en Supabase Auth y exigida también por el
cliente al registrarse y al cambiarla (`MIN_PASSWORD_LENGTH` en `Login/authViews.ts`). Si se
cambia, cambiar los dos.

**Ya estaba bien** (inventario del 14/12): las RPC `admin_*` chequean `is_admin()`,
`handle_new_user` no copia `role` de la metadata y el bonus del Mundial no deja leer respuestas
ajenas ni escribir con el bloqueo puesto.

Queda:

- **Leaked password protection**: requiere el plan Pro de Supabase (el proyecto está en Free). El
  Security Advisor lo va a seguir marcando.
- El Advisor marca 9 funciones `SECURITY DEFINER` ejecutables por usuarios logueados (al 15/12).
  Es esperado: las `admin_*` y `recalculate_world_cup_bonus` chequean `is_admin()` adentro, y
  `get_round_predictions_summary_by_tournament_v2` y `upsert_world_cup_prediction` tienen que
  ser `SECURITY DEFINER` (ver `CLAUDE.md`, "Seguridad en la base").

**Cerrado el 15/12** (`supabase/migrations/20261215155716_limpieza_vistas_rol_pagos.sql`, ensayado en transacciones abortadas):

- `trg_prevent_profile_role_change` cubre también INSERT: un perfil creado por la API nace
  `user` aunque pida `admin`. Antes, un usuario sin perfil podía crearse uno como admin.
- Se borraron las RPCs de pagos. Cinco chequeaban el rol con
  `(select role from profiles where id = auth.uid()) <> 'admin'`, que con un usuario sin perfil
  da `NULL` y **deja pasar**. Para un chequeo nuevo, usar `is_admin()`, que es `EXISTS`.

## 2. Importador de ESPN: limitaciones conocidas

**Terminado y validado en producción.** Importó los cuartos, las semis (fecha 19) y la final del
Clausura (fecha 20, el 08/12), y funcionó bien de punta a punta: la final confirmó el slug
`final` de `utils/espnImport/stage.ts`, la última etapa que faltaba ver. Cómo funciona:
`CLAUDE.md`, "Importador de ESPN".

Al arrancar el torneo nuevo, sumarlo a `ESPN_SOURCES` (`config/espn.config.ts`): sin entrada no
aparece el botón.

Lo que sigue son límites aceptados del diseño, no tareas. Se miran solo si alguno molesta:

- **Fase regular**: en producción se usó solo en playoffs. La deducción del número de fecha
  (hasta 10 días, equipos que todavía no juegan esa fecha) está cubierta por tests con fixtures;
  la vista previa muestra todo antes de guardar, así que un error se ve antes de confirmar.
- **Un partido postergado traba la búsqueda** (`target.ts`): el botón sigue buscando esa fecha,
  con el aviso "tiene partidos sin resultado", y no pasa a la siguiente. Se resuelve a mano.
- **"Cerrado" no dice por qué** (`PreviewRow`): muestra el horario de ESPN y no el de la base.
  Mejor sería "Cerrado (cargado hoy 14:51)".
- **El selector de equipo ofrece solo los equipos que ya juegan en el torneo**
  (`useEspnImport`): un equipo que se suma a mitad de torneo no se puede elegir.

## 3. Esquema: lo que queda

**La limpieza se hizo el 14/12** (`supabase/migrations/20261214202115_limpieza_esquema.sql`, con
rollback): `tournament_id` es `NOT NULL` en `matches` y `rounds`, `matches.status` ya no existe
(`admin_sync_round` dejó de escribirla), y se borraron las vistas `general_leaderboard_by_tournament`,
`leaderboard` y `round_leaderboard`, el trigger deshabilitado `check_single_open_round` con su
función, `debug_match_update` y las dos `get_round_predictions_summary` sin scope.
`calculate_points` **queda**: la llama `prediction_points`.

Queda:

- **Las tablas de pagos** (`payments`, `payment_allocations`, `round_payments`,
  `round_finances`) **se dejan a propósito**: tienen datos reales (97 pagos, 142 registros por
  fecha y 10 finanzas) y ninguna pantalla las usa. Sus RPCs se borraron el 15/12 (`supabase/migrations/20261215155716_limpieza_vistas_rol_pagos.sql`), y su
  rollback tiene las definiciones si se retoma la feature. Ojo: `round_payments` no tiene
  `tournament_id`.

La vista `general_leaderboard` y la RPC `get_personal_stats` se borraron en la misma migración.

`docs/supabase-schema.md` se redujo el 15/12 a lo que el generador de tipos no muestra.

## 4. Decisiones de producto chicas

Resueltas el 14/12:

- **Suspendidos**: quedan **ocultos** (`constants/hiddenPlayers`). Se borró el código de
  "jugador suspendido" de `LeaderboardRow`, que nunca se mostraba.
- **El `36px` duplicado** pasó a un token, `--match-badge-offset` (`styles/tokens.css`), que usan
  `MatchHeader`, `MatchManager/MatchResult` y el esqueleto de "Mis pronósticos".
- **Área táctil del `InfoButton`**: 44×44 con un pseudo-elemento transparente, sin cambiar lo
  que se ve (`InfoButton.module.css`).
- **`QualifierPicker`**: un solo tab stop y flechas que eligen, como pide APG.
- **El esqueleto de pronósticos no reserva lugar para los avisos**, a propósito: se dibuja antes
  de tener los datos, y reservarlo siempre dejaría un hueco en el caso común.

Queda:

- **`/admin/mundial` nunca se abrió después de la fase 8**: `AdminRoute` exige torneo no
  finalizado y el único Mundial está `finished`. Se prueba con el próximo Mundial activo.

## 5. TypeScript: hooks sin scope

**`strict` está prendido entero desde el 15/12** (PR B): eran 126 errores de `strictNullChecks`
y 82 de `noImplicitAny`. Cómo se resolvió está en `CLAUDE.md`, "TypeScript". Los argumentos
del bonus del Mundial se arreglaron en la base, con `default null`
(`supabase/migrations/…_bonus_mundial_args_nullables.sql`).

**El test intermitente era `lib/supabase.test.ts`**: la primera carga de
`@supabase/supabase-js` (~3,5 s) caía adentro del primer test y bajo carga pasaba los 5 s de
timeout. Se precarga en un `beforeAll`. En 10 corridas seguidas las dos fallas que hubo fueron
por sobrecarga de la máquina (workers que no arrancaban), no por un test.

Después, ya con eso arreglado, `Playoffs.test.tsx` ("al cambiar de torneo vuelve a abrir en la
ronda en curso") falló una vez en la suite completa y pasó en las 5 corridas siguientes. Es
sincrónico, así que lo único que lo corta es el timeout; el mensaje no quedó guardado. Si
vuelve, correr con `--reporter=verbose > log` y mirar el error antes de tocarlo: acotar sus
`getByRole` a la `tablist` se probó y no lo hace más rápido (~300 ms igual).

**Los tests están en TypeScript desde el 15/12** (PR C): los 76 archivos, con fixtures armados
por `src/test/factories.ts`. `tsc` los chequea y se fue `allowJs`. Al tiparlos aparecieron dos
tipos que mentían: `normalizeStats` prometía recibir los grupos completos cuando existía para
completar los que la RPC devolvía a medias (se borró después, ver abajo), y
`countByProgressLevel` pedía la fila entera del progreso para leer un campo.

**Los hooks exigen el torneo desde el 15/12**: `useMatches`, `usePredictions` y
`usePersonalStats` filtraban por torneo solo si había uno, así que sin torneo consultaban sin
scope. Ahora el torneo va en `enabled`, igual que en `useLeaderboard`. `usePersonalStats` sin
torneo llamaba a la RPC `get_personal_stats`, que no filtra: esa rama se borró junto con
`normalizeStats`, que existía solo para completar lo que devolvía. En el mismo PR, los `catch` de
`useEspnImport` y `useScoreCheck` pasan por `toMutationError` en vez de `error as Error`.

No queda nada abierto en este punto.

## 6. Bancos de prueba

Los pronósticos sueltos de `test-colo` se borraron el 15/12
(`supabase/migrations/20261215121645_limpieza_pronosticos_test_colo.sql`). Lo que queda es a
propósito:

- **`test-sandbox`** (activo): el torneo para probar escrituras. Su **fecha 7** es el banco del
  guardado de pronósticos: se mueven sus horarios al futuro, se prueba y se restauran (receta al
  principio de `docs/sandbox-partidos-futuros.sql`). Llega hasta la fecha 17. El alias de
  Gimnasia en `team_external_ids` (ESPN `9`) vale para todos los torneos.
  "Verificar puntos" marca 6 diferencias en las fechas 6 y 7 (al 15/12): son pronósticos de
  agosto de partidos sin terminar, guardados con `points = 0` donde la regla espera `null`. No
  mueven ningún total; recalcular el sandbox las limpia.
- **`test-vacio`** (`finished`, 2 partidos): el banco del modo consulta, para probar un torneo
  cerrado sin tocar uno real.

---

## Anexo: cómo se verifica un cambio visual

Lo que funcionó en las fases 6 y 8, para la próxima vez que haga falta comparar antes/después:

1. `git worktree add <tmp> <commit-anterior>` y una junction a `node_modules`
   (`New-Item -ItemType Junction`). Copiar el `.env`.
2. Un segundo `vite --port 5199` sobre el worktree **con su propio `cacheDir`**. Es
   obligatorio: la junction comparte `node_modules/.vite` y el segundo server le cambia la copia
   de React al primero (`Cannot read properties of null (reading 'useRef')`).
   ```js
   import { defineConfig, mergeConfig } from 'vite'
   import base from './vite.config.js'
   export default mergeConfig(base, defineConfig({ cacheDir: './.vite-diff' }))
   ```
   Si ya se rompió: matar los dos servers, borrar `node_modules/.vite` y levantar de nuevo.
3. Playwright sobre los dos puertos copiando el `localStorage` para llevar la sesión: un
   Chromium headed con `--remote-debugging-port`, login a mano una vez y `connectOverCDP`.
   `playwright-core` instalado fuera del repo.
4. Medir `getComputedStyle` de nodos identificables por contenido, no por posición, y diffear.
   Incluir `margin`.
5. Si un diff parece implausible, **arreglar el medidor antes de creerle**. Y si da 0, verificar
   que las dos versiones estaban en la misma ruta, con los mismos datos.

Para medir un estado de carga hay que retenerlo (`page.route` y resolver a mano). El tema no se
cambia con `setAttribute('data-theme')`: va por `localStorage.setItem('theme', ...)` antes de
cargar, porque el tema del torneo escribe la paleta inline en el root.
