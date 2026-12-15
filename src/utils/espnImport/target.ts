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

/**
 * La última fecha cargada y cuántos de sus partidos no tienen resultado. Que la
 * última no haya terminado no alcanza para quedarse en ella: un partido postergado
 * la deja así por semanas. `chooseTarget` decide con lo que trae ESPN.
 */
function getTargetRound(matchesMeta: MatchMeta[]): { last: number; pending: number } {
  if (matchesMeta.length === 0) return { last: 0, pending: 0 }
  const last = Math.max(...matchesMeta.map(m => m.round_number))
  const pending = matchesMeta.filter(m => m.round_number === last && !m.is_finished).length
  return { last, pending }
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

interface TargetInput {
  events: EspnEvent[]
  season: string
  matchesMeta: MatchMeta[]
  teamCount: number
  /** La fecha que eligió el admin en la vista previa, en vez de la deducida. */
  roundNumber?: number
}

/**
 * Elige qué fecha importar y con qué partidos.
 *
 * Si la última fecha tiene partidos sin resultado, primero se busca lo que le
 * falta. Si ESPN no trae nada nuevo para ella (lo que le queda es un partido
 * postergado, ya cargado o sin fecha en ESPN), se pasa a la siguiente con un
 * aviso. Antes se quedaba en la pendiente, y con un postergado eso trababa la
 * búsqueda por semanas; el Apertura 2026 habría quedado 7 fechas así.
 *
 * ESPN no trae el número de fecha, así que en dos casos la deducción se corre
 * y solo el admin lo puede ver: una fecha postergada entera (la 9 del Apertura
 * 2026 se jugó en mayo, después de la 16) y una fecha a la que le falta un
 * partido que ESPN no trae, que se completa con uno de la siguiente. Para eso
 * está `roundNumber`: arma la fecha que el admin elige.
 */
export function chooseTarget(input: TargetInput): ImportTarget | null {
  if (input.roundNumber != null) return buildTarget(input, input.roundNumber)
  const { last, pending } = getTargetRound(input.matchesMeta)
  if (pending === 0) return buildTarget(input, last + 1)

  const current = buildTarget(input, last)
  const loaded = new Set(
    input.matchesMeta.filter(m => m.round_number === last).map(m => m.external_id)
  )
  if (current?.events.some(e => !loaded.has(e.id))) return current

  const next = buildTarget(input, last + 1)
  if (!next || next.events.length === 0) return current
  const partidos = pending === 1 ? '1 partido' : `${pending} partidos`
  next.warnings.unshift(
    `La fecha ${last} tiene ${partidos} sin resultado y ESPN no trae nada que le falte: se busca la fecha ${last + 1}`
  )
  return next
}

function buildTarget(
  { events, season, matchesMeta, teamCount }: TargetInput,
  roundNumber: number
): ImportTarget | null {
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
