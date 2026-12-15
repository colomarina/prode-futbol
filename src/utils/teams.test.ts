import { describe, it, expect } from 'vitest'
import { resolveTeamById, resolveTeamName, resolvePredictedQualifierTeam } from './teams'
import { makeMatchWithTeams, makePrediction, makeTeam } from '../test/factories'

const LOCAL = makeTeam({ id: 'a', name: 'Racing' })
const VISITA = makeTeam({ id: 'b', name: 'Banfield' })

const PARTIDO = makeMatchWithTeams({
  home_team_id: 'a',
  away_team_id: 'b',
  home_team: LOCAL,
  away_team: VISITA,
  is_playoff: true,
})

const pronostico = (home: number, away: number, qualifier: string | null = null) =>
  makePrediction({
    home_prediction: home,
    away_prediction: away,
    qualifier_prediction_id: qualifier,
  })

describe('resolveTeamById', () => {
  it('encuentra local y visitante', () => {
    expect(resolveTeamById('a', PARTIDO)).toBe(LOCAL)
    expect(resolveTeamById('b', PARTIDO)).toBe(VISITA)
  })

  it('un id que no juega este partido es null', () => {
    expect(resolveTeamById('z', PARTIDO)).toBeNull()
  })

  it('tolera que falte el id o el partido', () => {
    expect(resolveTeamById(null, PARTIDO)).toBeNull()
    expect(resolveTeamById('a', null)).toBeNull()
  })
})

describe('resolveTeamName', () => {
  it('devuelve el nombre', () => {
    expect(resolveTeamName('a', PARTIDO)).toBe('Racing')
  })

  it('sin equipo definido avisa', () => {
    expect(resolveTeamName(null, PARTIDO)).toBe('Sin definir')
    expect(resolveTeamName('z', PARTIDO)).toBe('Sin definir')
  })

  it('si el id coincide pero el equipo no vino, dice el lado', () => {
    // Pasa cuando la consulta no embebió los equipos: el id está, el nombre no.
    const sinNombres = {
      ...PARTIDO,
      home_team: makeTeam({ id: 'a', name: '' }),
      away_team: makeTeam({ id: 'b', name: '' }),
    }
    expect(resolveTeamName('a', sinNombres)).toBe('Local')
    expect(resolveTeamName('b', sinNombres)).toBe('Visitante')
  })
})

describe('resolvePredictedQualifierTeam', () => {
  it('con marcador definido gana el del marcador', () => {
    expect(resolvePredictedQualifierTeam(pronostico(2, 1), PARTIDO)).toBe(LOCAL)
    expect(resolvePredictedQualifierTeam(pronostico(0, 3), PARTIDO)).toBe(VISITA)
  })

  it('en empate manda el equipo elegido a dedo', () => {
    expect(resolvePredictedQualifierTeam(pronostico(1, 1, 'b'), PARTIDO)).toBe(VISITA)
  })

  it('en empate sin elegido es null', () => {
    expect(resolvePredictedQualifierTeam(pronostico(1, 1), PARTIDO)).toBeNull()
  })

  it('no aplica si el partido no es de playoff', () => {
    const liga = { ...PARTIDO, is_playoff: false }
    expect(resolvePredictedQualifierTeam(pronostico(2, 1), liga)).toBeNull()
  })
})
