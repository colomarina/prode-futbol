# Detalles de la prueba en el sandbox: plan

> **Para quien lo ejecute:** usar superpowers:executing-plans (modo nativo). Los pasos van con casillas (`- [ ]`).

**Objetivo:** corregir los tres detalles que aparecieron al probar el botón en test-sandbox el 28/11:

- el selector de equipo lista selecciones del Mundial;
- el cartel sigue diciendo "Elegí el equipo" después de elegirlo;
- "Confirmar carga (0)" aparece cuando no hay nada para hacer.

**Arquitectura:** el primero se resuelve en el hook `useEspnImport`, que ya trae los partidos del torneo. Los otros dos se resuelven en `EspnImport` y su fila. No se toca la base.

**Stack:** React 19 + TS, TanStack Query, Vitest + Testing Library.

**Spec:** `docs/diseno-importar-fecha-espn.md` ("Equipos que no matchean" y "Vista previa").

## Restricciones globales

- Comandos con `npx -y pnpm@10 ...`. Tests de a carpeta con `--maxWorkers=2`; **la suite completa y el build, solo con OK del usuario**.
- Sin comentarios en el código. Archivos en LF.
- No se commitea ni se pushea sin pedirlo.

## Foco de revisión

- **Torneo nuevo:** con un torneo sin partidos cargados (la fecha 1 de un torneo nuevo), el selector no puede quedar vacío.
- **Equipo que se acaba de elegir:** tiene que seguir apareciendo en el selector aunque no esté en ningún partido del torneo.
- **Fila sin resolver:** si una fila tiene un equipo sin resolver, el botón tiene que seguir a la vista, deshabilitado. Si desaparece, el admin no entiende qué falta.

---

### Task 1: el selector ofrece solo los equipos del torneo

**Archivos:** `src/hooks/useEspnImport.ts`, `src/hooks/useEspnImport.test.jsx`, `EspnImport/index.tsx`, `EspnImport/EspnImport.test.jsx`.

**Produce:** el hook devuelve `teamOptions: TeamSummary[]`. Son los equipos que aparecen como local o visitante en algún partido del torneo, ordenados por nombre. Si el torneo no tiene partidos, son todos los equipos.

- [ ] Test del hook `'ofrece para elegir solo los equipos del torneo'`: hay dos partidos del torneo con `boc`, `gim`, `riv` e `ind`, y la tabla `teams` trae además `ale` ("Alemania"). Después de `search()`, `teamOptions` tiene los 4 del torneo y no a `ale`.
- [ ] Test del hook `'en un torneo sin partidos ofrece todos los equipos'`: sin partidos, `teamOptions` tiene todos los equipos de `teams`.
- [ ] Verlos fallar.
- [ ] En el queryFn, calcular `teamOptions` con los ids de `matches`. Va dentro de `Preview`, con `[]` en `EMPTY_PREVIEW`, y se devuelve en el `useMemo`.
- [ ] Test del componente `'el selector de equipo usa los equipos del torneo'`: el hook devuelve `teamOptions` con Boca y Gimnasia, `useTeams` devuelve además Alemania, y al abrir el selector no aparece la opción "Alemania".
- [ ] Verlo fallar. En `PreviewRow`, pasar `teamOptions` como `items` del selector. `useTeams` queda solo para dibujar los equipos ya resueltos.
- [ ] Verlos pasar con `src/hooks/useEspnImport.test.jsx` y la carpeta `src/components/RoundManager`.

### Task 2: el cartel cambia a "Nuevo" cuando se eligen los equipos

**Archivos:** `EspnImport/PreviewRow/index.tsx`, `EspnImport/EspnImport.test.jsx`.

- [ ] Test `'al elegir el equipo que faltaba el cartel pasa a Nuevo'`: una fila `unresolved` dice "Elegí el equipo". Después de elegir el equipo en el selector dice "Nuevo", y "Elegí el equipo" ya no está como cartel. El placeholder del selector no cuenta, porque ya tiene un valor elegido.
- [ ] Verlo fallar.
- [ ] En `PreviewRow`, una fila `unresolved` que tiene elegidos todos los lados que le faltan usa el cartel de `new`.
- [ ] Verlo pasar con la carpeta.

### Task 3: el botón de confirmar se muestra solo si hay algo que hacer

**Archivos:** `EspnImport/index.tsx`, `EspnImport/EspnImport.test.jsx`.

- [ ] Test `'si no hay nada para cargar no muestra el botón de confirmar'`: con dos filas `same` (`matchedBy: 'external_id'`), no hay ningún botón "Confirmar carga" y se ve "2 sin cambios".
- [ ] Test `'con un equipo sin elegir el botón sigue a la vista deshabilitado'`: con una fila `unresolved` sin elegir, "Confirmar carga (0)" está deshabilitado.
- [ ] Ver fallar el primero. El segundo es una guarda y puede pasar desde el arranque: anotarlo en el registro.
- [ ] La barra de guardado se muestra si `ready > 0 || rows.some(row => row.kind === 'unresolved')`.
- [ ] Verlos pasar con la carpeta.

### Cierre

- [ ] Tests de `src/utils/espnImport`, `src/lib`, `src/hooks` y `src/components/RoundManager` con `--maxWorkers=2`, más `typecheck` y `lint` → limpios.
- [ ] Pedir OK para la suite completa y el build.
