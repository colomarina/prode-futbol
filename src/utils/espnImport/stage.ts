import type { PlayoffStage } from '../../types/domain'
import { ZONA_HORARIA } from '../matchDate'

export type EspnPhase =
  | { kind: 'regular' }
  | { kind: 'playoff'; stage: PlayoffStage }
  | { kind: 'unknown'; slug: string }

const STAGE_BY_SUFFIX: Record<string, PlayoffStage> = {
  'round-of-64': '32avos',
  'round-of-32': '16avos',
  'round-of-16': 'octavos',
  quarterfinals: 'cuartos',
  semifinals: 'semifinal',
  final: 'final',
}

const ROUND_NAME_BY_STAGE: Record<PlayoffStage, string> = {
  '32avos': '32avos de Final',
  '16avos': '16avos de Final',
  octavos: 'Octavos de Final',
  cuartos: 'Cuartos de Final',
  semifinal: 'Semifinal',
  final: 'Final',
}

export function getPhase(seasonSlug: string, season: string): EspnPhase {
  if (seasonSlug === `torneo-${season}`) return { kind: 'regular' }
  const prefix = `${season}---`
  if (seasonSlug.startsWith(prefix)) {
    const stage = STAGE_BY_SUFFIX[seasonSlug.slice(prefix.length)]
    if (stage) return { kind: 'playoff', stage }
  }
  return { kind: 'unknown', slug: seasonSlug }
}

export function getRoundName(phase: EspnPhase, roundNumber: number): string {
  if (phase.kind === 'playoff') return ROUND_NAME_BY_STAGE[phase.stage]
  return `Fecha ${roundNumber}`
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_HORARIA,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function toArgentinaDay(date: Date): string {
  return dayFormatter.format(date).replaceAll('-', '')
}

export function pickDays(calendar: string[], after: Date, max = 10): string[] {
  const afterDay = toArgentinaDay(after)
  return [...new Set(calendar)]
    .filter(day => day > afterDay)
    .sort()
    .slice(0, max)
}
