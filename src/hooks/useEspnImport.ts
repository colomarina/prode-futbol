import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { queryKeys } from '../lib/queryKeys'
import { fetchScoreboard } from '../lib/espn'
import { ESPN_SOURCES, type EspnSource } from '../config/espn.config'
import { fetchTeams } from './useTeams'
import { parseScoreboard, type EspnEvent } from '../utils/espnImport/parse'
import { pickDays } from '../utils/espnImport/stage'
import { chooseTarget, type ImportTarget } from '../utils/espnImport/target'
import { buildPreview, toSyncPayload, type PreviewRow } from '../utils/espnImport/preview'
import { toMutationError } from '../utils/toMutationError'
import type { Json } from '../types/database'
import type { Match, TeamSummary, Tournament, Uuid } from '../types/domain'

export interface SyncResult {
  inserted: number
  linked?: number
  updated: number
  skipped: { external_id: string; reason: string }[]
}

interface Preview {
  target: ImportTarget | null
  rows: PreviewRow[]
  teamOptions: TeamSummary[]
  /** La última fecha que tiene partidos cargados, o 0. Para ofrecer otro número. */
  lastRound: number
}

const EMPTY_PREVIEW: Preview = { target: null, rows: [], teamOptions: [], lastRound: 0 }
const DAY_MS = 24 * 60 * 60 * 1000

type TournamentMatch = Pick<
  Match,
  | 'id'
  | 'round_number'
  | 'match_number'
  | 'match_date'
  | 'is_finished'
  | 'is_playoff'
  | 'external_id'
  | 'home_team_id'
  | 'away_team_id'
  | 'home_score'
  | 'away_score'
  | 'qualifier_team_id'
>

const fetchTournamentMatches = async (tournamentId: Uuid): Promise<TournamentMatch[]> => {
  const { data, error } = await supabase
    .from('matches')
    .select(
      'id, round_number, match_number, match_date, is_finished, is_playoff, external_id, home_team_id, away_team_id, home_score, away_score, qualifier_team_id'
    )
    .eq('tournament_id', tournamentId)
  if (error) throw error
  return data || []
}

const fetchAliases = async () => {
  const { data, error } = await supabase
    .from('team_external_ids')
    .select('external_id, team_id')
    .eq('source', 'espn')
  if (error) throw error
  return data || []
}

const fetchEspnEvents = async (source: EspnSource, now: Date): Promise<EspnEvent[]> => {
  const first = parseScoreboard(await fetchScoreboard(source.league))
  const byId = new Map(first.events.map(event => [event.id, event]))
  const days = pickDays(first.calendar, new Date(now.getTime() - DAY_MS))
  for (const day of days) {
    const { events } = parseScoreboard(await fetchScoreboard(source.league, day))
    events.forEach(event => byId.set(event.id, event))
  }
  return [...byId.values()]
}

/**
 * Los equipos para elegir: primero los que ya juegan en el torneo y después el
 * resto, para que un equipo que se suma a mitad de torneo también se pueda
 * elegir. `teams` llega ordenado por nombre, y cada grupo conserva ese orden.
 */
const tournamentTeams = (teams: TeamSummary[], matches: TournamentMatch[]) => {
  const ids = new Set(matches.flatMap(m => [m.home_team_id, m.away_team_id]))
  return [...teams.filter(team => ids.has(team.id)), ...teams.filter(team => !ids.has(team.id))]
}

const countTeams = (matches: TournamentMatch[]) => {
  const teams = new Set(matches.flatMap(m => [m.home_team_id, m.away_team_id]))
  return teams.size > 0 ? teams.size : Number.POSITIVE_INFINITY
}

export const useEspnImport = (tournament: Pick<Tournament, 'id' | 'slug'> | null) => {
  const queryClient = useQueryClient()
  const tournamentId = tournament?.id ?? null
  const source = tournament ? ESPN_SOURCES[tournament.slug] : undefined
  // La fecha que eligió el admin. Va en un ref y no en la key: la consulta se
  // dispara a mano con `refetch`, que lee el valor del momento.
  const forcedRound = useRef<number | null>(null)

  const previewQuery = useQuery({
    queryKey: queryKeys.espnPreview(tournamentId),
    enabled: false,
    queryFn: async (): Promise<Preview> => {
      if (!source || !tournamentId) return EMPTY_PREVIEW
      const now = new Date()
      const [matches, aliases, teams] = await Promise.all([
        fetchTournamentMatches(tournamentId),
        fetchAliases(),
        queryClient.fetchQuery({ queryKey: queryKeys.teams(), queryFn: fetchTeams }),
      ])
      const events = await fetchEspnEvents(source, now)
      const target = chooseTarget({
        events,
        season: source.season,
        matchesMeta: matches,
        teamCount: countTeams(matches),
        roundNumber: forcedRound.current ?? undefined,
      })
      const teamOptions = tournamentTeams(teams, matches)
      const lastRound = matches.length > 0 ? Math.max(...matches.map(m => m.round_number)) : 0
      if (!target) return { ...EMPTY_PREVIEW, teamOptions, lastRound }
      const previousRound =
        target.phase.kind === 'playoff'
          ? matches.filter(m => m.round_number === target.roundNumber - 1 && m.is_playoff)
          : []
      const rows = buildPreview({
        target,
        existing: matches.filter(m => m.round_number === target.roundNumber),
        previousRound,
        aliases,
        teams,
        now,
      })
      return { target, rows, teamOptions, lastRound }
    },
  })

  useEffect(
    () => () => queryClient.removeQueries({ queryKey: queryKeys.espnPreview(tournamentId) }),
    [queryClient, tournamentId]
  )

  const preview = previewQuery.data ?? EMPTY_PREVIEW
  const { refetch } = previewQuery

  const mutation = useMutation({
    retry: 0,
    mutationFn: async ({
      chosen,
      numbers,
    }: {
      chosen: Record<string, Uuid>
      numbers: Record<string, number>
    }): Promise<SyncResult> => {
      const { target, rows } = preview
      if (!target || !tournamentId) throw new Error('No hay una fecha para cargar')
      const payload = toSyncPayload(rows, chosen, numbers, target.phase)
      const { data, error } = await supabase.rpc('admin_sync_round', {
        p_tournament_id: tournamentId,
        p_round_number: target.roundNumber,
        p_round_name: target.roundName,
        p_matches: payload.matches as unknown as Json,
        p_aliases: payload.aliases as unknown as Json,
      })
      if (error) throw new Error(error.message)
      return data as unknown as SyncResult
    },
    onSuccess: async () => {
      const roundNumber = preview.target?.roundNumber
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.matchesMeta(tournamentId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.matchesByRound(tournamentId, roundNumber),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rounds(tournamentId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.roundProgress(tournamentId, roundNumber),
        }),
      ])
      refetch()
    },
  })

  const { mutateAsync } = mutation
  const confirm = useCallback(
    async (chosen: Record<string, Uuid>, numbers: Record<string, number>) => {
      try {
        const data = await mutateAsync({ chosen, numbers })
        return { data, error: null }
      } catch (error) {
        return { data: null, error: toMutationError(error) }
      }
    },
    [mutateAsync]
  )

  /** Busca la próxima fecha o, con `roundNumber`, arma esa. */
  const search = useCallback(
    (roundNumber?: number) => {
      forcedRound.current = roundNumber ?? null
      refetch()
    },
    [refetch]
  )

  return useMemo(
    () => ({
      available: Boolean(source),
      search,
      target: preview.target,
      rows: preview.rows,
      teamOptions: preview.teamOptions,
      lastRound: preview.lastRound,
      loading: previewQuery.isFetching,
      error: previewQuery.error,
      confirm,
      saving: mutation.isPending,
    }),
    [
      source,
      search,
      preview,
      previewQuery.isFetching,
      previewQuery.error,
      confirm,
      mutation.isPending,
    ]
  )
}
