export interface EspnTeam {
  id: string
  name: string
}

export type EspnStatus = 'scheduled' | 'postponed' | 'finished' | 'other'

export interface EspnEvent {
  id: string
  date: string
  status: EspnStatus
  seasonSlug: string
  home: EspnTeam
  away: EspnTeam
}

interface RawCompetitor {
  homeAway?: string
  team?: { id?: string; displayName?: string }
}

interface RawStatusType {
  name?: string
  state?: string
  completed?: boolean
}

interface RawEvent {
  id?: string
  date?: string
  season?: { slug?: string }
  status?: { type?: RawStatusType }
  competitions?: { competitors?: RawCompetitor[] }[]
}

interface RawScoreboard {
  leagues?: { calendar?: unknown[] }[]
  events?: RawEvent[]
}

function toStatus(type: RawStatusType | undefined): EspnStatus {
  if (type?.completed) return 'finished'
  if (type?.name === 'STATUS_POSTPONED') return 'postponed'
  if (type?.state === 'pre') return 'scheduled'
  return 'other'
}

function toTeam(competitor: RawCompetitor | undefined): EspnTeam | null {
  const id = competitor?.team?.id
  const name = competitor?.team?.displayName
  return id && name ? { id, name } : null
}

function toEvent(raw: RawEvent): EspnEvent | null {
  const competitors = raw.competitions?.[0]?.competitors ?? []
  const home = toTeam(competitors.find(c => c.homeAway === 'home'))
  const away = toTeam(competitors.find(c => c.homeAway === 'away'))
  if (!raw.id || !raw.date || !home || !away) return null
  return {
    id: raw.id,
    date: raw.date,
    status: toStatus(raw.status?.type),
    seasonSlug: raw.season?.slug ?? '',
    home,
    away,
  }
}

export function parseScoreboard(json: unknown): { events: EspnEvent[]; calendar: string[] } {
  const data = (json ?? {}) as RawScoreboard
  const events = (data.events ?? []).map(toEvent).filter((e): e is EspnEvent => e !== null)
  const calendar = (data.leagues?.[0]?.calendar ?? [])
    .filter((day): day is string => typeof day === 'string')
    .map(day => day.slice(0, 10).replaceAll('-', ''))
  return { events, calendar }
}
