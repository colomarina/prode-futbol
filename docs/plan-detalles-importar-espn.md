# Detalles menores del importador de ESPN: plan

> **Para quien lo ejecute:** usar superpowers:executing-plans (modo nativo). Los pasos van con casillas (`- [ ]`).

**Objetivo:** cerrar los siete detalles menores (M1, M3, M4, M6, M7, M8, M9) que dejó la revisión final del importador, antes de la prueba en vivo con las semis.

**Arquitectura:** casi todo es del componente `RoundManager/EspnImport` y su fila. Un detalle es del hook. Hay dos más, M6 y M9, que tocan la RPC `admin_sync_round`, y van juntos en una sola sentencia SQL con su rollback.

**Stack:** React 19 + TS, Vitest + Testing Library, Supabase (RPC plpgsql).

**Spec:** `docs/diseno-importar-fecha-espn.md` (en especial "Vista previa: cuatro grupos" y "Playoffs: el cuadro").

## Restricciones globales

- Comandos con `npx -y pnpm@10 ...`. Tests de a archivo o carpeta con `--maxWorkers=2`; **la suite completa y el build, solo con OK del usuario**.
- Sin comentarios en el código.
- Archivos en LF: con Python, `newline=''`.
- **La Task 5 escribe en la base** (reemplaza la función): se muestra el SQL y se pide OK antes de aplicarlo. No toca datos de ningún torneo.
- No se commitea ni se pushea sin pedirlo.

## Foco de revisión

- Una fila "Sin cambios" plegada no puede esconder una fila que pide acción: solo se pliegan las `same` sin avisos.
- El "antes" con día tiene que usar el día argentino, no el UTC: un partido de las 23:30 hora argentina ya es otro día en UTC.
- El contador del botón y el aviso tienen que coincidir: si el botón dice 4, el aviso suma 4 entre cargados, actualizados, vinculados y salteados.

---

### Task 1: M1, sacar la key `teamAliases` que no usa nadie

**Archivos:** `src/lib/queryKeys.ts:118`, `src/hooks/useEspnImport.ts:162`.

Los alias se leen frescos adentro del queryFn de la vista previa, y después de confirmar la vista previa se vuelve a pedir. Por eso la key no protege nada.

- [ ] Borrar `teamAliases` de `queryKeys` y su `invalidateQueries` del hook.
- [ ] `npx -y pnpm@10 vitest run src/hooks/useEspnImport.test.jsx src/lib --maxWorkers=2` → todo verde. `npx -y pnpm@10 typecheck` → limpio.

### Task 2: M3 y M4, título y "antes" con el día

**Archivos:** `EspnImport/index.tsx`, `EspnImport/PreviewRow/index.tsx`, tests de los dos.

- [ ] Test `'si la etapa no se reconoce, el título no repite la fecha'`: con un target `phase.kind === 'unknown'`, `roundName: 'Fecha 19'` y `roundNumber: 19`, el heading es `Fecha 19`.
- [ ] Test `'un horario que cambió de día muestra el día anterior'`: una fila `reschedule` con `previousDate` `2026-11-28T01:00:00Z` (27/11 22:00 en Argentina) y `matchDate` del 28/11 lleva el cartel `Cambia (antes vie, 27 nov 22:00)`. Otro caso, del mismo día, sigue en `Cambia (antes 22:00)`.
- [ ] Verlos fallar.
- [ ] Título: `(fecha N)` se agrega solo si `roundName !== \`Fecha ${roundNumber}\``. "Antes": si `toArgentinaDay(new Date(previousDate)) !== toArgentinaDay(new Date(matchDate))`, se antepone `formatMatchDateShort(previousDate)`.
- [ ] Verlos pasar con la carpeta `src/components/RoundManager/EspnImport`.

### Task 3: M8, "Sin cambios" plegados y aviso del cuadro en rojo

**Archivos:** `EspnImport/index.tsx` y su `.module.css`, `PreviewRow/index.tsx` y su `.module.css`, tests.

- [ ] Test `'los partidos sin cambios van plegados'`: dos filas `new` y dos `same` sin avisos. La lista visible tiene 2 filas. Aparece un `<details>` con el `<summary>` "2 sin cambios" y, al abrirlo, las otras 2.
- [ ] Test `'una fila sin cambios con aviso no se pliega'`: una `same` con un aviso queda en la lista visible.
- [ ] Test `'el aviso de que no cierra con el cuadro va como error'`: una fila con `NOT_IN_BRACKET` en `warnings` lo muestra en un elemento con `data-tone="error"`. `CHECK_BRACKET` va en otro con `data-tone="warning"`.
- [ ] Verlos fallar.
- [ ] Partir `rows` en visibles y plegadas (`kind === 'same' && warnings.length === 0`). Las plegadas van en `<details className={styles.unchanged}>`, con su propio `<ul aria-label="Partidos sin cambios">`. En la fila, un `<p>` por aviso con `data-tone`: `error` si es `NOT_IN_BRACKET` y `warning` si no. El CSS usa `--color-error-text` y `--color-warning-text`.
- [ ] Verlos pasar, y que los tests de la carpeta sigan verdes.

### Task 4: M7, nombres accesibles y anuncios

**Archivos:** `PreviewRow/index.tsx`, `EspnImport/index.tsx`, tests.

- [ ] Test `'cada selector de número nombra su partido'`: dos filas `numberEditable`. Los dos disparadores tienen nombres distintos, que arrancan con `Número de partido para Rosario Central vs Barracas Central` y con el del otro cruce. Se usa el nombre de ESPN, que es el que la fila siempre tiene.
- [ ] Test `'la búsqueda en curso y la búsqueda vacía se anuncian'`: hay un `role="status"` siempre presente. Con `loading` dice "Buscando en ESPN...". Después de una búsqueda sin target dice "ESPN no tiene partidos para cargar".
- [ ] Verlos fallar. El test existente `'después de buscar sin resultados lo dice'` sigue valiendo.
- [ ] El label del número pasa a ser `Número de partido para ${row.event.home.name} vs ${row.event.away.name}`. En `index.tsx`, un `<div role="status">` fijo contiene el mensaje de vacío o de búsqueda en curso.
- [ ] Verlos pasar con la carpeta.

### Task 5: M6 y M9, la RPC cuenta los vinculados y compara al minuto

**Archivos:** el SQL va en este plan (abajo). `src/types/database.ts` no cambia, porque la firma es la misma. Además `EspnImport/index.tsx` y su test.

Cambios en `admin_sync_round`:

- `v_linked int := 0`. En la rama `elsif v_existing.external_id is null`, sumar `v_linked := v_linked + 1`.
- La comparación pasa a ser `date_trunc('minute', v_existing.match_date) is distinct from date_trunc('minute', v_new_date)`. Así, un partido cargado a mano con segundos no se toma como reprogramado. Hoy, si ya cerró, la RPC lo saltea como "cerrado" y el aviso dice "1 salteado" cuando la vista previa decía "Sin cambios".
- El retorno suma `'linked', v_linked`.

Pasos:

- [ ] Escribir en este plan el `create or replace function` completo. Es el de `docs/plan-importar-fecha-espn.md` con los tres cambios. El rollback es la versión anterior, tal cual.
- [ ] **Mostrarle el SQL al usuario y pedir OK.** Con el OK, aplicarlo con `apply_migration`.
- [ ] Probar con `execute_sql`, en una transacción con `rollback` y sobre test-sandbox, que un partido sin `external_id` devuelve `linked: 1`. Esto corre como el rol del MCP, que no pasa `is_admin()`. Si es así, se prueba recién en la Task 10 del plan original, y queda anotado.
- [ ] Test `'al confirmar cuenta los vinculados a ESPN'`: el mock de `confirm` devuelve `{inserted:0, updated:0, linked:4, skipped:[]}`, y el aviso dice `0 cargados, 0 actualizados, 4 vinculados a ESPN`. Sin `linked` (o en 0), el texto queda igual que hoy.
- [ ] Verlo fallar, agregar `linked` al tipo del resultado y al aviso, verlo pasar.
- [ ] Carpeta del componente y hook verdes. `typecheck` y `lint` limpios.

### Cierre

- [ ] Tests de `src/utils/espnImport`, `src/lib`, `src/hooks` y `src/components/RoundManager` con `--maxWorkers=2` → verde.
- [ ] Pedir OK para la suite completa y el build.
- [ ] Sacar de las notas de la revisión los minors cerrados. Si algo quedó para la Task 10, anotarlo ahí.

## SQL de la Task 5

### Aplicar

```sql
create or replace function public.admin_sync_round(p_tournament_id uuid, p_round_number integer, p_round_name text, p_matches jsonb, p_aliases jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  m jsonb;
  v_existing public.matches%rowtype;
  v_new_date timestamptz;
  v_inserted int := 0;
  v_updated int := 0;
  v_linked int := 0;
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
      if date_trunc('minute', v_existing.match_date) is distinct from date_trunc('minute', v_new_date) then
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
        v_linked := v_linked + 1;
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

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'linked', v_linked, 'skipped', v_skipped);
end;
$function$;
```

### Rollback

Es la versión aplicada en la Task 1 de `docs/plan-importar-fecha-espn.md`. Se vuelve a ella con el mismo `create or replace`, cambiando tres cosas:

- se saca `v_linked` (la declaración y el `v_linked := v_linked + 1`);
- la comparación vuelve a ser `v_existing.match_date is distinct from v_new_date`;
- el retorno vuelve a ser `jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'skipped', v_skipped)`.
