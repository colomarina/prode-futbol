export interface EspnSource {
  league: string
  season: string
}

export const ESPN_SOURCES: Record<string, EspnSource> = {
  'clausura-2026': { league: 'arg.1', season: 'clausura' },
  'test-sandbox': { league: 'arg.1', season: 'clausura' },
}
