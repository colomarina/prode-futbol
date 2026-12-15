import { describe, expect, it } from 'vitest'
import { buildPreview, toSyncPayload, type ExistingMatch, type PreviousRoundMatch } from './preview'
import type { EspnEvent, EspnStatus } from './parse'
import type { EspnPhase } from './stage'
import type { TeamAlias } from './teams'
import { makeTeam } from '../../test/factories'

const NOW = new Date('2026-11-28T12:00:00Z')
const CUARTOS: EspnPhase = { kind: 'playoff', stage: 'cuartos' }
const REGULAR: EspnPhase = { kind: 'regular' }

const team = (id: string) => makeTeam({ id, name: id.toUpperCase(), slug: id })
const TEAMS = ['ins', 'riv', 'vel', 'ind', 'ros', 'bar', 'boc', 'gim', 'a', 'b', 'c', 'd'].map(team)

const event = (
  id: string,
  home: string,
  away: string,
  date: string,
  status: EspnStatus = 'scheduled'
): EspnEvent => ({
  id,
  date,
  status,
  seasonSlug: 'clausura---quarterfinals',
  home: { id: `e-${home}`, name: home.toUpperCase() },
  away: { id: `e-${away}`, name: away.toUpperCase() },
})

const ALIASES = TEAMS.map(t => ({ external_id: `e-${t.id}`, team_id: t.id }))

const finished = (
  n: number,
  home: string,
  away: string,
  homeScore: number,
  awayScore: number,
  qualifier: string | null = null
): PreviousRoundMatch => ({
  match_number: n,
  is_finished: true,
  home_team_id: home,
  away_team_id: away,
  home_score: homeScore,
  away_score: awayScore,
  qualifier_team_id: qualifier,
})

const OCTAVOS = [
  finished(1, 'ins', 'a', 2, 0),
  finished(2, 'b', 'riv', 0, 1),
  finished(3, 'vel', 'c', 1, 1, 'vel'),
  finished(4, 'd', 'ind', 0, 3),
  finished(5, 'ros', 'x1', 1, 0),
  finished(6, 'bar', 'x2', 2, 1),
  finished(7, 'boc', 'x3', 3, 0),
  finished(8, 'x4', 'gim', 0, 2),
]

const CUARTOS_EVENTS = [
  event('q4', 'boc', 'gim', '2026-11-29T23:30Z'),
  event('q2', 'vel', 'ind', '2026-11-28T23:00Z'),
  event('q1', 'ins', 'riv', '2026-11-29T01:00Z'),
  event('q3', 'ros', 'bar', '2026-11-29T20:00Z'),
]

const target = (events: EspnEvent[], phase: EspnPhase = CUARTOS, roundNumber = 18) => ({
  roundNumber,
  roundName: 'Cuartos de Final',
  phase,
  events,
  warnings: [],
})

const existing = (
  id: string,
  home: string,
  away: string,
  date: string,
  extra: Partial<ExistingMatch> = {}
): ExistingMatch => ({
  id,
  external_id: null,
  home_team_id: home,
  away_team_id: away,
  match_date: date,
  match_number: 1,
  ...extra,
})

const preview = (
  events: EspnEvent[],
  overrides: {
    phase?: EspnPhase
    existing?: ExistingMatch[]
    previousRound?: PreviousRoundMatch[]
    aliases?: TeamAlias[]
  } = {}
) =>
  buildPreview({
    target: target(events, overrides.phase),
    existing: overrides.existing ?? [],
    previousRound: overrides.previousRound ?? OCTAVOS,
    aliases: overrides.aliases ?? ALIASES,
    teams: TEAMS,
    now: NOW,
  })

describe('buildPreview', () => {
  it('numera los cuartos por el cuadro de octavos, no por horario', () => {
    const rows = preview(CUARTOS_EVENTS)
    expect(rows.map(r => [r.event.id, r.kind, r.matchNumber])).toEqual([
      ['q2', 'new', 2],
      ['q1', 'new', 1],
      ['q3', 'new', 3],
      ['q4', 'new', 4],
    ])
    expect(rows.every(r => r.warnings.length === 0)).toBe(true)
    expect(rows[0].matchDate).toBe('2026-11-28T23:00:00.000Z')
  })

  it('reconoce un partido cargado a mano por el par de equipos, en cualquier orden', () => {
    const rows = preview([CUARTOS_EVENTS[1]], {
      existing: [existing('m2', 'ind', 'vel', '2026-11-28T23:00:00+00:00', { match_number: 2 })],
    })
    expect(rows[0]).toMatchObject({ kind: 'same', existingId: 'm2', matchNumber: 2 })
    const { matches } = toSyncPayload(rows, {}, {}, CUARTOS)
    expect(matches).toEqual([
      { existing_id: 'm2', external_id: 'q2', match_date: '2026-11-28T23:00:00.000Z' },
    ])
  })

  it('un partido con external_id igual y sin cambios no va al payload', () => {
    const rows = preview([CUARTOS_EVENTS[1]], {
      existing: [
        existing('m2', 'vel', 'ind', '2026-11-28T23:00:00Z', {
          external_id: 'q2',
          match_number: 2,
        }),
      ],
    })
    expect(rows[0].kind).toBe('same')
    expect(toSyncPayload(rows, {}, {}, CUARTOS).matches).toEqual([])
  })

  it('un horario cambiado con margen se reprograma', () => {
    const rows = preview([CUARTOS_EVENTS[1]], {
      existing: [existing('m2', 'vel', 'ind', '2026-11-29T00:00:00Z', { external_id: 'q2' })],
    })
    expect(rows[0]).toMatchObject({ kind: 'reschedule', previousDate: '2026-11-29T00:00:00Z' })
    expect(toSyncPayload(rows, {}, {}, CUARTOS).matches).toEqual([
      { existing_id: 'm2', external_id: 'q2', match_date: '2026-11-28T23:00:00.000Z' },
    ])
  })

  it('si el pronóstico ya cerró con la hora vieja, queda cerrado y fuera del payload', () => {
    const rows = preview([CUARTOS_EVENTS[1]], {
      existing: [existing('m2', 'vel', 'ind', '2026-11-28T12:05:00Z', { external_id: 'q2' })],
    })
    expect(rows[0]).toMatchObject({ kind: 'locked', previousDate: '2026-11-28T12:05:00Z' })
    expect(toSyncPayload(rows, {}, {}, CUARTOS).matches).toEqual([])
  })

  it('si la hora nueva ya cerró, también queda cerrado', () => {
    const moved = { ...CUARTOS_EVENTS[1], date: '2026-11-28T12:05Z' }
    const rows = preview([moved], {
      existing: [existing('m2', 'vel', 'ind', '2026-11-29T00:00:00Z', { external_id: 'q2' })],
    })
    expect(rows[0].kind).toBe('locked')
  })

  it('un partido postergado no tiene horario y no se carga', () => {
    const rows = preview([{ ...CUARTOS_EVENTS[1], status: 'postponed' }])
    expect(rows[0].kind).toBe('no-time')
    expect(toSyncPayload(rows, {}, {}, CUARTOS).matches).toEqual([])
  })

  it('un equipo sin resolver se elige y genera el alias', () => {
    const aliases = ALIASES.filter(a => a.external_id !== 'e-gim')
    const rows = preview(
      [{ ...CUARTOS_EVENTS[0], away: { id: 'e-gim', name: 'Gimnasia La Plata' } }],
      {
        aliases,
      }
    )
    expect(rows[0]).toMatchObject({ kind: 'unresolved', homeTeamId: 'boc', awayTeamId: null })
    expect(toSyncPayload(rows, {}, {}, CUARTOS).matches).toEqual([])

    const { matches, aliases: newAliases } = toSyncPayload(rows, { 'q4:away': 'gim' }, {}, CUARTOS)
    expect(matches).toEqual([
      {
        external_id: 'q4',
        home_team_id: 'boc',
        away_team_id: 'gim',
        match_date: '2026-11-29T23:30:00.000Z',
        match_number: 4,
        is_playoff: true,
        playoff_stage: 'cuartos',
      },
    ])
    expect(newAliases).toEqual([
      { external_id: 'e-gim', team_id: 'gim', external_name: 'Gimnasia La Plata' },
    ])
  })

  it('un cruce que no sale del cuadro queda sin número y con aviso', () => {
    const rows = preview([event('qx', 'ins', 'vel', '2026-11-29T01:00Z')])
    expect(rows[0].matchNumber).toBeNull()
    expect(rows[0].warnings).toEqual(['No cierra con el cuadro'])
    expect(toSyncPayload(rows, {}, {}, CUARTOS).matches).toEqual([])
    expect(toSyncPayload(rows, {}, { qx: 2 }, CUARTOS).matches[0].match_number).toBe(2)
  })

  it('la primera ronda de playoff numera por horario, avisa y deja editar', () => {
    const rows = preview(CUARTOS_EVENTS, { previousRound: [] })
    expect(rows.map(r => r.matchNumber)).toEqual([1, 2, 3, 4])
    expect(rows.every(r => r.numberEditable)).toBe(true)
    expect(rows[0].warnings).toEqual(['Revisá el número contra el cuadro oficial'])
  })

  it('en la fase regular numera por horario a continuación de los existentes', () => {
    const rows = preview(
      [event('r2', 'c', 'd', '2026-11-30T20:00Z'), event('r1', 'a', 'b', '2026-11-30T18:00Z')],
      {
        phase: REGULAR,
        previousRound: [],
        existing: [existing('m1', 'ins', 'riv', '2026-11-29T20:00:00Z', { match_number: 3 })],
      }
    )
    expect(rows.map(r => [r.event.id, r.matchNumber])).toEqual([
      ['r1', 4],
      ['r2', 5],
    ])
    expect(rows[0].numberEditable).toBe(false)
    const { matches } = toSyncPayload(rows, {}, {}, REGULAR)
    expect(matches[0]).toMatchObject({ is_playoff: false, playoff_stage: null, match_number: 4 })
  })

  it('un partido empezado o cancelado no se carga', () => {
    const rows = preview([{ ...CUARTOS_EVENTS[1], status: 'other' }])
    expect(rows[0].kind).toBe('no-time')
    expect(toSyncPayload(rows, {}, {}, CUARTOS).matches).toEqual([])
  })

  it('un partido cargado a mano con un equipo sin alias no se duplica', () => {
    const aliases = ALIASES.filter(a => a.external_id !== 'e-gim')
    const rows = preview(
      [{ ...CUARTOS_EVENTS[0], away: { id: 'e-gim', name: 'Gimnasia La Plata' } }],
      {
        aliases,
        existing: [
          existing('m4', 'boc', 'gim', '2026-11-29T23:30:00Z', { match_number: 4 }),
          existing('m3', 'ros', 'bar', '2026-11-29T20:00:00Z', { match_number: 3 }),
        ],
      }
    )
    expect(rows[0]).toMatchObject({
      kind: 'same',
      existingId: 'm4',
      homeTeamId: 'boc',
      awayTeamId: 'gim',
    })
    const payload = toSyncPayload(rows, {}, {}, CUARTOS)
    expect(payload.matches).toEqual([
      { existing_id: 'm4', external_id: 'q4', match_date: '2026-11-29T23:30:00.000Z' },
    ])
    expect(payload.aliases).toEqual([
      { external_id: 'e-gim', team_id: 'gim', external_name: 'Gimnasia La Plata' },
    ])
  })

  it('con un solo equipo resuelto y dos partidos manuales posibles, no elige', () => {
    const aliases = ALIASES.filter(a => a.external_id !== 'e-gim')
    const rows = preview(
      [{ ...CUARTOS_EVENTS[0], away: { id: 'e-gim', name: 'Gimnasia La Plata' } }],
      {
        aliases,
        existing: [
          existing('m4', 'boc', 'gim', '2026-11-29T23:30:00Z'),
          existing('m5', 'boc', 'riv', '2026-11-30T23:30:00Z'),
        ],
      }
    )
    expect(rows[0].kind).toBe('unresolved')
  })
})
