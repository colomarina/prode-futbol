import { describe, expect, it } from 'vitest'
import { normalizeTeamName, resolveTeam } from './teams'
import { makeTeam } from '../../test/factories'

const team = (id: string, name: string) => makeTeam({ id, name, slug: id })

const TEAMS = [
  team('instituto', 'Instituto'),
  team('velez', 'Vélez Sarsfield'),
  team('gelp', 'Gimnasia y Esgrima La Plata'),
  team('gmza', 'Gimnasia de Mendoza'),
  team('river', 'River Plate'),
]

describe('resolveTeam', () => {
  it('el alias por id de ESPN gana aunque el nombre no coincida', () => {
    const aliases = [{ external_id: '9', team_id: 'gelp' }]
    expect(resolveTeam({ id: '9', name: 'Gimnasia La Plata' }, aliases, TEAMS)).toBe('gelp')
  })

  it('ignora lo que va entre paréntesis', () => {
    expect(resolveTeam({ id: '1', name: 'Instituto (Córdoba)' }, [], TEAMS)).toBe('instituto')
  })

  it('compara sin tildes ni mayúsculas', () => {
    expect(resolveTeam({ id: '2', name: 'Velez  SARSFIELD' }, [], TEAMS)).toBe('velez')
  })

  it('no resuelve por parecido', () => {
    expect(resolveTeam({ id: '3', name: 'Gimnasia La Plata' }, [], TEAMS)).toBeNull()
    expect(resolveTeam({ id: '4', name: 'River' }, [], TEAMS)).toBeNull()
  })

  it('no resuelve sacando el paréntesis si hay otros equipos con ese nombre de base', () => {
    const teams = [...TEAMS, team('gim', 'Gimnasia')]
    expect(resolveTeam({ id: '5', name: 'Gimnasia (Mendoza)' }, [], teams)).toBeNull()
  })

  it('usa lo que va entre paréntesis si así coincide exacto', () => {
    const teams = [...TEAMS, team('gim', 'Gimnasia')]
    expect(resolveTeam({ id: '5', name: 'Gimnasia (de Mendoza)' }, [], teams)).toBe('gmza')
  })

  it('si dos equipos normalizan igual, no elige', () => {
    const teams = [...TEAMS, team('velez2', 'Velez Sarsfield')]
    expect(resolveTeam({ id: '2', name: 'Vélez Sarsfield' }, [], teams)).toBeNull()
  })
})

describe('normalizeTeamName', () => {
  it('saca tildes, paréntesis y espacios de más', () => {
    expect(normalizeTeamName('  Instituto  (Córdoba) ')).toBe('instituto')
    expect(normalizeTeamName('Unión de Santa Fe')).toBe('union de santa fe')
  })
})
