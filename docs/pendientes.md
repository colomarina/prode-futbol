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
El importador de ESPN (PR #17, 30/11) dejó su diseño, sus tres planes y el SQL aplicado, con su
rollback, en el historial de git: el último commit que los tiene es `eaac091`
(`docs/diseno-importar-fecha-espn.md` y `docs/plan-*.md`).

Nada de esta lista bloquea nada. Cada punto dice qué es y si conviene hacerlo.

| # | Qué | Tipo | Riesgo si no se hace |
| --- | --- | --- | --- |
| 1 | [Seguridad: lo que queda](#1-seguridad-lo-que-queda) | config | bajo: lo grave se cerró el 14/12 |
| 2 | [Importador de ESPN: limitaciones conocidas](#2-importador-de-espn-limitaciones-conocidas) | limitación | bajo: la vista previa frena lo que no reconoce |
| 3 | [Limpieza de esquema](#3-limpieza-de-esquema) | SQL | nulo: prolijidad |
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

**Ya estaba bien** (inventario del 14/12): las RPC `admin_*` chequean `is_admin()`,
`handle_new_user` no copia `role` de la metadata y el bonus del Mundial no deja leer respuestas
ajenas ni escribir con el bloqueo puesto.

Queda:

- **Contraseña**: mínimo 8 en Auth → Providers → Email, y en `Login/index.tsx:184` y
  `UserProfile/index.tsx:113,247` (hoy 6). Prender *leaked password protection* (el Security
  Advisor lo marca).
- **CSP `img-src https:`** (`vercel.json`): achicarla a los hosts reales. Primero
  `select distinct substring(logo_url from '^https?://[^/]+') from teams;`, y lo mismo con
  `profiles.avatar_url`. Verificar en un preview de Vercel que no falte ningún escudo.
- **Migraciones versionadas**: adoptar `supabase/migrations/` (`supabase db pull` arma la base
  inicial). Hoy el SQL aplicado vive en `docs/sql/`.
- **Opcional**: `trg_prevent_profile_role_change` cubre UPDATE y no INSERT, y `profiles` tiene
  policy de INSERT del dueño. No es explotable hoy, porque el perfil se crea en el alta y un
  segundo INSERT choca por PK. Pasarlo a `before insert or update` lo cierra del todo.
- El Advisor sigue marcando que los usuarios logueados pueden ejecutar funciones
  `SECURITY DEFINER`. Es esperado: todas las de admin y las de pagos chequean el rol adentro.
  Las de pagos se van con la limpieza del punto 3.

## 2. Importador de ESPN: limitaciones conocidas

**Terminado y en uso en producción desde el 30/11.** Importó los cuartos, las semis (fecha 19)
y la final del Clausura (fecha 20, el 08/12, lo que confirmó el slug `final` de
`utils/espnImport/stage.ts`). Cómo funciona: `CLAUDE.md`, "Importador de ESPN".

Lo que sigue son límites aceptados del diseño, no tareas:

- **Al arrancar el torneo nuevo**: sumarlo a `ESPN_SOURCES` (`config/espn.config.ts`) y probar
  la fase regular en el sandbox apenas ESPN publique el fixture. La deducción del número de
  fecha (hasta 10 días, equipos que todavía no juegan esa fecha) solo se probó con fixtures.
- **Un partido postergado traba la búsqueda** (`target.ts`): el botón sigue buscando esa fecha,
  con el aviso "tiene partidos sin resultado", y no pasa a la siguiente. Se resuelve a mano.
- **"Cerrado" no dice por qué** (`PreviewRow`): muestra el horario de ESPN y no el de la base.
  Mejor sería "Cerrado (cargado hoy 14:51)".
- **El selector de equipo ofrece solo los equipos que ya juegan en el torneo**
  (`useEspnImport`): un equipo que se suma a mitad de torneo no se puede elegir.
- **Cruce con el punto 3**: `admin_sync_round` escribe `matches.status`.

## 3. Limpieza de esquema

Nada de esto rompe nada hoy. Era la "entrega B" de la fase 9.

- **`NOT NULL` en `matches.tournament_id` y `rounds.tournament_id`.** Siguen nullables al 14/12.
  Lo más sano de la lista. Rollback trivial (`drop not null`).
  ```sql
  alter table public.matches alter column tournament_id set not null;
  alter table public.rounds  alter column tournament_id set not null;
  ```
- **Borrar `matches.status`** (columna muerta: el cliente no la lee). Antes, confirmar en
  `pg_depend` y en los cuerpos de función que nada la referencia. **`admin_sync_round` la
  referencia**: inserta `status = 'pending'`, así que hay que sacarla de la RPC primero. Después `pnpm types:db` y
  `pnpm typecheck`.
- **Vistas sin uso** (`general_leaderboard_by_tournament`, `leaderboard`, `round_leaderboard`) y
  **la superficie de pagos** (`payments`, `payment_allocations`, `round_payments`,
  `round_finances` + sus funciones). Siguen todas al 14/12. `DROP` de alto riesgo: revisar
  `pg_depend` antes. Si algún día se retoma la feature de pagos, ojo: `round_finances` y
  `round_payments` no tienen `tournament_id`.
- ~~Funciones viejas de puntos~~: **borradas el 07/12** (`cd7aacf`, SQL en
  `docs/sql/2026-12-07_puntos_verificacion_y_carrera.sql`).
- **Reducir `docs/supabase-schema.md`** a lo que el generador no cubre. RLS y triggers ya
  están volcados (14/12); lo que sobra son las tablas, que repite `types/database.ts`.
- ~~Índices en `matches` y `round_scores` por torneo y fecha~~: **ya existen**
  (`idx_matches_tournament_round`, `idx_round_scores_tournament_round`).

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
- **"Mis pronósticos" no muestra el error si falla la consulta de pronósticos.** El
  formulario se dibuja igual, sin lo guardado: goles vacíos y el local como clasificado por
  penales. Desde el 04/12 el formulario espera a los pronósticos antes de dibujar las tarjetas,
  pero si la consulta falla, `loading` queda en `false` y se dibuja igual. El usuario lo nota
  porque los goles aparecen vacíos. Pero si vuelve a cargar todo y guarda, pisa lo que tenía.
  Lo que correspondería es un `Common/ErrorMessage` con reintentar, como en el resto de la app.

## 5. Deuda de TypeScript y tests

No cambia comportamiento ni aspecto. Se hace cuando haya ganas.

**`strict`, medido el 14/12** con `tsc --noEmit --<flag>`:

| Flag | Errores |
| --- | --- |
| `strictPropertyInitialization` | 0 propios (exige `strictNullChecks`: se prende junto con ella) |
| `useUnknownInCatchVariables` | 11 |
| `noImplicitAny` | 82 (eran 100) |
| `strictNullChecks` | 127 |

Ir flag por flag, de menor a mayor: `useUnknownInCatchVariables` es una tarde. `noImplicitAny` y
`strictNullChecks` bajan solas al tocar archivos por otra razón. Una parte de los de
`strictNullChecks` son los argumentos de las RPC del bonus del Mundial declarados no nullables:
se arreglan en la base, no peleándolos desde TypeScript.

**Tests:** los 74 archivos siguen en `.js`. Migrarlos es trabajo de fixtures (un fixture parcial
falla por propiedades faltantes), así que va junto con `strictNullChecks`, con factories que
armen objetos completos.

**`useAllPredictions` no devuelve `error`**: "Ver pronósticos" falla en silencio. Es el único
hook de datos así y le falta test propio. Arreglo chico de cliente; el más útil de esta sección.

**Renombres de convención** (los cinco siguen al 14/12). Van en un commit propio:

- `LeaderBoard/LeadboardHeader/`: le falta la "er".
- `LeaderBoard` vs `LeaderboardRow` vs `useLeaderboard`: tres capitalizaciones del mismo nombre.
- `Navigation/Sidebar/Views/`: carpeta plural con un solo hijo.
- `TournamentSelector/TournamentCard.tsx`: archivo plano donde el resto usa `Componente/index.tsx`.
- `.gitignore` mantiene `!src/config/*.config.js`, que quedó vestigial (el archivo es `.ts`).

En Windows un cambio de capitalización a secas no lo ve git: `git mv` en dos pasos o
`git mv --force`.

También: `src/hooks/useWorldCupBonus.ts` cita `docs/pruebas-fase-3b.md`, que ya no existe.

## 6. Datos de prueba sueltos

- Dos pronósticos de `test-colo` que RLS no le deja borrar al dueño: un `2-1` en `test-sandbox`
  (fecha 6, partido 4, `id 10db5a14-…`) y un `7-7` en `mundial-2026`. Inocuos.
- **`clausura-2026` sigue en `active`** aunque la final se jugó el 12/12. Pasarlo a `finished`
  lo deja en modo consulta (sin escrituras, entra por la tabla de posiciones).
- `test-vacio` sigue en `finished` (quedó así para probar A2). Se puede devolver a `active`.
- `test-sandbox`, fecha 7: 4 partidos a futuro (ya pasados) y 4 pronósticos del admin, de la
  fase 8. El rollback está al final de `docs/sandbox-partidos-futuros.sql`.
- `test-sandbox`, fechas 18 a 20, de la prueba del importador (28 y 30/11):
  - la 18 son los octavos del Clausura copiados;
  - la 19 son los cuartos, importados de ESPN, con resultados cargados a mano;
  - la 20 son las semis, importadas.

  La final ya se importó en producción, así que no hacen falta. Se borran con un `delete` de `matches` y de `rounds` de esas tres
  fechas. El alias de Gimnasia que se guardó en la prueba (`team_external_ids`, ESPN `9`) **no es
  dato de prueba**: vale para todos los torneos.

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
