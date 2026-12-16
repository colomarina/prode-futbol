# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Comandos

Package manager: **pnpm** (hay `pnpm-lock.yaml` y `pnpm-workspace.yaml`). Node 22.x.

```bash
pnpm dev            # Vite dev server
pnpm build          # build de producción a dist/
pnpm preview        # servir el build
pnpm test           # vitest run
pnpm test:watch
pnpm test:coverage
pnpm lint           # eslint src
pnpm lint:fix
pnpm typecheck      # tsc --noEmit
pnpm types:db       # regenera src/types/database.ts desde Supabase (pide supabase login)
pnpm format         # prettier --write sobre src/
pnpm format:check
```

**Testing**: Vitest + Testing Library + jsdom. Config en `vitest.config.js`, setup en `src/test/setup.ts` (importa `jest-dom` y hace `cleanup()` después de cada test). Los tests van al lado del archivo que prueban (`matchTiming.ts` → `matchTiming.test.ts`, un componente → `.test.tsx`).

**Los tests están en TypeScript y `tsc` los chequea** (`pnpm typecheck` los incluye). Los fixtures se arman con `src/test/factories.ts` (`makeMatch`, `makeMatchWithTeams`, `makePrediction`, `makeRound`, `makeTournament`, `makeProfile`, `makeTeam`, `makeAnalyzed`): cada una devuelve la fila completa con defaults neutros y el test pisa solo lo que mide. Un objeto escrito a mano con tres columnas no compila contra `Match`, y completarlo a mano en cada test es ruido. Para un valor que puede ser `null`, `definido()` (`src/test/assert.ts`) lo estrecha y falla con nombre si falta, en vez de un `!`. Un test que prueba una entrada que el tipo ya no permite lleva `@ts-expect-error` con el motivo, no un cast.

Para testear un hook de datos: `src/test/supabaseMock.ts` arma un mock del query builder encadenable de Supabase y cuenta consultas por tabla (útil para verificar que el cache deduplica). Ver `useRounds.test.tsx` como referencia — hay que mockear `../lib/supabase` con un getter (`let mock: SupabaseMock`) y envolver el `renderHook` con `createQueryWrapper()` (`src/test/queryWrapper.tsx`: un `QueryClient` por test, con `retry: false`).

CI en `.github/workflows/ci.yml`: corre `lint`, `typecheck`, `format:check`, `test` y `build` en cada push a `main` y en cada PR.

**Tests intermitentes**: casi siempre son la máquina, no el test. Bajo carga, Vitest a veces reporta menos archivos de los que hay (69 de 76) sin ninguna falla, o un worker no arranca: repetir la corrida antes de tocar nada. `lib/supabase.test.ts` precarga `@supabase/supabase-js` en un `beforeAll` porque la primera carga (~3,5 s) caía adentro del primer test y pasaba el timeout. `Playoffs.test.tsx` ("al cambiar de torneo vuelve a abrir en la ronda en curso") falló una vez en la suite completa sin dejar el mensaje: si vuelve, correr con `--reporter=verbose > log` y leer el error antes de tocarlo (acotar sus `getByRole` a la `tablist` ya se probó y no lo acelera).

## TypeScript (fase 7, terminada)

**`src/` está entero en TypeScript, tests incluidos**: no queda ningún `.js`/`.jsx`.

- **`pnpm build` no chequea tipos.** El build lo hace SWC, que borra las anotaciones sin mirarlas, así que **el único chequeo real es `pnpm typecheck`** (`tsc --noEmit`). Está en CI como paso propio; si se saca, un error de tipos llega a producción en verde.
- `tsconfig.json` ya no tiene `allowJs`: un `.js` nuevo en `src/` no se chequea ni se incluye en `pnpm typecheck`. `types: ["vite/client"]` es lo que tipa `import.meta.env` y los imports de `*.module.css`.
- **`strict` está prendido entero desde el 15/12.** Se llegó flag por flag (el 14/12 faltaban `strictNullChecks` con 126 errores y `noImplicitAny` con 82): no apagar una para hacer pasar un archivo. Cómo se resolvió, para seguir igual:
  - **Un `queryFn` con `enabled` lleva una guarda que tira** si falta el id (`if (!tournamentId) throw new Error(...)`). `enabled` ya impide que se llegue ahí: la guarda es para el compilador y para un `refetch` a mano, y es mejor que consultar con `null`. No se usó `skipToken` porque rompe `refetch`, que las pantallas usan para reintentar.
  - **Un id fijo del código que tiene que existir** se pide con una función que tira si falta, como `requireSectionPath('leaderboard')`, en vez de un `!` o de un `Navigate` a `null`.
  - **Para estrechar, un type guard** en la función que ya hacía el chequeo (`isComplete` en `savePredictions`, `isAuthView`), no un cast.
  - **Un `!` para callar al compilador va con el motivo escrito al lado.** Hoy no hay ninguno.
  - **Un `catch` nuevo recibe `unknown`**: para devolverlo en un `{ data, error }` o leer `.message`, pasarlo por `utils/toMutationError`.
- **`typescript` está fijado en `^5.9` a propósito.** `pnpm add -D typescript` instala la 7.x (el compilador nativo nuevo) y `typescript-eslint` declara soporte hasta `<6.1.0`: con la 7 el lint queda con un peer sin resolver. Subir recién cuando typescript-eslint la soporte.
- **`src/types/database.ts` es la verdad y lo genera Supabase** (`pnpm types:db`): no se edita a mano. Está en `.prettierignore` y en los `ignores` de ESLint, porque reformatearlo haría que cada regeneración traiga un diff de formato encima del diff real del esquema.
- **`src/types/domain.ts` le pone los nombres del dominio** (`Match = Tables<'matches'>`) y guarda lo que el generador no puede saber: qué columna está muerta, cuál es el default roto, qué garantiza el cliente. Antes eran interfaces a mano y **varias estaban mal** (`matches.is_finished` es nullable, y `matches.tournament_id` y `rounds.tournament_id` lo eran hasta el 14/12, y se tipaban como obligatorios): escribir tipos a mano es afirmar, no comprobar.
- Las uniones de estado (`TournamentStatus`, `RoundStatus`, …) siguen a mano y **no son el tipo de la columna**: los estados son `text` + CHECK y no enums de Postgres, así que el esquema generado los da como `string | null` (`Enums` viene vacío). Sirven para comparar y estrechar.
- El cliente es `createClient<Database>()`, así que `.from(...).select(...)` devuelve el tipo real, incluidos los embeds con alias. Las RPCs también quedan tipadas.
- Las funciones piden **el subconjunto de columnas que usan** (`Pick<Match, 'home_team_id' | 'away_team_id'>`) en vez de la fila entera: así sirven igual para un registro de la base y para un objeto armado en un test.
- **Los tipos de los componentes se importan de donde viven los datos**, no se redeclaran: las props de una pantalla de estadísticas salen de `utils/stats`, las de una fila de la tabla de `hooks/useLeaderboard`, las del bracket de `hooks/usePlayoffs`. Si un hook cambia su forma, la pantalla deja de compilar.
- ESLint aplica las reglas del proyecto (`no-console`, `import-x`, a11y, prettier) también a `.ts`/`.tsx`, más un bloque de `typescript-eslint` al final que apaga las reglas core que se pisan con las suyas.

Prettier corre **como regla de ESLint** (`prettier/prettier: error`), así que `pnpm lint` falla por problemas de formato. Config: sin punto y coma, comillas simples, `printWidth: 100`, `arrowParens: avoid`.

`.gitignore` ignora `*.config.js` en la raíz, con excepciones explícitas para `eslint.config.js`, `vite.config.js` y `vitest.config.js`. **Un `*.config.js` nuevo en la raíz no se agrega solo: hay que sumarle su propia excepción.**

## Variables de entorno

En `.env` (no versionado), prefijo `VITE_`:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY` — ojo: **no** es `VITE_SUPABASE_ANON_KEY`
- `VITE_ALLOW_UPCOMING_TOURNAMENTS_FOR_ADMINS` — si es `'true'`, los admins también pueden entrar a torneos con status `upcoming`

`.env.example` tiene la lista completa con comentarios.

`src/lib/supabase.ts` **no** debe tirar si faltan las variables: `createClient` se ejecuta al evaluar el módulo, o sea antes de que React monte, así que un throw ahí deja la pantalla en blanco sin mensaje (ni el `ErrorBoundary` llega a existir). En su lugar construye el cliente con placeholders y exporta `missingSupabaseEnvVars`; `App.tsx` lo chequea antes de los providers y renderiza `Common/ConfigError`. En Vercel las variables se configuran por entorno: Production, Preview y Development son listas separadas.

Deploy en Vercel; `vercel.json` reescribe todo a `/index.html` (SPA) y define los headers de seguridad. `connect-src` incluye `https://site.api.espn.com` por el importador de fechas, e `img-src` permite solo el storage de Supabase (escudos, `teams.logo_url`) y `https://flagcdn.com` (banderas del Mundial): **una imagen de otro host no se ve en producción**, así que sumarlo ahí. Además, **`pnpm dev` no aplica estos headers**, así que un error de CSP aparece recién en Vercel y se prueba en el deploy de preview. La CSP incluye `style-src 'unsafe-inline'` porque la app todavía usa cientos de estilos inline y bloques `<style>` inyectados; se puede endurecer cuando eso se migre.

## Arquitectura

React 19 + Vite (SWC) + Supabase, con React Router y TanStack Query. Sin librería de estado global, sin CSS framework. Español en UI, comentarios y mensajes de commit.

### Composición de providers y gating (`src/App.tsx`)

`ErrorBoundary` → `ThemeProvider` → `TournamentProvider` → `AuthProvider` → `AppContent`. El gating es en cascada y determina qué se renderiza:

1. Sin `user` → `<Login />`
2. Ruta `/perfil` (`PROFILE_PATH`; `/profile` es el path viejo) → `<Navigation />` (única vista que no exige torneo activo)
3. Con user pero sin `activeTournament` → `<TournamentSelector />`
4. Con torneo accesible → `<Navigation />`

Son accesibles los torneos con `status === 'active'` y `'finished'` (más `upcoming` para admins si el flag de entorno está activo). Hay un guard con `useEffect` que limpia el torneo si alguien fuerza uno bloqueado vía localStorage.

**Torneos de prueba** (`src/utils/tournamentAccess.ts`): los que tienen slug con prefijo `test-` solo son accesibles y visibles para admins. Se distinguen por slug y no por `status` a propósito — quedan en `active`, o sea escribibles, porque cualquier otro status los volvería `isReadOnly` e inservibles para probar. El filtro se aplica en `App.tsx` (acceso + lista del selector) y en `Sidebar` (contador de "Cambiar torneo"). No hay entorno de desarrollo separado: es el mecanismo para probar contra la base real sin tocar un torneo en curso. Los bancos que hay:

- **`test-sandbox`** (activo, fechas 1 a 17): para probar escrituras. Su **fecha 7** es el banco del guardado de pronósticos: se mueven sus horarios al futuro, se prueba y se restauran (receta al principio de `docs/sandbox-partidos-futuros.sql`). "Verificar puntos" da 0 diferencias desde el 15/12.
- **`test-vacio`** (`finished`, 2 partidos): el banco del modo consulta, para probar un torneo cerrado sin tocar uno real.

**Modo consulta**: `TournamentContext` expone `isReadOnly` (`activeTournament.status !== 'active'`). Es la única definición de "torneo cerrado a escrituras" y la consumen `PredictionForm`, `MatchPrediction`, `WorldCupPredictions`, `Sidebar` (oculta administración), `NavHeader` (badge 🏁) y `Navigation` (entra por la tabla de posiciones en vez del formulario). Cualquier escritura nueva tiene que respetarlo — el gating por status no vive en ningún otro lado. En la base, las policies `predictions_*_torneo_activo` rechazan escribir pronósticos en un torneo no `active`; para el resto de las escrituras nuevas, verificarlo en RLS y no confiar en el guard de UI.

### Multi-torneo: el eje central del código

`TournamentContext` guarda el torneo activo, lo persiste en `localStorage` (`active_tournament_slug`) y aplica su tema. **Casi todo hook de datos recibe `activeTournament?.id` y filtra por `tournament_id`.** Al agregar features nuevas, seguir ese patrón o los datos se mezclan entre torneos.

Existen tres ejes de variación por torneo:

- **Tema visual**: `src/config/tournaments.config.ts` mapea `slug` → paletas CSS (light/dark) que se inyectan como custom properties en `document.documentElement` y setean `data-tournament`. Las claves deben coincidir con `tournament.slug` en Supabase. Un slug nuevo en la DB sin entrada acá se renderiza con la paleta base de `src/index.css`.
- **Fuente de ESPN**: `src/config/espn.config.ts` (`ESPN_SOURCES`) mapea `slug` → liga y temporada de ESPN. Un torneo sin entrada no muestra el botón de importar fechas: **al arrancar un torneo nuevo hay que sumarlo**.
- **Reglas de negocio**: chequeos ad-hoc de slug, sobre todo `slug === 'mundial-2026'` (secciones mundialistas en `Navigation`, colores de grupo en `utils/groupBadgeStyles.ts`, criterios de desempate en `InfoPage/info.config.ts`).

**Al arrancar un torneo nuevo:**

1. crearlo en `tournaments`;
2. sumar su paleta en `config/tournaments.config.ts`;
3. sumar su fuente en `ESPN_SOURCES`;
4. en la primera importación, elegir los seis equipos que ESPN escribe distinto (ver "Importador de ESPN").

**`/admin/mundial` no se puede abrir mientras el Mundial esté `finished`** (`AdminRoute` exige torneo no finalizado). La cubre `AdminWorldCupBonus.test.tsx`, y el 15/12 se recorrió en el navegador simulando el torneo activo. El Mundial 2026 quedó **sin resultados oficiales ni puntos de bonus**: las predicciones se bloquearon a mano el 17/06 y no se cargó nada más.

`ThemeContext` (dark/light) y el tema del torneo están acoplados: al togglear el tema se re-aplica `applyTournamentTheme` leyendo el slug desde localStorage.

### Navegación (React Router)

**`src/components/Navigation/pages-with-sections.config.ts` es la fuente única**: cada sección declara su `id`, su `label` y su **`path`**, y de ahí salen tanto los tabs como el mapa de rutas. Hay tests que verifican que no se desincronicen.

- `src/routes.tsx` — tabla de rutas. Todas las vistas son `React.lazy`, envueltas en `<Page>` (`ErrorBoundary` + `Suspense`): `Suspense` cubre la carga pero **no** los errores, así que sin el boundary un chunk que falla (deploy nuevo con la pestaña vieja abierta) deja la pantalla en blanco.
- Dos guards: `AdminRoute` (rol **y** torneo no finalizado) y `MundialRoute`. Cuando no corresponde, **redirigen** — antes devolvían `null`, o sea una pantalla en blanco.
- `src/components/Navigation/index.tsx` es solo el shell: header, tabs y área de contenido. Deriva la vista y la sección activas de la URL con `resolveRoute`; no tiene estado de navegación propio. Filtra dos tabs: las secciones mundialistas (`MUNDIAL_ONLY_SECTIONS`) y la llave de playoffs, que se muestra solo si el torneo tiene partidos con `is_playoff`. Las rutas siguen existiendo igual, así que un link viejo no se rompe: cae en la pantalla vacía de la vista.
- Navegación global vía menú hamburguesa → `Navigation/Sidebar/menu.config.ts` (`MENU_ITEMS`, con `viewType`: `tournament`, `info`, `stats`, `profile`, `admin`). Cada `viewType` resuelve su path con `getViewDefaultPath`.
- `useHomePath()` decide a dónde lleva `/`: la tabla de posiciones en un torneo finalizado, los pronósticos en uno activo.

Rutas: `/pronosticos`, `/mundialistas`, `/rivales`, `/posiciones`, `/playoffs`, `/reglas/:seccion`, `/estadisticas`, `/perfil`, `/admin/{partidos,fechas,horarios,mundial}`.

**Nunca usar `window.history` ni `window.location` para navegar**: cambia la URL sin avisarle al router, que sigue mostrando la ruta anterior. Usar `useNavigate`. El link del mail de recuperación de contraseña se arma con `PROFILE_PATH` por el mismo motivo.

Para agregar una pantalla: entrada en `MENU_ITEMS` (si es de nivel superior) o en las `*_SECTIONS` correspondientes **con su `path`**, más su `<Route>` en `routes.tsx`.

### Capa de datos

`src/lib/supabase.ts` exporta un único cliente. Toda la lógica de datos vive en `src/hooks/use*.ts`. No queda ninguna lectura fuera de un hook: el progreso de jugadores vive en `useRoundProgress`.

**TanStack Query**: todos los hooks de datos están migrados. Ya no queda ningún `useEffect` de fetching en `src/hooks/`.

- Cliente y defaults en `src/lib/queryClient.ts` (`staleTime` 30s, `retry` 1 en lecturas y **0 en mutaciones**, porque reintentar una escritura duplicaría un pronóstico).
- **Las query keys se arman siempre con `src/lib/queryKeys.ts` y empiezan por el id del torneo.** Es lo que impide que el cache mezcle torneos, igual que el filtro `tournament_id` en las queries. Nunca escribir un array de key a mano.
- `useMatchesMeta` es la consulta compartida de "todos los partidos del torneo" (`id, round_number, match_date, is_finished, is_playoff, external_id`). Su select es un superconjunto a propósito: la usan `useRounds`, `useAllPredictions`, `PredictionForm`, `MatchManager`, `RoundManager`, `AdminMatchSchedule`, `RoundUserSelectors`, `Leaderboard` y `Navigation`. Si necesitás otra columna de esa lista, agregala ahí en vez de crear una query nueva. Sin `tournamentId` la query queda deshabilitada (`enabled`), porque traer los partidos de todos los torneos no sirve para nada.
- Las mutaciones invalidan en vez de parchear estado local, y conservan el contrato `{ data, error }` que ya usan los componentes.
- Las devtools están disponibles en `pnpm dev` (botón abajo a la izquierda); son la forma de verificar que no haya queries duplicadas.
- **Los hooks devuelven referencias estables.** `data ?? []` crea un array nuevo en cada render, y un consumidor que lo use como dependencia de un efecto que setea estado entra en bucle (`Maximum update depth exceeded`). Fue el bug de `/admin/horarios`. Envolver siempre en `useMemo` (`useMatches`, `useMatchesMeta`, `usePredictions`, `usePlayoffs`, `useLeaderboard`, `useAllPredictions`) o usar una constante a nivel de módulo (`EMPTY_DATA` en `useWorldCupBonus`, `EMPTY_MAP` en `useAllPredictions`). Hay un test de esto en `useMatches.test.tsx`.
- Cuándo pedir datos se expresa con `enabled`, no con un `if` adentro de un efecto. Si `enabled` es `false`, `isPending` queda en `true` para siempre: por eso los hooks devuelven `loading` combinado con la misma condición (ver `useMatches`, `usePredictions`).
- `useLeaderboard` exporta `fetchLeaderboardData` aparte del hook: la lógica de ramas (general / por fecha / playoffs / con bonus) vive en una función suelta para que se pueda testear sin montar React.

Los `value` de `TournamentContext` y `ThemeContext` van con `useMemo` y sus funciones con `useCallback`. `TournamentContext` lo consumen ~15 componentes: un objeto nuevo por render re-renderiza el árbol entero.

Tablas/vistas: `tournaments`, `rounds`, `matches`, `teams`, `team_external_ids`, `predictions`, `profiles`, `round_scores`, `world_cup_*` (`teams`, `predictions`, `bonus_config`, `bonus_scores`, `official_results`).

RPCs que usa el cliente: `get_tournament_leaderboard_with_bonus`, `get_round_predictions_summary_by_tournament_v2` (la única variante que queda: la sin scope nunca existió y la `_by_tournament` sin `_v2` se borró el 14/12), `upsert_world_cup_prediction`, `admin_set_world_cup_lock`, `admin_lock_world_cup_predictions`, `recalculate_world_cup_bonus`, `admin_sync_round`, `admin_verify_scores`, `admin_recalculate_scores`.

Las RPCs de pagos y finanzas, `get_personal_stats` y la vista `general_leaderboard` **se borraron de la base el 15/12** (`supabase/migrations/20261215155716_limpieza_vistas_rol_pagos.sql`, con el rollback completo): no las llamaba nadie, y `get_personal_stats` y la vista no filtraban por torneo. Las tablas de pagos siguen, con sus datos. En `public` no queda ninguna vista.

**Nunca consultar sin scope de torneo.** Los `round_number` se repiten entre torneos, así que una query a `round_scores` sin `tournament_id` no devuelve un error: devuelve datos de otros torneos mezclados. Existía un patrón de fallback que ante un error en la query scopeada reintentaba sin el filtro — se eliminó, porque degradaba en silencio a datos incorrectos. Si la consulta con scope falla, propagar el error.

`useRoundProgress` usa solo `_by_tournament_v2`, y **tiene que ser `SECURITY DEFINER`**: cuenta pronósticos ajenos de partidos que no empezaron, que RLS oculta a cualquier lectura normal (ver "Seguridad en la base"). La variante sin `_v2` se borró porque no lo era: con la policy habría contado solo los propios, sin error.

### Seguridad en la base

La app habla directo con Supabase con la clave pública: **cualquier guard del cliente se saltea con un `fetch`**. Lo que de verdad se cumple vive en la base (`docs/sql/2026-12-14_seguridad_pronosticos.sql`, aplicado el 14/12):

- **`round_scores` no se escribe desde la API**: no tiene policy de INSERT/UPDATE. La escriben solo el trigger de puntos y el recálculo, que son `SECURITY DEFINER` con dueño `postgres` y saltean RLS.
- **Trigger `guard_prediction_write` en `predictions`**, que solo actúa si `current_user` es `authenticated` o `anon`, o sea si la escritura viene por la API:
  - `points` no se puede escribir desde la API;
  - **descarta sin error** la fila de un partido ya empezado. Por eso `PredictionForm` cuenta lo guardado con lo que devuelve el upsert (`countSaved`), no con lo enviado.
- **Policy `RESTRICTIVE` de lectura**: los pronósticos ajenos se ven recién con el partido empezado. Una pantalla que necesite contar pronósticos ajenos de partidos futuros va por una RPC `SECURITY DEFINER`.
- **El corte de la base es al inicio del partido y el de la UI 10 minutos antes, a propósito**: la UI usa el reloj del dispositivo, y ese margen evita perder filas en silencio cuando está atrasado.
- **Un trigger o una función nueva que escriba `predictions.points` tiene que correr como `postgres`** (`SECURITY DEFINER`). Si no, el guard le pisa el valor.
- **Para chequear admin en SQL, `is_admin()`**, que es un `EXISTS`. No `(select role from profiles where id = auth.uid()) <> 'admin'`: con un usuario sin perfil da `NULL` y **deja pasar**. Cinco RPCs de pagos lo hacían así; se borraron el 15/12.
- **El `role` no se elige desde la API**: `trg_prevent_profile_role_change` corre en INSERT y UPDATE, y un perfil creado por la API nace `user` aunque pida `admin`.
- **Contraseña mínima de 8**, en Supabase Auth y en el cliente (`MIN_PASSWORD_LENGTH`, `Login/authViews.ts`). Si se cambia, cambiar los dos.

**Riesgos aceptados** (el Security Advisor los sigue marcando):

- **Leaked password protection** está apagada: requiere el plan Pro de Supabase, y el proyecto está en Free.
- **9 funciones `SECURITY DEFINER` ejecutables por usuarios logueados** (al 15/12). Es a propósito: las `admin_*` y `recalculate_world_cup_bonus` chequean `is_admin()` adentro, y `get_round_predictions_summary_by_tournament_v2` y `upsert_world_cup_prediction` necesitan saltear RLS.

**Ordenamiento de tablas**: `src/utils/ranking.ts` (`compareByPoints`, `assignPositions`) es la única forma de ordenar un ranking. Lo usan `useLeaderboard` y las dos agregaciones de `usePersonalStats`. Si una pantalla nueva ordena por su cuenta, va a mostrar posiciones distintas ante empates.

El scoring **no se calcula en el cliente**: lo hace el trigger `update_prediction_points` sobre `matches`, con la regla en la función SQL `prediction_points` (detalle en `docs/supabase-schema.md`, sección "Cálculo de puntos").

**Verificar puntos** (`/admin/partidos`, al final; `MatchManager/ScoreCheck` + `useScoreCheck`): compara lo guardado con lo que da la regla en todo el torneo y, si hay diferencias, ofrece recalcular. Nació del bug de la fecha 19 del clausura-2026: dos resultados guardados en paralelo se pisaron el total de la fecha. El trigger ahora toma un lock por (torneo, fecha) y el panel guarda los resultados uno por uno; **no volver a `Promise.all` para escrituras a `matches`**.

### Migraciones (`supabase/`)

Desde el 14/12 los cambios de la base van **versionados en `supabase/migrations/`**:

- **Un cambio es un archivo `supabase/migrations/<timestamp>_<nombre>.sql`**, con el rollback comentado al final, y se aplica con `apply_migration` (MCP de Supabase) **usando el mismo nombre**. `apply_migration` le pone su propio timestamp: después de aplicarlo, renombrar el archivo local al `version` que devuelve `list_migrations`, o `npx supabase migration list --remote` los va a mostrar desalineados.
- **Antes de commitear, `npx supabase migration list --remote`** tiene que mostrar las mismas versiones local y remota.
- **El historial empieza el 28/11** (las 5 primeras se bajaron con `migration fetch --remote`): lo anterior se aplicó desde el panel. `supabase/schema.sql` es la foto del esquema `public` al 15/12 (`npx supabase db dump --linked --schema public`); **no es una migración y no se aplica**. Al cambiar el esquema, regenerarla con el mismo comando, que **necesita Docker Desktop corriendo**: sin Docker falla y deja el archivo vacío.
- **El dump no sirve tal cual para un rollback de permisos.** Supabase le da `EXECUTE` a `anon`, `authenticated` y `service_role` a toda función nueva (default privileges), y el dump no escribe los `REVOKE` de una función más cerrada que eso. Al recrear una así desde el dump, sumarle los `REVOKE` a mano (ver el rollback de `limpieza_vistas_rol_pagos`). Un rollback se ensaya ida y vuelta en una transacción abortada, comparando definición, dueño y permisos.
- `docs/sql/` es el registro de antes, con explicaciones largas y rollback: no se le suman archivos.
- **Lo que se aplicó antes y ya no está en `docs/` vive en el historial de git:**
  - los registros de las fases 0 a 9 y el SQL de la fase 9 (`docs/plan-fase-9.md`: el trigger del `role` y las policies de torneo `active`), en el commit `4f3c8ff`;
  - el SQL del admin nuevo del 27/11, en `docs/plan-admin.md`;
  - el diseño, los planes y el SQL del importador de ESPN, en el commit `eaac091`.
- `docs/supabase-schema.md` resume lo que el generador de tipos no muestra (CHECKs, scope por torneo, RLS, triggers); las columnas no se repiten ahí.
- **No usar `supabase db push` ni `supabase start`**: no hay entorno local y la base es la de producción. Los comandos del CLI que tocan la base remota llevan `--remote`/`--linked`; sin eso apuntan a un stack local que no existe.

### Reglas de dominio en el cliente

- `src/utils/matchTiming.ts` — fuente única de verdad de tiempos: `PREDICTION_CUTOFF_MINUTES = 10` (cierre de pronósticos), `RESULT_LOAD_DELAY_HOURS = 2` (cuándo el admin puede cargar el resultado), y `getNextActiveRoundNumber()`, que deriva la fecha activa desde los `match_date` (no desde `round.status`). Usar `canPredictMatch()` antes de habilitar cualquier input de pronóstico, y `getResultLoadTime()` para mostrar el horario — no recalcular el delay a mano, o el texto termina mintiendo cuando cambia la constante.
- `src/constants/hiddenPlayers.ts` — `filterHiddenPlayers()` oculta jugadores por coincidencia de nombre normalizado. Se aplica en `useLeaderboard`, `useAllPredictions`, `useRoundProgress` y `usePersonalStats` (este último con `isHiddenPlayer` sobre el perfil embebido, y sin filtrar nunca al usuario propio). **Si agregás una vista con listas de usuarios, aplicalo también**: si un consumidor se lo saltea, los totales dejan de coincidir entre pantallas. Es también como se trata a un jugador suspendido (decidido el 14/12): se oculta, no se marca. El código de "jugador suspendido" de `LeaderboardRow`, que nunca se mostraba, se borró.
- `PREDICTION_CUTOFF_MINUTES` vive solo en `utils/matchTiming.ts` (se borró la copia de `constants/predictions.js`). No volver a duplicarla en el cliente. **En SQL la repite `admin_sync_round`** (los 10 minutos con los que no mueve un horario): si cambia la constante, cambiar también la RPC. El trigger `guard_prediction_write` **no** la repite: corta al inicio del partido a propósito.
- `src/utils/leaderboardRounds.ts` — qué fechas tienen tabla propia en la tabla de posiciones y si el torneo tiene playoffs. **El criterio sale de los partidos, no de `rounds.status`**: una fecha aparece cuando tiene al menos un partido `is_finished`, y las de playoff se detectan por `is_playoff` en vez de por un rango fijo. `rounds.status` **ya no lo lee ni lo escribe nadie**: el panel de estados del admin se borró, porque estaba desincronizado y filtrar por él hacía desaparecer fechas ya jugadas. La columna sigue en la base por su CHECK. Lo consumen `Leaderboard` (opciones del selector) y `Navigation` (mostrar u ocultar el tab de la llave). `getFinishedRoundNumbers` (fechas con todos sus partidos terminados) la usan `RoundUserSelectors`, para el 🏁 de "Ver pronósticos", y `RoundManager`, para decidir si hay fecha en juego: cambiarla pensando solo en el ícono rompe la pantalla de Fechas. `WORLD_CUP_STANDALONE_ROUNDS = {4, 5}` es la única excepción hardcodeada y **solo aplica al Mundial**: ahí 16avos y octavos tienen tabla propia y el resto se agrega en "Cuartos a Final".
- **`match_number` en un playoff es la posición en el cuadro**, no el orden en que se juega: el partido `i` de una ronda sale de los partidos `2i-1` y `2i` de la anterior. Por eso las listas (`useMatches`: formulario, "Ver pronósticos", paneles de admin) ordenan por `match_date` y usan el número solo para desempatar, y el número no se muestra en playoffs (`utils/matchNumber.ts`). La llave (`usePlayoffs`) sí ordena por número. `src/utils/bracket.ts` (`buildBracket`) arma el cuadro y comprueba que los cruces cierren: si no (el Apertura 2026 numeró sus octavos por horario), se dibuja sin conectores. Al cargar un playoff, numerar según el cuadro oficial. El "partido de la fecha" (`round_number === match_number`) no existe en las fechas de playoff.
- **La llave en el celular** va por ronda (tabs) con `BracketMatchCard layout="versus"`: local, marcador o "vs" y visitante en horizontal, como "Mis pronósticos". Un botón, solo debajo de 1024px, alterna con el cuadro de escritorio completo (`layout="stacked"`, scroll horizontal dentro del recuadro). La elección no se persiste.
- `src/constants/worldCupBonus.ts` — preguntas bonus del Mundial con sus puntos (`WORLD_CUP_BONUS_MAX_POINTS = 50`) y el mapa slug → código de país para las banderas de flagcdn.
- Sistema de puntos y desempates (texto que ve el usuario): `src/components/InfoPage/info.config.ts`. El README ya no repite el esquema: apunta acá, que es la única fuente.

### Importador de ESPN (`/admin/fechas`)

"Buscar próxima fecha", en Fechas, trae de ESPN la próxima fecha, o lo que le falta a la que está a medias. Muestra cómo quedaría y guarda recién al confirmar. ESPN no tiene API oficial: es el scoreboard público, sin key, y **se consulta desde el navegador** porque responde con CORS abierto.

- **`src/lib/espn.ts` es el único archivo que habla con ESPN.** Si ESPN cierra CORS, se muda ese archivo a una Edge Function y el resto sigue igual.
- **Lógica:** funciones puras en `src/utils/espnImport/`, testeadas con fixtures recortados de respuestas reales:
  - `parse`: lee el scoreboard;
  - `stage`: etapa y nombre de la fecha;
  - `teams`: mapeo de equipos;
  - `target`: qué fecha buscar;
  - `preview`: comparación con la base y payload.
- **Hook `useEspnImport`:**
  - la vista previa es una query con `enabled: false` que se dispara a mano y se descarta al salir de la pantalla;
  - la confirmación es una mutación;
  - `teamOptions` son los equipos que ya juegan en el torneo, o todos si el torneo no tiene partidos.
- **Guarda la RPC `admin_sync_round`.** Exige `is_admin()` y torneo `active`, y corre todo en una transacción:
  - **nunca borra ni toca resultados**;
  - no cambia el horario de un partido si faltan 10 minutos o menos para la hora vieja o para la nueva;
  - compara los horarios al minuto;
  - devuelve `inserted`, `updated`, `linked` y `skipped`.
- **Identidad de un partido:** `matches.external_id`, el `event.id` de ESPN, único por torneo. Un partido cargado a mano se reconoce por el par de equipos (o por uno solo, si el otro no matchea) y la RPC le completa el id: son los "vinculados".
- **Equipos:**
  - primero por alias en `team_external_ids` (`source = 'espn'`, clave el id de ESPN), y si no hay alias, por nombre normalizado;
  - **los alias se comparten entre torneos**, igual que `teams`;
  - lo que no matchea se elige en la vista previa y queda guardado como alias en la misma confirmación.
- **Playoffs:**
  - la etapa sale del sufijo de `season.slug`: `clausura---quarterfinals` y `clausura---semifinals` ya se vieron, `final` todavía no;
  - se numera por el cuadro, contra la ronda anterior;
  - en la primera ronda de playoffs no hay ronda anterior: propone el número por horario, con aviso, y deja editarlo;
  - una etapa desconocida no deja confirmar.
- **Fase regular:** ESPN no trae número de fecha. Se deduce juntando, en hasta 10 días, partidos de equipos que todavía no juegan la fecha buscada.
  - **Si la última fecha tiene partidos sin resultado**, primero se busca lo que le falta; si ESPN no trae nada nuevo para ella (un postergado ya cargado), se pasa a la siguiente con un aviso. Antes se quedaba en la pendiente: el Apertura 2026 habría quedado 7 fechas trabado.
  - **En dos casos la deducción se corre y solo el admin lo puede ver:** una fecha postergada entera (la 9 del Apertura 2026 se jugó en mayo, después de la 16) y una fecha a la que le falta un partido que ESPN no trae, que se completa con uno de la siguiente. Por eso la vista previa deja **elegir el número de fecha** (solo en fase regular): vuelve a buscar armando esa.
  - **Validada el 15/12 contra las 27 fechas regulares de Apertura y Clausura 2026**, simulando cada importación en orden con el scoreboard histórico de ESPN. Elige los mismos partidos que la base en 24 de 27; las otras 3 son 2 partidos que la base no tiene (la carga a mano se los salteó) y un hueco del caso de arriba. La simulación no quedó en el repo.
  - **Seis equipos no se resuelven por nombre** y en la primera importación del torneo nuevo hay que elegirlos (quedan como alias): Riestra, Estudiantes LP, Unión de Santa Fe, Talleres de Córdoba, Gimnasia de Mendoza y Racing, que ESPN escribe "Deportivo Riestra", "Estudiantes de La Plata", "Unión (Santa Fe)", "Talleres (Córdoba)", "Gimnasia (Mendoza)" y "Racing Club".
- **ESPN marca los partidos terminados con varios estados** (`STATUS_FULL_TIME`, `STATUS_FINAL_PEN`, `STATUS_FINAL_AET`). Por eso se usa `status.type.completed` y no el nombre del estado.
- **En `RoundManager` el importador va fuera del ternario** "fecha en juego / sin fecha". Al confirmar la pantalla cambia de rama, y si el importador estuviera adentro, React lo montaría de nuevo y se perderían la vista previa y el aviso.
- **El selector de equipo** ofrece primero los equipos del torneo y después el resto, para que un equipo que se suma a mitad de torneo también se pueda elegir. **"Cerrado"** muestra el horario de la base, que es el que lo cierra.
- **Cómo se prueba:** en `test-sandbox`, con datos reales copiados del torneo en curso. Validado en producción con los playoffs del Clausura 2026, final incluida, y la fase regular contra el historial (arriba). Un partido postergado que el admin mueve a mano se carga en `/admin/horarios`.

### Estilos

Tres mecanismos conviven: `*.module.css` por componente (lo preferido en código nuevo), estilos inline en JSX (muy común en los componentes viejos y grandes) y bloques `<style>` embebidos (`Navigation` inyecta sus media queries así). Siempre usar las custom properties `--color-*` en vez de hex literales, para que los temas por torneo funcionen. Mobile-first.

Las escalas de espaciado, radio, tipografía y capas viven en `src/styles/tokens.css`, y **cada una sale de contar los valores reales del código, no de una plantilla**. Dos valores quedaron afuera a propósito y conviene saberlo antes de "normalizar" algo: `10px` (al migrar cae en `sm` o en `md` según el caso, así que exige mirar la pantalla) y todo lo que no coincida exacto con un paso de la escala. Cuando un literal no tiene token exacto, se deja como literal **con el motivo escrito al lado** en vez de redondearlo: reemplazarlo es un cambio visual, no un refactor. Y un valor que sale de una geometría y no de una escala lleva token propio con nombre de lo que mide, no un paso de la escala: `--match-badge-offset` (el hueco bajo los badges de una tarjeta de partido) es el ejemplo.

### Accesibilidad (fase 8, terminada)

- **`Common/FormField` es la forma de asociar una etiqueta con un control**: genera el `id` con `useId` y lo inyecta, así que no se puede olvidar. Tiene un modo `group` (`role="group"` + `aria-labelledby`) que **solo va cuando hay varios controles bajo una etiqueta** —una fecha y una hora—; con un control solo, usarlo deja al control sin nombre y nombra al grupo. Ese error estaba en `AdminWorldCupBonus`.
- **`Common/SelectDropdown` no es un `<select>`**, así que un `<label htmlFor>` no tiene a qué apuntar: se nombra con su prop `label`, que acepta un `ReactNode`. Es un `role="listbox"` con `role="option"` y teclado completo (flechas, `Home`/`End`, `Escape` que devuelve el foco, `Tab` que no atrapa). El nombre accesible del disparador apunta **a dos ids** —el del label y el del propio botón— porque `aria-labelledby` pisa el contenido: con uno solo, el valor elegido no se anuncia nunca.
- **`Common/Skeleton` va `aria-hidden`**, así que **quien lo use tiene que anunciar la carga con un `role="status"` en el contenedor**. Un spinner trae el suyo incluido; cambiarlo por cajas sin eso deja la pantalla muda. Y sus medidas tienen que salir de los mismos tokens que el componente que reemplaza: un esqueleto con medidas inventadas causa el layout shift que viene a evitar (ver `LeaderboardTableSkeleton`, que reusa `TABLE_COLUMNS` y el mismo `TableHeader`).
- **`Common/ErrorMessage` es el aviso de error con reintentar.** Un error no es un estado vacío: no usar `EmptyState` para eso. `onRetry` es opcional y sin él no se dibuja el botón.
- **Un `alt` con el nombre de algo que ya está escrito visible al lado se anuncia dos veces**: en ese caso va `alt=""`. La app tiene los dos casos y están comentados donde aparecen (`MatchSelector` los tiene juntos: en `renderOption` el nombre está al lado, en `renderButton` el único texto es "vs").
- **Cuidado con `outline: none`.** El `button:focus-visible` global de `index.css` cubre a los `<button>` por especificidad, pero los inputs solo tienen `input:focus { border-color: var(--color-primary) }`, que no hace nada si el borde ya es de ese color. Fue el caso de `ScoreInput`. Un anillo con `box-shadow` por fuera del borde no depende del color que tenga el borde.
- Las pantallas de escritura (`PredictionForm`, `MatchManager`, `WorldCupPredictions`) son `<form onSubmit>` con `preventDefault`, así que se guardan con Enter. **`Common/Button` tiene `type="button"` por defecto** justamente para que un botón adentro de un form no lo envíe sin querer: el que envía lo declara.

## Verificar en el navegador

- **Simular un estado sin tocar la base:** interceptar la respuesta con `page.route`.
  - Así se probó `/admin/mundial`: se cambió el `status` en la respuesta de `tournaments` y toda escritura (lo que no sea `GET`) se respondió con un éxito falso.
  - Para ESPN se sirvió un scoreboard histórico con el reloj de la página fijo (`page.clock.setFixedTime`).
  - En `playwright-cli run-code` no hay `require`: para leer archivos, servirlos con un `http.server` local y pedirlos con `fetch`.
- **La sesión:** `playwright-cli open --persistent --headed` y login a mano una vez; el perfil la guarda. La salida de `playwright-cli` (`.playwright-cli/`) está en `.gitignore`.
- **Comparar un cambio visual antes y después:**
  1. `git worktree add <tmp> <commit-anterior>`, con una junction a `node_modules` (`New-Item -ItemType Junction`) y el `.env` copiado.
  2. Un segundo `vite --port 5199` sobre el worktree, **con su propio `cacheDir`**. Sin eso, la junction comparte `node_modules/.vite` y el segundo server le cambia la copia de React al primero (`Cannot read properties of null (reading 'useRef')`). Si ya pasó: matar los dos servers, borrar `node_modules/.vite` y levantar de nuevo.
  3. Medir con `getComputedStyle` nodos identificados por contenido, no por posición, incluido el `margin`, y diffear.
  4. Si un diff parece implausible, arreglar el medidor antes de creerle. Si da 0, verificar que las dos versiones estaban en la misma ruta y con los mismos datos.
- **Un estado de carga** se mide reteniéndolo: `page.route` y resolver a mano.
- **El tema** no se cambia con `setAttribute('data-theme')`, porque el tema del torneo escribe la paleta inline en el root: va por `localStorage.setItem('theme', ...)` antes de cargar.

## Puntos a tener en cuenta

- **Ya no hay god components.** La fase 6 los partió: `RoundManager/index.tsx` pasó de ~1.270 líneas a **165** (y a **66** al sacar los estados de fecha) y `MatchPrediction/index.tsx` a **218**. Sacando `types/database.ts` (generado, 1.631) los archivos más grandes son `AdminWorldCupBonus` (365), `Common/SelectDropdown` (361), `config/tournaments.config.ts` (355) y `WorldCupPredictions` (327) — ninguno es un god component. `MatchManager/MatchResult`, que era el de lógica más densa, bajó a 264 al pasar la regla del clasificado a `qualifier.ts`. El conteo de líneas dejó de ser un buen proxy: `SelectDropdown` creció en la fase 8 y fue para mejor (teclado completo y el porqué escrito al lado).
- `MatchManager/MatchResult` usa la misma regla del clasificado por penales que "Mis pronósticos" (`MatchPrediction/qualifier.ts`) y el mismo `Common/QualifierPicker`: el selector aparece solo con empate. El texto de ayuda cambia con la prop `hint`.
- **Un error de carga no se muestra como estado vacío.** "Mis pronósticos" (`getFormPlaceholder`) y "Ver pronósticos" (`useAllPredictions`, que devuelve `error` y `retry`) muestran `Common/ErrorMessage` con reintentar. En "Mis pronósticos" además es una protección de datos: si los pronósticos no cargaron, el formulario **no se dibuja**, porque vacío invitaba a completarlo de nuevo y guardar pisaba lo que había.
- Los paneles de finanzas y pagos (`AdminFinance/`, `AdminPayments/` y sus hooks) se **borraron**: estaban terminados pero no cableados a ninguna vista. Están en el historial de git si algún día se retoma la feature; antes hay que arreglar el esquema, porque `round_payments` y `payments` no tienen `tournament_id`. Las tablas (`payments`, `payment_allocations`, `round_payments`, `round_finances`) siguen en la base con sus datos reales, a propósito; sus RPCs se borraron el 15/12 y las definiciones están en el rollback de `limpieza_vistas_rol_pagos`.
- `no-console` es warning; el código existente usa `// eslint-disable-next-line no-console` para los `console.error` de catch.
- Queda un número de fecha hardcodeado: `WORLD_CUP_STANDALONE_ROUNDS = {4, 5}` en `utils/leaderboardRounds.ts`, solo para el Mundial. El fallback `[17, 18, 19, 20]` de `useLeaderboard` se borró al prender `strict`, junto con las otras ramas sin torneo: `fetchLeaderboardData` exige el torneo y ya no lee la vista `general_leaderboard`, que se borró de la base el 15/12.
