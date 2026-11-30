# Importar fechas desde ESPN: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que el admin apriete "Buscar próxima fecha" en `/admin/fechas`, vea cómo quedaría la
fecha que trae ESPN y la guarde al confirmar, todo junto o nada.

**Architecture:** la consulta a ESPN y todo el armado de la vista previa son funciones puras en
`src/utils/espnImport/`, probadas con fixtures recortados de respuestas reales. Un hook con
TanStack Query las orquesta y una RPC `security definer` guarda en una transacción. La UI vive
en `RoundManager/EspnImport` y reusa `MatchupLogos`.

**Tech Stack:** React 19 + TypeScript, TanStack Query, Vitest + Testing Library, Supabase (SQL
por el MCP, tipos con `generate_typescript_types`).

**Spec:** `docs/diseno-importar-fecha-espn.md`

## Global Constraints

- **Sin comentarios nuevos en el código.** Tests en `.js`/`.jsx` al lado del archivo.
- `npx -y pnpm@10 ...`; tests puntuales con `--maxWorkers=2`; **suite completa solo con OK**.
- **Escribir en la base (Task 1 y la prueba en vivo) requiere confirmación explícita del usuario**,
  mostrando el SQL o lo que se va a cargar. En el Clausura real, además, después de probar en
  `test-sandbox`.
- Commitear y pushear solo cuando el usuario lo pida; para gh, `gh auth switch -u colomarina` y
  devolverlo a la cuenta que estaba activa al terminar.
- Escribir archivos que Vite esté sirviendo con archivo temporal + reemplazo (si se escribe en el
  lugar, Vite puede leerlo vacío).
- Hora argentina para todo lo que se muestra (`utils/matchDate`); los cortes de tiempo con
  `utils/matchTiming` (`PREDICTION_CUTOFF_MINUTES = 10`).
- **El botón nunca borra nada** y nunca toca `home_score`, `away_score`, `is_finished` ni
  `qualifier_team_id`.
- Nombres de fecha: regular `Fecha N`; playoff `Octavos de Final`, `Cuartos de Final`,
  `Semifinal`, `Final` (convención de la base).

## Review Focus

- **Un equipo de ESPN con nombre parecido a dos de la base** ("Gimnasia" de La Plata y de
  Mendoza): no se resuelve solo; queda para que el admin lo elija. → test en Task 4.
- **Un partido existente cuyo horario cambió y ya cerró** (con la hora vieja o con la nueva): la
  vista previa lo muestra como bloqueado y la RPC lo saltea aunque la UI lo mande. → tests en
  Task 6 y verificación SQL en Task 1.
- **Los cuartos cargados a mano el 27/11 (sin `external_id`)**: la primera sincronización los
  reconoce por par de equipos, no los duplica, y les completa el id. → test en Task 6 y prueba en
  vivo.
- **ESPN responde con error o sin partidos**: la vista previa dice qué pasó y no habilita
  confirmar. → test en Task 8.
- **Un sufijo de etapa que no conocemos** (si semis no se llama `semifinals`): aviso y no se
  carga como fase regular. → test en Task 3.

---

### Task 1: base de datos (con OK del usuario)

**Files:** SQL por el MCP. Después: `src/types/database.ts` regenerado.

- [ ] **Step 1: Mostrarle al usuario este SQL y su rollback, y esperar el OK.**

```sql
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
grant execute on function public.admin_sync_round(uuid, integer, text, jsonb, jsonb) to authenticated;
```

  **Rollback:** `drop function public.admin_sync_round(uuid, integer, text, jsonb, jsonb);`
  `drop table public.team_external_ids;` `drop index public.matches_tournament_external_id_key;`
  `alter table public.matches drop column external_id;`

- [ ] **Step 2:** aplicar con `apply_migration` (nombre `importar_fecha_espn`).
- [ ] **Step 3: Verificar** (solo lecturas y una llamada sin sesión):
  - `select column_name from information_schema.columns where table_name='matches' and column_name='external_id'` → 1 fila.
  - `select public.admin_sync_round('1e7140a6-7b29-4cc8-81fd-dcf9c166192e', 99, 'x', '[]', '[]')`
    desde `execute_sql` (sin `auth.uid()`) → error `Solo admin`. **No** se llama con datos reales.
- [ ] **Step 4:** `generate_typescript_types` del MCP → reemplazar `src/types/database.ts` entero;
  `npx -y pnpm@10 typecheck` en verde. Agregar a `src/types/domain.ts`:
  `export type TeamExternalId = Tables<'team_external_ids'>`.

### Task 2: leer el scoreboard de ESPN

**Files:**
- Create: `src/utils/espnImport/parse.ts`, `src/utils/espnImport/fixtures/` (tres `.json`)
- Test: `src/utils/espnImport/parse.test.js`

**Interfaces:**
- Produces:
  ```ts
  export interface EspnTeam { id: string; name: string }
  export type EspnStatus = 'scheduled' | 'postponed' | 'finished' | 'other'
  export interface EspnEvent { id: string; date: string; status: EspnStatus; seasonSlug: string; home: EspnTeam; away: EspnTeam }
  export function parseScoreboard(json: unknown): { events: EspnEvent[]; calendar: string[] }
  ```
  `calendar` en `YYYYMMDD` (de `leagues[0].calendar`, la parte de fecha). `status` sale de
  `status.type.name` (`STATUS_SCHEDULED`, `STATUS_POSTPONED`, `STATUS_FULL_TIME`/`STATUS_FINAL`).
  Local y visitante por `competitors[].homeAway`. Un JSON sin `events` → `{ events: [], calendar: [] }`.

- [ ] **Step 1:** generar los fixtures con un script de node fuera del repo que conserve solo
  `leagues[0].calendar` y, de cada evento, `id`, `date`, `season.slug`, `status.type.name` y
  `competitions[0].competitors[].{homeAway, team.id, team.displayName}`:
  `scoreboard-20261017.json` (regular), `scoreboard-20261122.json` (octavos),
  `scoreboard-20261129.json` (cuartos). Bajarlos de ESPN con `curl --compressed` y un User-Agent genérico.
- [ ] **Step 2: Tests que fallan:** cuartos → 2 eventos, el `401936373` es Rosario Central (local,
  id `17`) vs Barracas Central (`10060`), `seasonSlug` `clausura---quarterfinals`, `status`
  `scheduled`; `calendar` contiene `20261129`; `parseScoreboard({})` → vacíos.
- [ ] **Step 3:** → FAIL. **Step 4:** implementar. **Step 5:** → PASS.

### Task 3: etapa, nombre de la fecha y días a consultar

**Files:**
- Create: `src/utils/espnImport/stage.ts`
- Test: `src/utils/espnImport/stage.test.js`

**Interfaces:**
- Consumes: `PlayoffStage` de `types/domain`.
- Produces:
  ```ts
  export type EspnPhase = { kind: 'regular' } | { kind: 'playoff'; stage: PlayoffStage } | { kind: 'unknown'; slug: string }
  export function getPhase(seasonSlug: string, season: string): EspnPhase
  export function getRoundName(phase: EspnPhase, roundNumber: number): string
  export function pickDays(calendar: string[], after: Date, max?: number): string[]
  ```
  `getPhase`: `torneo-${season}` → regular; `${season}---<sufijo>` → playoff con
  `round-of-64`→`32avos`, `round-of-32`→`16avos`, `round-of-16`→`octavos`,
  `quarterfinals`→`cuartos`, `semifinals`→`semifinal`, `final`→`final`; cualquier otra cosa →
  `unknown`. `pickDays`: los días del calendario **posteriores** a `after` (comparando la fecha en
  hora argentina), ordenados, hasta `max = 10`.

- [ ] **Step 1: Tests que fallan:** `getPhase('clausura---quarterfinals','clausura')` → cuartos;
  `getPhase('torneo-clausura','clausura')` → regular; `getPhase('clausura---third-place','clausura')`
  → unknown; `getPhase('torneo-apertura','clausura')` → unknown. `getRoundName` → `Cuartos de
  Final`, `Semifinal`, `Fecha 5`. `pickDays(['20261128','20261129','20261203'], new Date('2026-11-28T12:00:00Z'))`
  → `['20261129','20261203']`.
- [ ] **Step 2–4:** FAIL → implementar → PASS.

### Task 4: equipos de ESPN a equipos de la base

**Files:**
- Create: `src/utils/espnImport/teams.ts`
- Test: `src/utils/espnImport/teams.test.js`

**Interfaces:**
- Produces:
  ```ts
  export function resolveTeam(espn: EspnTeam, aliases: Pick<TeamExternalId,'external_id'|'team_id'>[], teams: TeamSummary[]): Uuid | null
  ```
  Primero el alias por `external_id`. Si no hay, nombre normalizado **igual** (minúsculas, sin
  tildes, sin lo que esté entre paréntesis, espacios colapsados) contra **un solo** equipo; si
  coinciden cero o más de uno → `null`. Nunca "contiene".

- [ ] **Step 1: Tests que fallan:** alias gana aunque el nombre no coincida; `Instituto (Córdoba)`
  → `Instituto`; `Vélez Sarsfield` → `Vélez Sarsfield`; `Gimnasia La Plata` → `null` (la base
  dice "Gimnasia y Esgrima La Plata"); con dos equipos que normalizan igual → `null`.
- [ ] **Step 2–4:** FAIL → implementar → PASS.

### Task 5: qué fecha buscar y con qué partidos

**Files:**
- Create: `src/utils/espnImport/target.ts`
- Test: `src/utils/espnImport/target.test.js`

**Interfaces:**
- Consumes: `getPhase`, `getRoundName` (Task 3); `MatchMeta`.
- Produces:
  ```ts
  export interface ImportTarget { roundNumber: number; roundName: string; phase: EspnPhase; events: EspnEvent[]; warnings: string[] }
  export function chooseTarget(args: { events: EspnEvent[]; season: string; matchesMeta: MatchMeta[]; teamCount: number }): ImportTarget | null
  ```
  `MatchMeta` suma `external_id` (ver Step 0): de ahí salen los ids ya cargados.
  Regla: `R` = la fecha más alta con partidos. Si `R` tiene algún partido sin terminar, se
  completa `R`; si no, `R + 1`. Se descartan los eventos `finished` y los cuyo id ya está en un
  partido de **otra** fecha (`matchesMeta[].external_id`).
  - **Playoff:** se queda con la etapa de los eventos que quedan (la primera en orden de fecha);
    eventos de otras etapas → `warnings`.
  - **Regular:** recorre en orden de fecha sumando eventos cuyos dos equipos todavía no están
    usados, hasta `teamCount / 2` partidos. Los salteados por equipo repetido → `warnings`
    ("posible partido reprogramado").
  - Eventos `unknown` → `warnings` y no entran.
  - Sin eventos → `null`.

- [ ] **Step 0:** agregar `external_id` al select de `useMatchesMeta` y al `Pick` de `MatchMeta`
  en `types/domain.ts` (regla de `CLAUDE.md`: columnas nuevas de esa lista van ahí, no en una
  query aparte). Correr los tests de `useMatchesMeta` y `useRounds`.
- [ ] **Step 1: Tests que fallan:**
  - fixture de cuartos con `matchesMeta` de octavos terminados (fecha 17) → `roundNumber 18`,
    `Cuartos de Final`, 2 eventos del 29/11 (el fixture tiene solo ese día).
  - mismo fixture con la 18 ya cargada sin terminar → `roundNumber 18` (completar).
  - fixture de octubre (regular) con `teamCount 30` y la fecha 12 terminada → `roundNumber 13`,
    `Fecha 13`, sin equipos repetidos.
  - un evento `clausura---third-place` → aparece en `warnings`.
- [ ] **Step 2–4:** FAIL → implementar → PASS.

### Task 6: la vista previa

**Files:**
- Create: `src/utils/espnImport/preview.ts`
- Test: `src/utils/espnImport/preview.test.js`

**Interfaces:**
- Consumes: `resolveTeam` (Task 4), `getPlayoffWinnerId` de `utils/bracket`, `canPredictMatch` /
  `PREDICTION_CUTOFF_MINUTES` de `utils/matchTiming`.
- Produces:
  ```ts
  export type PreviewKind = 'new' | 'reschedule' | 'locked' | 'no-time' | 'same' | 'unresolved'
  export interface PreviewRow {
    kind: PreviewKind; event: EspnEvent; homeTeamId: Uuid | null; awayTeamId: Uuid | null;
    matchDate: string; matchNumber: number | null; existingId: Uuid | null; previousDate: string | null; warnings: string[]
  }
  export function buildPreview(args: {
    target: ImportTarget; existing: Pick<Match,'id'|'external_id'|'home_team_id'|'away_team_id'|'match_date'|'match_number'>[];
    previousRound: Pick<Match,'match_number'|'is_finished'|'home_score'|'away_score'|'home_team_id'|'away_team_id'|'qualifier_team_id'>[];
    aliases: Pick<TeamExternalId,'external_id'|'team_id'>[]; teams: TeamSummary[]; now?: Date
  }): PreviewRow[]
  export function toSyncPayload(rows: PreviewRow[], chosen: Record<string, Uuid>, numbers: Record<string, number>): { matches: object[]; aliases: object[] }
  ```
  - Existente = mismo `external_id`, o si no hay, el mismo par de equipos (en cualquier orden).
  - `no-time` si `status === 'postponed'`. `unresolved` si falta algún equipo.
  - `same` si la fecha coincide al minuto; `reschedule` si cambió y faltan más de 10 minutos
    para la vieja y la nueva; si no, `locked`.
  - **Número de partido**: playoff con ronda anterior → `i` tal que los ganadores de `2i-1` y
    `2i` son los dos equipos; si no cierra, `null` + aviso "no cierra con el cuadro". Primera
    ronda de playoff (sin ronda anterior) → número por orden de horario + aviso "revisá el
    número contra el cuadro oficial". Regular → por horario, a continuación de los existentes.
  - `toSyncPayload` incluye solo `new` y `reschedule` (y `same` con `existingId` sin
    `external_id`, para completarlo); `chosen` resuelve equipos `unresolved` por `event.id` +
    lado y genera los alias.

- [ ] **Step 1: Tests que fallan** (con `now` fijo):
  - cuartos contra octavos terminados → números 1..4 por el cuadro (con los 4 eventos armados a
    mano en el test a partir del fixture).
  - un existente sin `external_id` con el mismo par de equipos → `same`, y el payload lo
    incluye con `existingId` y `external_id`.
  - horario cambiado con 3 h de margen → `reschedule` con `previousDate`; con 5 min → `locked` y
    fuera del payload.
  - evento `postponed` → `no-time`, fuera del payload.
  - un equipo sin resolver → `unresolved`; con `chosen` → entra al payload y genera el alias.
  - cruce que no corresponde a ningún par → `matchNumber null` y el aviso.
- [ ] **Step 2–4:** FAIL → implementar → PASS.

### Task 7: consulta a ESPN, configuración y CSP

**Files:**
- Create: `src/lib/espn.ts`, `src/config/espn.config.ts`
- Modify: `vercel.json` (`connect-src` suma `https://site.api.espn.com`), `src/lib/queryKeys.ts`
- Test: `src/lib/espn.test.js`

**Interfaces:**
- Produces:
  ```ts
  export const ESPN_SOURCES: Record<string, { league: string; season: string }>
  // 'clausura-2026' y 'test-sandbox' → { league: 'arg.1', season: 'clausura' }
  export async function fetchScoreboard(league: string, day?: string): Promise<unknown>
  ```
  `fetchScoreboard` hace `fetch` a
  `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard` (+ `?dates=${day}`),
  tira `Error('ESPN respondió <status>')` si `!ok`. `queryKeys.espnPreview(tournamentId)` y
  `queryKeys.teams()` (`[null, 'teams']`: los equipos no son de un torneo).

- [ ] **Step 1: Tests que fallan** con `vi.stubGlobal('fetch', ...)`: arma la URL con y sin día;
  un 400 → rechaza con `ESPN respondió 400`.
- [ ] **Step 2–4:** FAIL → implementar → PASS. Confirmar que `.gitignore` no ignora
  `src/config/espn.config.ts` (el patrón es `*.config.js` en la raíz).

### Task 8: el hook

**Files:**
- Create: `src/hooks/useEspnImport.ts`, `src/hooks/useTeams.ts`
- Test: `src/hooks/useEspnImport.test.jsx` (con `src/test/supabaseMock.js`, como `useRounds.test.jsx`)

**Interfaces:**
- Consumes: todo lo de las Tasks 2–7, `useMatchesMeta`, `useMatches`.
- Produces:
  ```ts
  export const useTeams = () => ({ teams: TeamSummary[], loading: boolean, error })
  export const useEspnImport = (tournament: Pick<Tournament,'id'|'slug'> | null) => ({
    available: boolean,              // hay ESPN_SOURCES para el slug
    search: () => void,              // dispara la vista previa
    target: ImportTarget | null, rows: PreviewRow[], loading: boolean, error: Error | null,
    confirm: (chosen, numbers) => Promise<{ data: SyncResult | null; error: Error | null }>,
    saving: boolean,
  })
  ```
  - La vista previa es una `useQuery` con `enabled: false` que `search` refresca: pide el
    scoreboard sin día (calendario), los días de `pickDays` (desde el último partido cargado o
    hoy, lo que sea mayor) **en serie**, los alias y los partidos de la fecha objetivo y de la
    anterior; arma `chooseTarget` + `buildPreview`.
  - `confirm` es una `useMutation` (`retry: 0`) que llama `admin_sync_round` y después invalida
    `matchesMeta`, `matchesByRound` (objetivo), `rounds`, `roundProgress` y `espnPreview`.
  - ESPN con error → `error` con el mensaje; sin eventos → `target null` y `rows []`.
- [ ] **Step 1: Tests que fallan:** `available` false para un slug sin fuente; con `fetch`
  stubeado devolviendo el fixture de cuartos y el mock de Supabase con octavos terminados →
  después de `search`, `rows` tiene 2 filas `new`; con `fetch` rechazando → `error.message`
  `ESPN respondió 500`; `confirm` llama a la RPC con `p_round_number 18`.
- [ ] **Step 2–4:** FAIL → implementar → PASS.

### Task 9: la UI en Fechas

**Files:**
- Create: `src/components/RoundManager/EspnImport/index.tsx` (+ `.module.css`),
  `src/components/RoundManager/EspnImport/PreviewRow/index.tsx` (+ `.module.css`)
- Modify: `src/components/RoundManager/index.tsx`
- Test: `src/components/RoundManager/EspnImport/EspnImport.test.jsx` (hook mockeado)

**Interfaces:**
- Consumes: `useEspnImport`, `useTeams`, `MatchupLogos`, `SelectDropdown`, `Button`, `Toast`.

- [ ] **Step 1: Tests que fallan:**
  - sin `available` no se renderiza nada; con `isReadOnly` tampoco.
  - botón "Buscar próxima fecha" → llama `search`.
  - con filas: título "Cuartos de Final (fecha 18)", una fila por partido con su cartel
    (`Nuevo`, `Cambia (antes 22:00)`, `Sin horario`, `Sin cambios`, `Cerrado`, `Elegí el equipo`).
  - fila `unresolved`: muestra el nombre de ESPN y un `SelectDropdown` de equipos; "Confirmar
    carga" cuenta solo las filas listas.
  - primera ronda de playoff: cada fila tiene un selector de número (1..N).
  - "Confirmar carga (2)" → `confirm` con lo elegido; con `data` → toast "2 cargados, 0
    actualizados"; con `error` → toast de error y la vista previa sigue.
- [ ] **Step 2–4:** FAIL → implementar → PASS. `PreviewRow` es la misma grilla que la fila de
  Horarios (`MatchupLogos` + control al final + línea de avisos abajo, centrada). En
  `RoundManager`: arriba de la tarjeta, o en lugar del `EmptyState` cuando no hay fecha en juego.
- [ ] **Step 5:** `typecheck`, `lint`, tests de `src/utils/espnImport`, `src/lib`, `src/hooks`
  y `src/components/RoundManager`.

### Task 10: prueba en vivo con las semis (después del 29/11, con OK en cada escritura)

- [ ] **Step 1:** cuando ESPN publique las semis (ver con `curl` los días siguientes al 29/11),
  anotar el `season.slug` real. Si no es `clausura---semifinals`, corregir el mapa de la Task 3
  con su test.
- [ ] **Step 2:** preparar `test-sandbox`: copiar la fecha 18 del Clausura (cuartos, con
  resultados y `qualifier_team_id`) a la fecha 18 del sandbox. Mostrar el SQL y esperar OK.
  Rollback al lado.
- [ ] **Step 3:** levantar la app, con el usuario logueado como admin, en `test-sandbox` →
  `/admin/fechas` → "Buscar próxima fecha": tiene que proponer la fecha 19 "Semifinal" con 2
  partidos numerados por el cuadro. Confirmar. Verificar en la base y en la llave que los
  conectores cierran.
- [ ] **Step 4:** volver a apretar: todo `Sin cambios`.
  Los cuartos del sandbox, si se copian sin `external_id`, tienen que quedar vinculados: el aviso
  dice `N vinculados a ESPN`. Es la única prueba de `linked` y de la comparación al minuto de la
  RPC, porque el acceso a la base desde la terminal no pasa `is_admin()`.
- [ ] **Step 5:** con el OK del usuario, lo mismo en el Clausura real. Después, apretar de nuevo
  en la fecha 18 del Clausura no aplica (ya terminó); verificar que los cuartos del 27/11 no se
  duplicaron y tienen `external_id` si se sincronizaron.
- [ ] **Step 6:** actualizar `CLAUDE.md` (importador, `external_id`, `team_external_ids`,
  `admin_sync_round`, `ESPN_SOURCES`, CSP) y `docs/pendientes.md` (sacar el punto 2).
- [ ] **Step 7:** suite completa y build con OK del usuario.
