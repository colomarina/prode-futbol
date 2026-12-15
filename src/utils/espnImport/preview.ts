import type { Match, TeamSummary, Uuid } from '../../types/domain'
import { getPlayoffWinnerId } from '../bracket'
import { PREDICTION_CUTOFF_MINUTES } from '../matchTiming'
import type { EspnEvent, EspnTeam } from './parse'
import type { EspnPhase } from './stage'
import type { ImportTarget } from './target'
import { resolveTeam, type TeamAlias } from './teams'

export type PreviewKind = 'new' | 'reschedule' | 'locked' | 'no-time' | 'same' | 'unresolved'

export interface PreviewRow {
  kind: PreviewKind
  event: EspnEvent
  homeTeamId: Uuid | null
  awayTeamId: Uuid | null
  matchDate: string
  matchNumber: number | null
  numberEditable: boolean
  existingId: Uuid | null
  matchedBy: 'external_id' | 'teams' | null
  previousDate: string | null
  inferredAliases: SyncAlias[]
  warnings: string[]
}

export type ExistingMatch = Pick<
  Match,
  'id' | 'external_id' | 'home_team_id' | 'away_team_id' | 'match_date' | 'match_number'
>

export type PreviousRoundMatch = Pick<
  Match,
  | 'match_number'
  | 'is_finished'
  | 'home_score'
  | 'away_score'
  | 'home_team_id'
  | 'away_team_id'
  | 'qualifier_team_id'
>

export interface SyncMatch {
  existing_id?: Uuid
  external_id: string
  match_date: string
  home_team_id?: Uuid
  away_team_id?: Uuid
  match_number?: number
  is_playoff?: boolean
  playoff_stage?: string | null
}

export interface SyncAlias {
  external_id: string
  team_id: Uuid
  external_name: string
}

export const NOT_IN_BRACKET = 'No cierra con el cuadro'
export const CHECK_BRACKET = 'Revisá el número contra el cuadro oficial'

const CUTOFF_MS = PREDICTION_CUTOFF_MINUTES * 60 * 1000

const isOpen = (date: string, now: Date) => now.getTime() < new Date(date).getTime() - CUTOFF_MS

const sameMinute = (a: string, b: string) =>
  Math.floor(new Date(a).getTime() / 60000) === Math.floor(new Date(b).getTime() / 60000)

const samePair = (a: [Uuid, Uuid], b: [Uuid | null, Uuid | null]) =>
  (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0])

function findExisting(
  event: EspnEvent,
  home: Uuid | null,
  away: Uuid | null,
  existing: ExistingMatch[]
): { match: ExistingMatch; matchedBy: 'external_id' | 'teams' } | null {
  const byId = existing.find(m => m.external_id === event.id)
  if (byId) return { match: byId, matchedBy: 'external_id' }
  const manual = existing.filter(m => !m.external_id)
  const known = home ?? away
  const byTeams =
    home && away
      ? manual.filter(m => samePair([m.home_team_id, m.away_team_id], [home, away]))
      : known
        ? manual.filter(m => m.home_team_id === known || m.away_team_id === known)
        : []
  return byTeams.length === 1 ? { match: byTeams[0], matchedBy: 'teams' } : null
}

function inferAliases(
  event: EspnEvent,
  home: Uuid | null,
  away: Uuid | null,
  match: ExistingMatch
): SyncAlias[] {
  const known = home ?? away
  if ((home && away) || !known) return []
  const espn = home ? event.away : event.home
  const teamId = match.home_team_id === known ? match.away_team_id : match.home_team_id
  return [{ external_id: espn.id, team_id: teamId, external_name: espn.name }]
}

function getBracketNumber(
  home: Uuid | null,
  away: Uuid | null,
  previousRound: PreviousRoundMatch[]
): number | null {
  const winnerOf = (n: number) => {
    const match = previousRound.find(m => m.match_number === n)
    return match ? getPlayoffWinnerId(match) : null
  }
  for (let i = 1; i <= Math.floor(previousRound.length / 2); i++) {
    const pair: [Uuid | null, Uuid | null] = [winnerOf(2 * i - 1), winnerOf(2 * i)]
    if (home && away) {
      if (samePair([home, away], pair)) return i
    } else if ((home ?? away) && pair.includes(home ?? away)) {
      return i
    }
  }
  return null
}

function classify(event: EspnEvent, found: ExistingMatch | null, resolved: boolean, now: Date) {
  if (event.status === 'postponed' || event.status === 'other') return 'no-time'
  if (found) {
    const date = new Date(event.date).toISOString()
    if (sameMinute(found.match_date, date)) return 'same'
    return isOpen(found.match_date, now) && isOpen(date, now) ? 'reschedule' : 'locked'
  }
  return resolved ? 'new' : 'unresolved'
}

export function buildPreview({
  target,
  existing,
  previousRound,
  aliases,
  teams,
  now = new Date(),
}: {
  target: ImportTarget
  existing: ExistingMatch[]
  previousRound: PreviousRoundMatch[]
  aliases: TeamAlias[]
  teams: Pick<TeamSummary, 'id' | 'name'>[]
  now?: Date
}): PreviewRow[] {
  const events = [...target.events].sort((a, b) => a.date.localeCompare(b.date))
  const isPlayoff = target.phase.kind === 'playoff'
  const firstPlayoffRound = isPlayoff && previousRound.length === 0
  let nextNumber = existing.reduce((max, m) => Math.max(max, m.match_number), 0) + 1

  return events.map(event => {
    const resolvedHome = resolveTeam(event.home, aliases, teams)
    const resolvedAway = resolveTeam(event.away, aliases, teams)
    const found = findExisting(event, resolvedHome, resolvedAway, existing)
    const homeTeamId = found ? found.match.home_team_id : resolvedHome
    const awayTeamId = found ? found.match.away_team_id : resolvedAway
    const kind = classify(event, found?.match ?? null, Boolean(homeTeamId && awayTeamId), now)
    const warnings: string[] = []

    let matchNumber: number | null = null
    if (found) {
      matchNumber = found.match.match_number
    } else if (kind !== 'no-time') {
      if (isPlayoff && !firstPlayoffRound) {
        matchNumber = getBracketNumber(homeTeamId, awayTeamId, previousRound)
        if ((homeTeamId || awayTeamId) && matchNumber === null) warnings.push(NOT_IN_BRACKET)
      } else {
        matchNumber = nextNumber++
        if (firstPlayoffRound) warnings.push(CHECK_BRACKET)
      }
    }

    return {
      kind,
      event,
      homeTeamId,
      awayTeamId,
      matchDate: new Date(event.date).toISOString(),
      matchNumber,
      numberEditable: !found && firstPlayoffRound,
      existingId: found?.match.id ?? null,
      matchedBy: found?.matchedBy ?? null,
      // `reschedule` y `locked` solo salen de un partido encontrado: el `found &&` es
      // lo que ya garantiza `classify`, escrito para el compilador.
      previousDate:
        found && (kind === 'reschedule' || kind === 'locked') ? found.match.match_date : null,
      inferredAliases: found ? inferAliases(event, resolvedHome, resolvedAway, found.match) : [],
      warnings,
    }
  })
}

const pickTeam = (
  row: PreviewRow,
  side: 'home' | 'away',
  chosen: Record<string, Uuid>
): { teamId: Uuid | null; alias: SyncAlias | null } => {
  const current = side === 'home' ? row.homeTeamId : row.awayTeamId
  if (current) return { teamId: current, alias: null }
  const teamId = chosen[`${row.event.id}:${side}`] ?? null
  const espn: EspnTeam = row.event[side]
  return {
    teamId,
    alias: teamId ? { external_id: espn.id, team_id: teamId, external_name: espn.name } : null,
  }
}

export function toSyncPayload(
  rows: PreviewRow[],
  chosen: Record<string, Uuid>,
  numbers: Record<string, number>,
  phase: EspnPhase
): { matches: SyncMatch[]; aliases: SyncAlias[] } {
  const matches: SyncMatch[] = []
  const aliases: SyncAlias[] = []

  rows.forEach(row => {
    const base = { external_id: row.event.id, match_date: row.matchDate }
    if (row.kind === 'reschedule' || (row.kind === 'same' && row.matchedBy === 'teams')) {
      matches.push({ existing_id: row.existingId as Uuid, ...base })
      aliases.push(...row.inferredAliases)
      return
    }
    if (row.kind !== 'new' && row.kind !== 'unresolved') return

    const home = pickTeam(row, 'home', chosen)
    const away = pickTeam(row, 'away', chosen)
    const matchNumber = numbers[row.event.id] ?? row.matchNumber
    if (!home.teamId || !away.teamId || matchNumber == null) return

    matches.push({
      ...base,
      home_team_id: home.teamId,
      away_team_id: away.teamId,
      match_number: matchNumber,
      is_playoff: phase.kind === 'playoff',
      playoff_stage: phase.kind === 'playoff' ? phase.stage : null,
    })
    ;[home.alias, away.alias].forEach(alias => alias && aliases.push(alias))
  })

  return { matches, aliases }
}
