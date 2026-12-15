import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { queryKeys } from '../lib/queryKeys'
import { filterHiddenPlayers } from '../constants/hiddenPlayers'
import type { Fn, Uuid } from '../types/domain'

/** Cuánto pronosticó un jugador en una fecha, ya normalizado para la UI. */
export interface PlayerProgress {
  id: Uuid
  name: string
  totalMatches: number
  predictedCount: number
  missingMatches: number[]
  progress: number
  roundNumber: number
}

/** Referencia estable: `data ?? []` crea un array nuevo en cada render. */
const EMPTY_PROGRESS: PlayerProgress[] = []

/**
 * La única RPC del progreso.
 *
 * Tiene que ser `SECURITY DEFINER`: cuenta los pronósticos de todos en partidos que
 * todavía no empezaron, y la policy `predictions_select_propias_o_partido_empezado`
 * se los oculta a cualquier lectura normal, incluida la del admin. Antes había una
 * cadena que caía a `get_round_predictions_summary_by_tournament` (sin `_v2`); esa
 * no era `SECURITY DEFINER` y con la policy habría contado solo los propios **sin
 * dar error**, así que se borró de la base y de acá (14/12). Tampoco se cae nunca a
 * una variante sin scope de torneo: los `round_number` se repiten entre torneos.
 */
const PROGRESS_RPC = 'get_round_predictions_summary_by_tournament_v2'

/**
 * Lo que devuelve la RPC, **derivado del esquema generado** en vez de escrito a mano.
 *
 * Escribirlo a mano ya salió mal una vez: se había tipado `missing_matches` como
 * un número cuando es `number[]` —los números de los partidos que faltan, que es
 * lo que `PlayerProgressRow` lista— y el compilador lo marcó.
 */
type ProgressRow = Fn<typeof PROGRESS_RPC>['Returns'][number]

const fetchScopedProgress = async (
  tournamentId: Uuid,
  roundNumber: number
): Promise<ProgressRow[]> => {
  const { data, error } = await supabase.rpc(PROGRESS_RPC, {
    p_tournament_id: tournamentId,
    p_round_num: roundNumber,
  })

  if (error) throw error
  return data || []
}

const toPlayerProgress = (rows: ProgressRow[], roundNumber: number): PlayerProgress[] =>
  filterHiddenPlayers(
    rows.map(row => ({
      id: row.user_id,
      name: row.user_name,
      totalMatches: row.total_matches,
      predictedCount: row.predicted_count,
      missingMatches: row.missing_matches,
      // El esquema dice `number`, pero PostgREST serializa `numeric` como string
      // según la versión: el `parseFloat` es la defensa que ya estaba y se queda.
      progress: parseFloat(String(row.progress)),
      roundNumber: row.round_number ?? roundNumber,
    }))
  )

/**
 * Cuánto pronosticó cada jugador en una fecha.
 *
 * Lo consume el panel de fechas del admin. Era la última lectura de Supabase que
 * quedaba dentro de un componente (`RoundManager` importaba el cliente directo) y
 * el último `useEffect` de fetching de la app.
 *
 * Sin `roundNumber` la query queda deshabilitada: no hay fecha activa que
 * consultar.
 *
 * **Sin torneo tampoco se consulta.** Antes esta rama llamaba a
 * `get_round_predictions_summary` (la variante sin scope), y el esquema generado
 * mostró que **esa función no existe en la base**: la llamada habría fallado con un
 * 404 de PostgREST. El comentario original ya decía que en la práctica no se llega
 * —la UI siempre tiene un torneo activo—, así que ahora falla explícito en vez de
 * pedirle a la base algo que no está.
 */
export const useRoundProgress = (
  tournamentId: Uuid | null = null,
  roundNumber: number | null = null
) => {
  const enabled = roundNumber !== null && roundNumber !== undefined

  const { data, isPending, error } = useQuery({
    queryKey: queryKeys.roundProgress(tournamentId, roundNumber),
    enabled,
    queryFn: async (): Promise<ProgressRow[]> => {
      if (!tournamentId) {
        throw new Error('El progreso de la fecha necesita un torneo: no hay variante sin scope')
      }
      // `enabled` ya lo exige: la guarda es para el compilador y para un `refetch` a mano.
      if (roundNumber === null) throw new Error('No hay fecha elegida')

      return fetchScopedProgress(tournamentId, roundNumber)
    },
  })

  const progress = useMemo(
    () => (data && roundNumber !== null ? toPlayerProgress(data, roundNumber) : EMPTY_PROGRESS),
    [data, roundNumber]
  )

  return {
    progress,
    loading: enabled && isPending,
    error: error || null,
  }
}
