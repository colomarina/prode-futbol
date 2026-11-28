import type { TeamExternalId, TeamSummary, Uuid } from '../../types/domain'
import type { EspnTeam } from './parse'

export type TeamAlias = Pick<TeamExternalId, 'external_id' | 'team_id'>

const normalize = (name: string, keepParens: boolean) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(([^)]*)\)/g, keepParens ? ' $1 ' : ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

export function normalizeTeamName(name: string): string {
  return normalize(name, false)
}

export function resolveTeam(
  espn: EspnTeam,
  aliases: TeamAlias[],
  teams: Pick<TeamSummary, 'id' | 'name'>[]
): Uuid | null {
  const alias = aliases.find(a => a.external_id === espn.id)
  if (alias) return alias.team_id
  const names = teams.map(t => ({ id: t.id, name: normalizeTeamName(t.name) }))
  const full = normalize(espn.name, true)
  const exact = names.filter(t => t.name === full)
  if (exact.length === 1) return exact[0].id
  if (exact.length > 1) return null

  const stripped = normalizeTeamName(espn.name)
  if (stripped !== full && names.some(t => t.name.startsWith(`${stripped} `))) return null
  const matches = names.filter(t => t.name === stripped)
  return matches.length === 1 ? matches[0].id : null
}
