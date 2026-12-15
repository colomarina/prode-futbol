import { describe, expect, it } from 'vitest'
import quarterfinalsJson from './fixtures/scoreboard-20261129.json'
import regularJson from './fixtures/scoreboard-20261017.json'
import { parseScoreboard } from './parse'
import { chooseTarget } from './target'
import { definido } from '../../test/assert'

const quarterfinals = parseScoreboard(quarterfinalsJson).events
const regular = parseScoreboard(regularJson).events.map(event => ({
  ...event,
  status: 'scheduled' as const,
  seasonSlug: 'torneo-clausura',
}))

const meta = (
  round: number,
  count: number,
  { finished = true, playoff = false, ids = [] as string[] } = {}
) =>
  Array.from({ length: count }, (_, i) => ({
    id: `m-${round}-${i}`,
    round_number: round,
    match_date: '2026-11-22T20:00:00Z',
    is_finished: finished,
    is_playoff: playoff,
    external_id: ids[i] ?? null,
  }))

describe('chooseTarget', () => {
  it('con octavos terminados va a la fecha siguiente con los cuartos', () => {
    const target = definido(
      chooseTarget({
        events: quarterfinals,
        season: 'clausura',
        matchesMeta: meta(17, 8, { playoff: true }),
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.roundNumber).toBe(18)
    expect(target.roundName).toBe('Cuartos de Final')
    expect(target.phase).toEqual({ kind: 'playoff', stage: 'cuartos' })
    expect(target.events.map(e => e.id).sort()).toEqual(quarterfinals.map(e => e.id).sort())
    expect(target.warnings).toEqual([])
  })

  it('si la última fecha no terminó, la completa', () => {
    const target = definido(
      chooseTarget({
        events: quarterfinals,
        season: 'clausura',
        matchesMeta: [
          ...meta(17, 8, { playoff: true }),
          ...meta(18, 4, { finished: false, playoff: true }),
        ],
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.roundNumber).toBe(18)
    expect(target.events).toHaveLength(2)
  })

  it('en la fase regular arma la fecha siguiente sin equipos repetidos', () => {
    const target = definido(
      chooseTarget({
        events: regular,
        season: 'clausura',
        matchesMeta: meta(12, 15),
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.roundNumber).toBe(13)
    expect(target.roundName).toBe('Fecha 13')
    expect(target.events).toHaveLength(regular.length)
    const teams = target.events.flatMap(e => [e.home.id, e.away.id])
    expect(new Set(teams).size).toBe(teams.length)
  })

  it('un equipo repetido queda como posible partido reprogramado', () => {
    const [first] = regular
    const repeated = {
      ...first,
      id: 'repetido',
      date: '2026-10-30T20:00Z',
      away: { id: 'otro', name: 'Otro' },
    }
    const target = definido(
      chooseTarget({
        events: [...regular, repeated],
        season: 'clausura',
        matchesMeta: meta(12, 15),
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.events.map(e => e.id)).not.toContain('repetido')
    expect(target.warnings).toEqual([`Posible partido reprogramado: ${first.home.name} vs Otro`])
  })

  it('no supera la mitad de los equipos', () => {
    const target = definido(
      chooseTarget({
        events: regular,
        season: 'clausura',
        matchesMeta: meta(12, 2),
        teamCount: 4,
      }),
      'la fecha a importar'
    )
    expect(target.events).toHaveLength(2)
  })

  it('descarta los terminados y los que ya están en otra fecha', () => {
    const [loaded, ...rest] = regular
    const target = definido(
      chooseTarget({
        events: [...rest, loaded, { ...rest[0], id: 'jugado', status: 'finished' }],
        season: 'clausura',
        matchesMeta: meta(12, 1, { ids: [loaded.id] }),
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.events.map(e => e.id)).toEqual(expect.not.arrayContaining([loaded.id, 'jugado']))
    expect(target.events).toHaveLength(rest.length)
  })

  it('una etapa desconocida va como aviso y no entra', () => {
    const [event] = quarterfinals
    const odd = { ...event, id: 'tercer', seasonSlug: 'clausura---third-place' }
    const target = definido(
      chooseTarget({
        events: [...quarterfinals, odd],
        season: 'clausura',
        matchesMeta: meta(17, 8, { playoff: true }),
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.events.map(e => e.id)).not.toContain('tercer')
    expect(target.warnings).toEqual([
      `Etapa desconocida en ESPN (clausura---third-place): ${event.home.name} vs ${event.away.name}`,
    ])
  })

  it('si todo es de una etapa desconocida, avisa sin partidos', () => {
    const odd = quarterfinals.map(e => ({ ...e, seasonSlug: 'clausura---semis' }))
    const target = definido(
      chooseTarget({
        events: odd,
        season: 'clausura',
        matchesMeta: meta(18, 4, { playoff: true }),
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.events).toEqual([])
    expect(target.phase).toEqual({ kind: 'unknown', slug: 'clausura---semis' })
    expect(target.warnings).toHaveLength(2)
  })

  it('sin partidos devuelve null', () => {
    expect(
      chooseTarget({ events: [], season: 'clausura', matchesMeta: meta(12, 15), teamCount: 30 })
    ).toBeNull()
  })

  it('al completar una fecha no vuelve a usar equipos que ya juegan en ella', () => {
    const [played, ...rest] = regular
    const nextRound = {
      ...played,
      id: 'siguiente',
      date: '2026-10-31T20:00Z',
      away: { id: 'nuevo', name: 'Nuevo' },
    }
    const target = definido(
      chooseTarget({
        events: [{ ...played, status: 'finished' }, ...rest, nextRound],
        season: 'clausura',
        matchesMeta: [
          ...meta(12, 15),
          ...meta(13, 1, { ids: [played.id] }),
          ...meta(13, 1, { finished: false }),
        ],
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.roundNumber).toBe(13)
    expect(target.events.map(e => e.id)).not.toContain('siguiente')
    expect(target.events).toHaveLength(rest.length)
  })

  it('el tope descuenta los partidos que la fecha ya tiene', () => {
    const target = definido(
      chooseTarget({
        events: regular,
        season: 'clausura',
        matchesMeta: [...meta(12, 2), ...meta(13, 1, { finished: false })],
        teamCount: 6,
      }),
      'la fecha a importar'
    )
    expect(target.events).toHaveLength(2)
  })

  it('al completar una fecha avisa que se queda en ella', () => {
    const target = definido(
      chooseTarget({
        events: quarterfinals,
        season: 'clausura',
        matchesMeta: [
          ...meta(17, 8, { playoff: true }),
          ...meta(18, 4, { finished: false, playoff: true }),
        ],
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.warnings).toEqual([
      'La fecha 18 tiene partidos sin resultado: se busca lo que le falta a esa fecha',
    ])
  })

  it('con un postergado ya cargado y nada nuevo en ESPN, pasa a la fecha siguiente', () => {
    // La fecha 13 está completa en la base, con un partido postergado sin
    // resultado: ESPN ya no trae nada que le falte. Antes la búsqueda se quedaba
    // ahí hasta que se jugara (el Apertura 2026 habría quedado 7 fechas trabado).
    const target = definido(
      chooseTarget({
        events: regular,
        season: 'clausura',
        matchesMeta: [...meta(12, 15), ...meta(13, 14), ...meta(13, 1, { finished: false })],
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.roundNumber).toBe(14)
    expect(target.events).toHaveLength(regular.length)
    expect(target.warnings[0]).toBe(
      'La fecha 13 tiene 1 partido sin resultado y ESPN no trae nada que le falte: se busca la fecha 14'
    )
  })

  it('si para la fecha siguiente tampoco hay nada, se queda en la pendiente', () => {
    const [played] = regular
    const target = definido(
      chooseTarget({
        events: [played],
        season: 'clausura',
        matchesMeta: [...meta(12, 15), ...meta(13, 1, { finished: false, ids: [played.id] })],
        teamCount: 30,
      }),
      'la fecha a importar'
    )
    expect(target.roundNumber).toBe(13)
    expect(target.events.map(e => e.id)).toEqual([played.id])
  })

  it('con la fecha elegida a mano arma esa, aunque la deducida sea otra', () => {
    const target = definido(
      chooseTarget({
        events: regular,
        season: 'clausura',
        matchesMeta: [...meta(12, 15), ...meta(14, 15)],
        teamCount: 30,
        roundNumber: 13,
      }),
      'la fecha a importar'
    )
    expect(target.roundNumber).toBe(13)
    expect(target.roundName).toBe('Fecha 13')
    expect(target.events).toHaveLength(regular.length)
  })
})
