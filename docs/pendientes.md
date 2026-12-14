# Pendientes

Lo único que queda abierto del proyecto, en un solo lugar. Para **arrancar una conversación
nueva sin contexto previo**. Verificado contra el código y la base el **2026-12-14**.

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

| # | Qué | Tipo | Riesgo si no se hace |
| --- | --- | --- | --- |
| 1 | [Seguridad: lo que queda](#1-seguridad-lo-que-queda) | config | bajo: solo opcionales |
| 2 | [Importador de ESPN: limitaciones conocidas](#2-importador-de-espn-limitaciones-conocidas) | limitación | nulo: validado en producción |
| 3 | [Esquema: lo que queda](#3-esquema-lo-que-queda) | SQL | nulo: prolijidad |
| 4 | [Decisiones de producto chicas](#4-decisiones-de-producto-chicas) | producto | nulo |
| 5 | [Deuda de TypeScript y tests](#5-deuda-de-typescript-y-tests) | código | nulo: no cambia comportamiento |
| 6 | [Datos de prueba sueltos](#6-datos-de-prueba-sueltos) | base | nulo |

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
- **Opcional**: `trg_prevent_profile_role_change` cubre UPDATE y no INSERT, y `profiles` tiene
  policy de INSERT del dueño. No es explotable hoy, porque el perfil se crea en el alta y un
  segundo INSERT choca por PK. Pasarlo a `before insert or update` lo cierra del todo.
- El Advisor sigue marcando 14 funciones `SECURITY DEFINER` ejecutables por usuarios logueados
  (al 14/12). Es esperado: las `admin_*` y las de pagos chequean el rol adentro, y
  `get_round_predictions_summary_by_tournament_v2` y `upsert_world_cup_prediction` tienen que
  ser `SECURITY DEFINER` (ver `CLAUDE.md`, "Seguridad en la base"). Si algún día se borran las de
  pagos, la lista baja a 9.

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

- **La superficie de pagos** (`payments`, `payment_allocations`, `round_payments`,
  `round_finances` y sus funciones) **se deja a propósito**: tiene datos reales (97 pagos, 142
  registros por fecha y 10 finanzas al 14/12) y ninguna pantalla la usa. Si algún día se retoma
  la feature, ojo: `round_payments` no tiene `tournament_id`.
- **Reducir `docs/supabase-schema.md`** a lo que el generador no cubre. RLS y triggers ya
  están volcados (14/12); lo que sobra son las tablas, que repite `types/database.ts`.

## 4. Decisiones de producto chicas

- **El `marginTop: 36px` de `MatchManager/MatchResult`** está duplicado en
  `MatchHeader.module.css`: las dos tarjetas implementan por su cuenta el patrón "badge absoluto
  arriba + contenido corrido". La regla del clasificado ya se unificó (`qualifier.ts` +
  `Common/QualifierPicker`); falta este literal.
- **`/admin/mundial` nunca se abrió después de la fase 8**: `AdminRoute` exige torneo no
  finalizado y el único Mundial está `finished`. Se mira cuando haya un Mundial activo.
- **El globito del suspendido no se renderiza nunca**: `SUSPENDED_PLAYERS` son los mismos
  nombres que dos grupos de `constants/hiddenPlayers`, y `useLeaderboard` filtra los ocultos.
  Hay que decidir si esos jugadores van ocultos o suspendidos.
- **El esqueleto de pronósticos queda corto en una fecha con avisos** (la tarjeta real crece).
  Es de gusto: si molesta, se ajusta.
- **El área táctil del `InfoButton`** es 39×32.5: pasa el mínimo WCAG (24) y no la
  recomendación (44). Un intento de agrandarla sin cambiar lo visible se revirtió.
- **`QualifierPicker` es un `radiogroup` con dos tab stops** en vez del tab stop único con
  flechas que pide APG. No está roto. Se rediseñó el 17/11 (dos botones lado a lado) sin cambiar
  esto.

## 5. Deuda de TypeScript y tests

No cambia comportamiento ni aspecto. Se hace cuando haya ganas.

**`strict`, medido el 14/12** con `tsc --noEmit --<flag>`:

| Flag | Errores |
| --- | --- |
| `strictPropertyInitialization` | 0 propios (exige `strictNullChecks`: se prende junto con ella) |
| `noImplicitAny` | 82 (eran 100) |
| `strictNullChecks` | 126 |

`useUnknownInCatchVariables` se prendió el 14/12 (los `catch` pasan por `utils/toMutationError`).
`noImplicitAny` y `strictNullChecks` bajan solas al tocar archivos por otra razón. Una parte de los de
`strictNullChecks` son los argumentos de las RPC del bonus del Mundial declarados no nullables:
se arreglan en la base, no peleándolos desde TypeScript.

**Test intermitente**: el 14/12 una corrida local de `pnpm test` dio 1 falla y las dos
siguientes (y el CI) pasaron los 672. No se llegó a ver cuál era. Si vuelve a pasar, correr con
`--reporter=verbose` y anotar el nombre: lo más probable es un `waitFor` con timeout justo bajo
carga.

**Tests:** los 76 archivos siguen en `.js`. Migrarlos es trabajo de fixtures (un fixture parcial
falla por propiedades faltantes), así que va junto con `strictNullChecks`, con factories que
armen objetos completos.

## 6. Datos de prueba sueltos

- Dos pronósticos de `test-colo` que RLS no le deja borrar al dueño: un `2-1` en `test-sandbox`
  (fecha 6, partido 4, `id 10db5a14-…`) y un `7-7` en `mundial-2026`. Inocuos.
- `test-vacio` sigue en `finished` (quedó así para probar A2). Se puede devolver a `active`.
- `test-sandbox`, fecha 7: 4 partidos a futuro (ya pasados) y 4 pronósticos del admin, de la
  fase 8. El rollback está al final de `docs/sandbox-partidos-futuros.sql`.
- `test-sandbox` llega hasta la fecha 17 (las 18 a 20 se borraron el 14/12). El alias de
  Gimnasia en `team_external_ids` (ESPN `9`) quedó a propósito: vale para todos los torneos.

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
