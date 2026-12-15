/**
 * Verificar y recalcular los puntos de un torneo (panel de Resultados del admin).
 *
 * Los puntos los escribe un trigger cuando se carga un resultado. Si algo los deja
 * mal —pasó en el clausura-2026, fecha 19, cuando dos resultados guardados a la vez
 * se pisaron el total—, la tabla de posiciones miente sin que nadie lo note.
 *
 * - `admin_verify_scores` solo lee: devuelve una fila por (fecha, jugador) donde el
 *   total guardado no coincide con la suma de lo que corresponde, o donde algún
 *   pronóstico tiene puntos distintos de los de la regla.
 * - `admin_recalculate_scores` rehace los puntos del torneo y solo escribe lo que
 *   difiere.
 *
 * Las dos exigen `is_admin()` y calculan con la misma función que usa el trigger
 * (`prediction_points`), así que no pueden contradecirse. El SQL está en
 * `docs/sql/2026-12-07_puntos_verificacion_y_carrera.sql`.
 */
import { useCallback, useEffect, useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { queryKeys } from '../lib/queryKeys'
import type { Fn, Uuid } from '../types/domain'
import { toMutationError } from '../utils/toMutationError'

type VerifyRow = Fn<'admin_verify_scores'>['Returns'][number]

/**
 * Una diferencia. `stored_total` es `null` cuando el jugador no tiene fila en
 * `round_scores` para esa fecha: el generador de tipos no lo sabe y lo da como
 * `number`.
 */
export type ScoreDifference = Omit<VerifyRow, 'stored_total'> & {
  stored_total: number | null
}

export interface RecalculateResult {
  differences_found: number
  predictions_fixed: number
  differences_left: number
}

const EMPTY: ScoreDifference[] = []

export const useScoreCheck = (tournamentId: Uuid | null | undefined) => {
  const queryClient = useQueryClient()
  const key = queryKeys.scoreCheck(tournamentId)

  // `enabled: false`: verificar recorre todos los pronósticos del torneo, así que
  // corre solo cuando el admin aprieta el botón.
  const checkQuery = useQuery({
    queryKey: key,
    enabled: false,
    retry: 0,
    queryFn: async (): Promise<ScoreDifference[]> => {
      if (!tournamentId) return EMPTY
      const { data, error } = await supabase.rpc('admin_verify_scores', {
        p_tournament_id: tournamentId,
      })
      if (error) throw new Error(error.message)
      return (data ?? EMPTY) as ScoreDifference[]
    },
  })

  // Un resultado viejo de otra visita a la pantalla no sirve: puede estar
  // desactualizado. Se descarta al salir.
  useEffect(
    () => () => queryClient.removeQueries({ queryKey: queryKeys.scoreCheck(tournamentId) }),
    [queryClient, tournamentId]
  )

  const { refetch } = checkQuery

  const mutation = useMutation({
    retry: 0,
    mutationFn: async (): Promise<RecalculateResult> => {
      if (!tournamentId) throw new Error('No hay torneo activo')
      const { data, error } = await supabase.rpc('admin_recalculate_scores', {
        p_tournament_id: tournamentId,
      })
      if (error) throw new Error(error.message)
      return data as unknown as RecalculateResult
    },
    // Cambian los puntos, y de los puntos dependen la tabla, las estadísticas y
    // los pronósticos que se ven con su puntaje: se invalida todo el torneo.
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.tournament(tournamentId) })
      refetch()
    },
  })

  const { mutateAsync } = mutation
  const recalculate = useCallback(async () => {
    try {
      const data = await mutateAsync()
      return { data, error: null }
    } catch (error) {
      return { data: null, error: toMutationError(error) }
    }
  }, [mutateAsync])

  const check = useCallback(() => {
    refetch()
  }, [refetch])

  return useMemo(
    () => ({
      check,
      recalculate,
      differences: checkQuery.data ?? EMPTY,
      /** `true` recién después de la primera verificación. */
      checked: checkQuery.data !== undefined,
      checking: checkQuery.isFetching,
      recalculating: mutation.isPending,
      error: checkQuery.error,
    }),
    [
      check,
      recalculate,
      checkQuery.data,
      checkQuery.isFetching,
      checkQuery.error,
      mutation.isPending,
    ]
  )
}
