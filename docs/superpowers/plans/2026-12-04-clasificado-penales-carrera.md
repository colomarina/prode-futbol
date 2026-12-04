# Clasificado por penales pisado por el local — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que "Mis pronósticos" muestre siempre el clasificado por penales que está guardado, y nunca el local por defecto cuando el usuario ya eligió otro.

**Architecture:** El formulario espera también a los pronósticos (no solo a los partidos) antes de dibujar las tarjetas. Así `MatchPrediction` se monta siempre sabiendo si hay pronóstico guardado, y el efecto que propone el local por defecto no se adelanta al que siembra lo guardado.

**Tech Stack:** React 19, TanStack Query, Vitest.

**Spec:** este documento (sección "Diagnóstico"). Evidencia: video de WhatsApp del 2026-12-04 09:31: Semifinal del Clausura 2026, Rosario Central 1-1 Boca. El clasificado alterna entre Boca y Rosario de una recarga a otra.

## Diagnóstico (verificado)

1. `PredictionForm/index.tsx` arma el placeholder con `matchesLoading` y **no** con el `loading` de `usePredictions`. Si los partidos llegan antes que los pronósticos, las tarjetas se montan con `existingPrediction = undefined`.
2. En ese render, `getQualifierToSync` (`MatchPrediction/qualifier.ts`) ve `predictionValue?.qualifier` vacío y devuelve `existingPrediction?.qualifier_prediction_id || match.home_team_id`, o sea **el local**. El efecto lo escribe en `predictionValues`. Está fijado por el test *"con el marcador vacío propone un clasificado igual"*, que es correcto **cuando se sabe que no hay pronóstico guardado**.
3. Cuando llega el pronóstico, el efecto que siembra lo guardado solo completa campos `undefined`. Los goles los completa, pero el `qualifier` ya tiene el local y **no se pisa**. Por eso los goles salen bien y el clasificado no.
4. Si el usuario aprieta "Guardar Todos" en ese estado (por ejemplo, para cambiar otro partido), el upsert manda el local y **pisa lo que tenía guardado sin avisar**.
5. Base (2026-12-04): el único empate pronosticado en Rosario-Boca tiene `qualifier_prediction_id` = Boca. Lo guardado está bien. En el histórico no se puede distinguir un local elegido a propósito de uno colado por el bug: los dos quedan iguales en la fila. No se corrige nada en la base.

## Global Constraints

- Sin punto y coma, comillas simples, `printWidth: 100`, `arrowParens: avoid` (Prettier corre como regla de ESLint).
- `pnpm build` no chequea tipos: el chequeo es `pnpm typecheck`.
- Los tests van al lado del archivo y siguen en `.js`.
- Comentarios, UI y commits en español.
- No tocar `getQualifierToSync`: su default al local sigue siendo necesario para un playoff sin pronóstico guardado (si no, se guarda `null`).

## Review Focus

1. **Cambio de fecha con el selector:** `handleRoundSelect` limpia `predictionValues` y la query de la fecha nueva arranca en `isPending`. Tiene que verse el esqueleto y no las tarjetas con el local. Lo cubre el mismo cambio del placeholder (Task 1).
2. **Refetch después de guardar:** `invalidateQueries` deja los datos viejos mientras refresca (`isPending` sigue en `false`), así que no tiene que aparecer el esqueleto después de cada guardado. Se verifica a mano en el paso 6.
3. **Usuario sin pronósticos en la fecha:** la query resuelve `[]`. El formulario se dibuja y el local por defecto sigue apareciendo. El test existente de `qualifier.test.js` lo cubre.
4. **Query de pronósticos con error:** `loading` queda en `false` y el formulario se dibuja sin lo guardado (goles vacíos, local por defecto). Es preexistente y **queda fuera de alcance**: el usuario lo ve, porque los goles aparecen vacíos. Se anota en `docs/pendientes.md`.
5. **Fecha sin elegir (`selectedRound` null):** `usePredictions` está deshabilitado y su `loading` da `false`, así que el placeholder sigue cayendo en "Preparando información...". Lo cubre un test de Task 1.

---

### Task 1: El formulario espera a los pronósticos

**Files:**
- Modify: `src/components/PredictionForm/formPlaceholder.ts`: nuevo parámetro `predictionsLoading?: boolean`.
- Modify: `src/components/PredictionForm/index.tsx`: tomar `loading` de `usePredictions` y pasarlo.
- Modify: `src/components/PredictionForm/MatchPrediction/qualifier.ts`: comentario en la rama "Empate sin nada elegido" con la precondición.
- Modify: `docs/pendientes.md`: anotar el caso de error de la query de pronósticos (Review Focus 4).
- Test: `src/components/PredictionForm/formPlaceholder.test.js`

**Interfaces:**
- Produces: `getFormPlaceholder({ roundsLoading, rounds, matchesLoading, predictionsLoading, selectedRound }): FormPlaceholder | null`.

- [ ] **Step 1: Crear la rama**

```bash
git checkout -b fix/clasificado-penales-carrera
```

- [ ] **Step 2: Escribir los tests que fallan** en `formPlaceholder.test.js`. Sumar `predictionsLoading: false` al objeto `listo`.

```js
it('mientras cargan los pronósticos también pide el esqueleto', () => {
  // Si las tarjetas se dibujan antes de saber qué hay guardado, el clasificado
  // por penales se siembra con el local y lo guardado ya no lo pisa.
  expect(getFormPlaceholder({ ...listo, predictionsLoading: true })).toEqual({ type: 'skeleton' })
})

it('sin fecha elegida, pronósticos deshabilitados no cuentan como cargando', () => {
  expect(
    getFormPlaceholder({ ...listo, selectedRound: null, predictionsLoading: false })
  ).toEqual({ type: 'loading', message: 'Preparando información...' })
})
```

- [ ] **Step 3: Correrlos y ver que el primero falla**

Run: `pnpm test src/components/PredictionForm/formPlaceholder.test.js`
Expected: FAIL en "mientras cargan los pronósticos también pide el esqueleto" (devuelve `null`).

- [ ] **Step 4: Implementar.** En `getFormPlaceholder`, la condición del esqueleto pasa a `matchesLoading || predictionsLoading`. Actualizar el comentario de esa rama y el del tipo `skeleton` con el porqué. En `index.tsx`, desestructurar `loading: predictionsLoading` de `usePredictions` y pasarlo a `getFormPlaceholder`. En `qualifier.ts`, sobre `if (!predictionValue?.qualifier)`, explicar que el local por defecto supone que `existingPrediction` ya se conoce. Si se proponía antes, el efecto que siembra lo guardado no lo pisaba (el bug del 2026-12-04), y por eso `PredictionForm` no dibuja tarjetas hasta tener los pronósticos.

- [ ] **Step 5: Correr toda la verificación**

Run: `pnpm test && pnpm lint && pnpm typecheck && pnpm format:check`
Expected: todo verde, incluidos los tests existentes de `qualifier.test.js`.

- [ ] **Step 6: Probar a mano** con `pnpm dev`, en un torneo `test-` con un playoff abierto:
  1. Pronosticar un empate con el **visitante** como clasificado y guardar.
  2. Con DevTools en "Slow 4G", recargar 5 veces: siempre tiene que aparecer el visitante.
  3. Cambiar de fecha y volver: se ve el esqueleto y después el visitante.
  4. Guardar otra vez: no aparece el esqueleto en el refetch.

- [ ] **Step 7: Commit**

```bash
git add src/components/PredictionForm docs/pendientes.md
git commit -m "fix: el clasificado por penales ya no se pisa con el local al recargar"
```
