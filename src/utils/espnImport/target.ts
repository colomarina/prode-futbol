import type { MatchMeta } from '../../types/domain'
import type { EspnEvent } from './parse'
import { getPhase, getRoundName, type EspnPhase } from './stage'

export interface ImportTarget {
  roundNumber: number
  roundName: string
  phase: EspnPhase
  events: EspnEvent[]
  warnings: string[]
}

const label = (event: EspnEvent) => `${event.home.name} vs ${event.away.name}`

function getTargetRound(matchesMeta: MatchMeta[]): number {
  if (matchesMeta.length === 0) return 1
  const last = Math.max(...matchesMeta.map(m => m.round_number))
  const pending = matchesMeta.some(m => m.round_number === last && !m.is_finished)
  return pending ? last : last + 1
}

function pickRegular(
  events: EspnEvent[],
  maxMatches: number,
  used: Set<string>,
  warnings: string[]
): EspnEvent[] {
  const picked: EspnEvent[] = []
  for (const event of events) {
    if (picked.length >= maxMatches) break
    if (used.has(event.home.id) || used.has(event.away.id)) {
      warnings.push(`Posible partido reprogramado: ${label(event)}`)
      continue
    }
    used.add(event.home.id)
    used.add(event.away.id)
    picked.push(event)
  }
  return picked
}

export function chooseTarget({
  events,
  season,
  matchesMeta,
  teamCount,
}: {
  events: EspnEvent[]
  season: string
  matchesMeta: MatchMeta[]
  teamCount: number
}): ImportTarget | null {
  const roundNumber = getTargetRound(matchesMeta)
  const inTarget = matchesMeta.filter(m => m.round_number === roundNumber)
  const inTargetIds = new Set(inTarget.map(m => m.external_id).filter(Boolean))
  const usedTeams = new Set(
    events.filter(e => inTargetIds.has(e.id)).flatMap(e => [e.home.id, e.away.id])
  )
  const inOtherRounds = new Set(
    matchesMeta
      .filter(m => m.round_number !== roundNumber && m.external_id)
      .map(m => m.external_id as string)
  )
  const candidates = events
    .filter(e => e.status !== 'finished' && !inOtherRounds.has(e.id))
    .sort((a, b) => a.date.localeCompare(b.date))
  if (candidates.length === 0) return null

  const warnings: string[] = []
  if (inTarget.length > 0) {
    warnings.push(
      `La fecha ${roundNumber} tiene partidos sin resultado: se busca lo que le falta a esa fecha`
    )
  }
  const known: { event: EspnEvent; phase: EspnPhase }[] = []
  let firstUnknown: EspnPhase | null = null
  for (const event of candidates) {
    const phase = getPhase(event.seasonSlug, season)
    if (phase.kind === 'unknown') {
      warnings.push(`Etapa desconocida en ESPN (${phase.slug}): ${label(event)}`)
      firstUnknown ??= phase
    } else {
      known.push({ event, phase })
    }
  }

  if (known.length === 0) {
    const phase = firstUnknown as EspnPhase
    return { roundNumber, roundName: getRoundName(phase, roundNumber), phase, events: [], warnings }
  }

  const { phase, event: first } = known[0]
  const sameStage = known.filter(k => k.event.seasonSlug === first.seasonSlug).map(k => k.event)
  known
    .filter(k => k.event.seasonSlug !== first.seasonSlug)
    .forEach(k => warnings.push(`Otra etapa (${k.event.seasonSlug}): ${label(k.event)}`))

  const picked =
    phase.kind === 'regular'
      ? pickRegular(
          sameStage.filter(e => !inTargetIds.has(e.id)),
          Math.floor(teamCount / 2) - inTarget.length,
          usedTeams,
          warnings
        ).concat(sameStage.filter(e => inTargetIds.has(e.id)))
      : sameStage

  return {
    roundNumber,
    roundName: getRoundName(phase, roundNumber),
    phase,
    events: picked,
    warnings,
  }
}
