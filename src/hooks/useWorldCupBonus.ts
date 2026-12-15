import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { queryKeys } from '../lib/queryKeys'
import { useAuth } from '../contexts/AuthContext'
import type { Fn, Tables, TeamSummary, Uuid, WorldCupPrediction } from '../types/domain'
import type { WorldCupBonusValues } from '../constants/worldCupBonus'
import type { MutationError } from './types'

/**
 * TODO(mundial): la migración a react query de este hook NO se validó contra la
 * app. Se decidió no probarla en la fase 3b porque el próximo mundial es en 2030
 * y el único torneo `world_cup` de la base (`mundial-2026`) está `finished`, o sea
 * que las escrituras de admin no se pueden ejercitar sin tocar datos reales.
 *
 * Lo que quedó sin probar, cuando haya que retomarlo:
 *   - que el formulario de bonus cargue con los valores ya guardados
 *   - guardar una respuesta y que persista al recargar (`upsert_world_cup_prediction`)
 *   - el bloqueo desde el panel admin (`admin_set_world_cup_lock`,
 *     `admin_lock_world_cup_predictions`)
 *   - cargar resultados oficiales
 *   - `recalculate_world_cup_bonus` y, sobre todo, que la tabla de posiciones
 *     refleje los puntos nuevos SIN recargar la página: es lo que depende de que
 *     la invalidación alcance a la query del leaderboard con bonus
 *   - el contador de pronósticos cargados del panel admin
 *
 * Para probarlo hace falta un torneo de prueba con `type = 'world_cup'`, `status
 * = 'active'` y su fila en `world_cup_bonus_config`.
 */

/**
 * Mapea los 14 campos del formulario a los parámetros de las RPC.
 *
 * Las dos RPC que lo reciben —`upsert_world_cup_prediction` y
 * `admin_upsert_world_cup_official_results`— declaran **exactamente los mismos 15
 * argumentos**, lo que confirma que compartir este mapa es correcto y no una
 * casualidad. El tipo sale del esquema generado, así que si una de las dos cambia
 * su firma, esto deja de compilar.
 *
 * Una pregunta sin responder **se omite** (`undefined`) en vez de mandarse como
 * `null`. Las dos RPC declaran las 14 respuestas con `default null`
 * (`supabase/migrations/…_bonus_mundial_args_nullables.sql`): `JSON.stringify` saca
 * la clave, PostgREST no la manda y Postgres guarda el default, o sea `null`. Es
 * lo único que el tipo generado puede expresar: no sabe de argumentos nullables,
 * solo de opcionales.
 */
const toRpcParams = (
  tournamentId: Uuid,
  values: WorldCupBonusValues
): Fn<'upsert_world_cup_prediction'>['Args'] => ({
  p_tournament_id: tournamentId,
  p_champion_team_id: values.champion_team_id || undefined,
  p_runner_up_team_id: values.runner_up_team_id || undefined,
  p_third_place_team_id: values.third_place_team_id || undefined,
  p_top_scorer_text: values.top_scorer_text || undefined,
  p_best_player_text: values.best_player_text || undefined,
  p_best_goalkeeper_text: values.best_goalkeeper_text || undefined,
  p_least_goals_conceded_team_id: values.least_goals_conceded_team_id || undefined,
  p_revelation_team_id: values.revelation_team_id || undefined,
  p_most_assists_text: values.most_assists_text || undefined,
  p_most_cards_team_id: values.most_cards_team_id || undefined,
  p_will_there_be_hat_trick: values.will_there_be_hat_trick ?? undefined,
  p_argentina_stage: values.argentina_stage || undefined,
  p_final_goals: values.final_goals === '' ? undefined : values.final_goals,
  p_best_debutant_team_id: values.best_debutant_team_id || undefined,
})

/** Todo lo que la pantalla del bonus necesita, en una sola query. */
export interface WorldCupBonusData {
  config: Tables<'world_cup_bonus_config'> | null
  teams: TeamSummary[]
  prediction: WorldCupPrediction | null
  officialResults: Tables<'world_cup_official_results'> | null
  bonusScore: Tables<'world_cup_bonus_scores'> | null
  stats: { totalPredictions: number }
}

/** Referencia estable para el estado vacío: ver el comentario de `useMatches`. */
const EMPTY_DATA: WorldCupBonusData = {
  config: null,
  teams: [],
  prediction: null,
  officialResults: null,
  bonusScore: null,
  stats: { totalPredictions: 0 },
}

/** Las cinco RPC del bonus. El tipo de sus argumentos sale del esquema generado. */
type WorldCupRpcName =
  | 'upsert_world_cup_prediction'
  | 'admin_set_world_cup_lock'
  | 'admin_lock_world_cup_predictions'
  | 'admin_upsert_world_cup_official_results'
  | 'recalculate_world_cup_bonus'

export const useWorldCupBonus = (tournamentId: Uuid | null) => {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const userId: Uuid | null = user?.id ?? null

  const { data, isPending, error } = useQuery({
    queryKey: queryKeys.worldCupBonus(tournamentId, userId),
    enabled: Boolean(tournamentId),
    queryFn: async (): Promise<WorldCupBonusData> => {
      // `enabled` ya lo exige: la guarda es para el compilador y para un `refetch` a mano.
      if (!tournamentId) throw new Error('No hay torneo activo')
      /**
       * Las seis consultas van en un solo `Promise.all`, y las dos que dependen del
       * usuario entran como `null` cuando no hay sesión.
       *
       * Antes era un array al que se le hacía `push`, y eso obligaba a destructurar
       * seis posiciones de un array de largo variable: TypeScript no puede seguir
       * eso (el tipo de cada elemento queda como la unión de todos). Con la tupla
       * cada respuesta conserva su tipo, y el paralelismo es el mismo: sin usuario
       * no se construyen las dos consultas de más.
       */
      const [configRes, teamsRes, officialRes, countRes, predictionRes, bonusRes] =
        await Promise.all([
          supabase
            .from('world_cup_bonus_config')
            .select('*')
            .eq('tournament_id', tournamentId)
            .maybeSingle(),
          supabase
            .from('world_cup_teams')
            .select('team_id, teams:teams!world_cup_teams_team_id_fkey(id, name, slug, logo_url)')
            .eq('tournament_id', tournamentId)
            .order('created_at', { ascending: true }),
          supabase
            .from('world_cup_official_results')
            .select('*')
            .eq('tournament_id', tournamentId)
            .maybeSingle(),
          // El contador entra en el mismo Promise.all: antes iba en un await
          // suelto al final, sin depender de nada de lo anterior.
          supabase
            .from('world_cup_predictions')
            .select('id', { count: 'exact', head: true })
            .eq('tournament_id', tournamentId),
          userId
            ? supabase
                .from('world_cup_predictions')
                .select('*')
                .eq('tournament_id', tournamentId)
                .eq('user_id', userId)
                .maybeSingle()
            : null,
          userId
            ? supabase
                .from('world_cup_bonus_scores')
                .select('*')
                .eq('tournament_id', tournamentId)
                .eq('user_id', userId)
                .maybeSingle()
            : null,
        ])

      const failed = [configRes, teamsRes, officialRes, countRes, predictionRes, bonusRes].find(
        response => response?.error
      )
      if (failed) throw failed.error

      return {
        config: configRes.data,
        teams: (teamsRes.data || [])
          .map(item => item.teams)
          .filter((team): team is TeamSummary => Boolean(team))
          .sort((a, b) => a.name.localeCompare(b.name, 'es')),
        officialResults: officialRes.data,
        prediction: predictionRes?.data || null,
        bonusScore: bonusRes?.data || null,
        stats: { totalPredictions: countRes.count || 0 },
      }
    },
  })

  const invalidateBonus = useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.worldCupBonus(tournamentId, userId),
      }),
    [queryClient, tournamentId, userId]
  )

  /**
   * Llama a una RPC del bonus. Los parámetros llegan como una función del torneo
   * para que el chequeo de "hay torneo" esté en un solo lugar y no en las cinco
   * acciones: todas lo necesitan y ninguna tiene sentido sin él.
   */
  const runRpc = useCallback(
    async <N extends WorldCupRpcName>(
      name: N,
      buildParams: (tournamentId: Uuid) => Fn<N>['Args'],
      { alsoInvalidateLeaderboard = false }: { alsoInvalidateLeaderboard?: boolean } = {}
    ): Promise<{ data: unknown; error: MutationError | null }> => {
      if (!tournamentId) return { data: null, error: new Error('No hay torneo activo') }

      const { data: rpcData, error: rpcError } = await supabase.rpc(name, buildParams(tournamentId))

      if (rpcError) return { data: null, error: rpcError }

      await invalidateBonus()

      // Recalcular el bonus cambia los puntos de la tabla con bonus incluido.
      if (alsoInvalidateLeaderboard) {
        await queryClient.invalidateQueries({
          queryKey: [tournamentId ?? null, 'leaderboard'],
        })
      }

      return { data: rpcData, error: null }
    },
    [invalidateBonus, queryClient, tournamentId]
  )

  const upsertPrediction = useCallback(
    (values: WorldCupBonusValues) =>
      runRpc('upsert_world_cup_prediction', id => toRpcParams(id, values)),
    [runRpc]
  )

  const adminSetLock = useCallback(
    ({ enabled, lockAt }: { enabled: boolean; lockAt: string | null }) =>
      runRpc('admin_set_world_cup_lock', id => ({
        p_tournament_id: id,
        p_enabled: enabled,
        // Sin fecha se omite y la RPC guarda su default, `null`.
        p_lock_at: lockAt ?? undefined,
      })),
    [runRpc]
  )

  const adminForceLock = useCallback(
    () => runRpc('admin_lock_world_cup_predictions', id => ({ p_tournament_id: id })),
    [runRpc]
  )

  const adminUpsertOfficialResults = useCallback(
    (values: WorldCupBonusValues) =>
      runRpc('admin_upsert_world_cup_official_results', id => toRpcParams(id, values), {
        alsoInvalidateLeaderboard: true,
      }),
    [runRpc]
  )

  const adminRecalculateBonus = useCallback(
    () =>
      runRpc('recalculate_world_cup_bonus', id => ({ p_tournament_id: id }), {
        alsoInvalidateLeaderboard: true,
      }),
    [runRpc]
  )

  const resolved = data ?? EMPTY_DATA

  return {
    ...resolved,
    loading: Boolean(tournamentId) && isPending,
    error: error ? error.message : null,
    fetchData: invalidateBonus,
    upsertPrediction,
    adminSetLock,
    adminForceLock,
    adminUpsertOfficialResults,
    adminRecalculateBonus,
  }
}
