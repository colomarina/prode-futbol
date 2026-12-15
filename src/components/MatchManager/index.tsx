import { useState, useCallback, useEffect, useMemo } from 'react'
import type { FormEvent } from 'react'
import { useRounds } from '../../hooks/useRounds'
import { useMatches } from '../../hooks/useMatches'
import { useMatchesMeta } from '../../hooks/useMatchesMeta'
import { useTournament } from '../../contexts/TournamentContext'
import { getRoundDisplayName } from '../../utils/roundLabels'
import { canLoadResult, RESULT_LOAD_DELAY_HOURS } from '../../utils/matchTiming'
import MatchResult, { type ResultInput, type ResultField } from './MatchResult'
import LoadedResultRow from './LoadedResultRow'
import ScoreCheck from './ScoreCheck'
import PageHeader from '../Common/PageHeader'
import { getPendingResultsRoundNumber, splitByResult } from '../../utils/adminResults'
import styles from './MatchManager.module.css'
import Button from '../Common/Button'
import Toast, { type ToastMessage } from '../Common/Toast'
import SelectDropdown from '../Common/SelectDropdown'
import EmptyState from '../Common/EmptyState'
import LoadingState from '../Common/LoadingState'
import ErrorMessage from '../Common/ErrorMessage'
import type { MatchWithTeams } from '../../types/domain'
import type { MutationResultWithData } from '../../types/results'

export default function MatchManager() {
  const { activeTournament } = useTournament()
  const { rounds } = useRounds(activeTournament?.id)
  const [selectedRound, setSelectedRound] = useState<number | null>(null)
  // Comparte cache con useRounds: antes este componente repetia la misma query
  // por su cuenta, y ademas se tragaba el error en un catch vacio.
  const {
    matchesMeta,
    error: matchesMetaError,
    refetch: refetchMatchesMeta,
  } = useMatchesMeta(activeTournament?.id)
  const {
    matches,
    loading: matchesLoading,
    updateMatch,
  } = useMatches(selectedRound, activeTournament?.id)
  /** Lo que el admin tiene tipeado, por id de partido. */
  const [resultValues, setResultValues] = useState<Record<string, ResultInput | undefined>>({})
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<ToastMessage | null>(null)

  const closedRounds = useMemo(
    () =>
      rounds.filter(round =>
        matchesMeta.some(
          match => match.round_number === round.round_number && canLoadResult(match.match_date)
        )
      ),
    [matchesMeta, rounds]
  )

  useEffect(() => {
    if (selectedRound !== null || matchesMeta.length === 0) return
    setSelectedRound(getPendingResultsRoundNumber(matchesMeta))
  }, [matchesMeta, selectedRound])

  const { pending, loaded } = useMemo(() => splitByResult(matches ?? []), [matches])

  const handleValueChange = useCallback((matchId: string, field: ResultField, value: string) => {
    setResultValues(prev => ({
      ...prev,
      [matchId]: {
        ...prev[matchId],
        [field]: value,
      },
    }))
  }, [])

  const handleSaveAll = useCallback(async () => {
    setSaving(true)

    // Los que tienen los dos goles tipeados. Un string vacío es "borrado", no 0.
    const toSave = matches.flatMap(match => {
      const values = resultValues[match.id]
      return values?.home && values.away
        ? [{ match, home: values.home, away: values.away, qualifier: values.qualifier }]
        : []
    })

    if (toSave.length === 0) {
      setToast({
        message: 'No hay resultados para guardar',
        type: 'warning',
      })
      setSaving(false)
      return
    }

    // Uno por uno y no con `Promise.all`. Cada resultado dispara el trigger que
    // rehace el total de la fecha, y dos en paralelo se pisaban: cada uno sumaba
    // sin ver los puntos del otro y el último dejaba un total viejo (clausura-2026,
    // fecha 19, tres jugadores en 0). El trigger ahora toma un lock por fecha y ya
    // no depende de esto, pero no hay motivo para competir: son pocos partidos.
    const results: MutationResultWithData<MatchWithTeams[]>[] = []
    for (const { match, qualifier, ...typed } of toSave) {
      const home = parseInt(typed.home, 10)
      const away = parseInt(typed.away, 10)

      let qualifierTeamId = null
      if (match.is_playoff) {
        if (home > away) {
          qualifierTeamId = match.home_team_id
        } else if (away > home) {
          qualifierTeamId = match.away_team_id
        } else {
          qualifierTeamId = qualifier || match.qualifier_team_id || match.home_team_id
        }
      }

      results.push(
        await updateMatch(match.id, {
          home_score: home,
          away_score: away,
          is_finished: true,
          ...(match.is_playoff ? { qualifier_team_id: qualifierTeamId } : {}),
        })
      )
    }

    const successCount = results.filter(result => !result.error).length
    const errorCount = results.filter(result => result.error).length

    setSaving(false)

    if (successCount > 0 && errorCount === 0) {
      setToast({
        message: `${successCount} resultado${successCount > 1 ? 's' : ''} guardado${successCount > 1 ? 's' : ''} correctamente`,
        type: 'success',
      })
      setResultValues({}) // Limpiar valores después de guardar
    } else if (successCount > 0 && errorCount > 0) {
      setToast({
        message: `${successCount} guardado${successCount > 1 ? 's' : ''}, ${errorCount} fallaron`,
        type: 'warning',
      })
    } else if (errorCount > 0) {
      setToast({
        message: 'Error al guardar resultados. Intentá de nuevo.',
        type: 'error',
      })
    }
  }, [matches, resultValues, updateMatch])

  // `preventDefault` porque el guardado va por Supabase, no por un submit HTTP:
  // sin esto el navegador recarga y se pierde lo tipeado.
  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      handleSaveAll()
    },
    [handleSaveAll]
  )

  // Verificar si hay al menos un resultado para guardar
  const hasValidResults = useMemo(
    () =>
      Object.values(resultValues).some(
        v => v?.home !== undefined && v?.home !== '' && v?.away !== undefined && v?.away !== ''
      ),
    [resultValues]
  )

  return (
    <div className="container" style={{ maxWidth: '900px' }}>
      <PageHeader icon="⚙️" title="Resultados" />

      {/* Selector de fecha */}
      <div style={{ marginBottom: '16px' }}>
        <SelectDropdown
          items={closedRounds}
          selectedId={selectedRound}
          onSelect={roundNumber => {
            setSelectedRound(roundNumber)
            setResultValues({}) // Limpiar valores al cambiar de fecha
          }}
          placeholder="Seleccionar fecha..."
          valueKey="round_number"
          renderButton={round => getRoundDisplayName(round)}
          renderOption={round => getRoundDisplayName(round)}
        />
      </div>

      {/* Un select vacío no explica nada por sí solo: puede ser que la carga
          falló o que todavía ninguna fecha cumple el delay de RESULT_LOAD_DELAY_HOURS. */}
      {closedRounds.length === 0 &&
        (matchesMetaError ? (
          /* Decia "Probá recargar la página" porque no habia otra forma de
             reintentar. `useMatchesMeta` expone `refetch`, asi que ahora la hay. */
          <ErrorMessage
            error="No se pudieron cargar los partidos del torneo. Si sigue pasando, revisá la conexión con la base."
            onRetry={refetchMatchesMeta}
          />
        ) : (
          <EmptyState
            icon="🕒"
            title="Todavía no hay fechas para cargar"
            description={`Una fecha aparece acá recién ${RESULT_LOAD_DELAY_HOURS} horas después de que empiece alguno de sus partidos, para no cargar resultados de partidos en curso.`}
          />
        ))}

      {/* Lista de partidos */}
      {selectedRound ? (
        matchesLoading ? (
          <LoadingState message="Cargando partidos..." size="md" style={{ padding: '40px' }} />
        ) : !matches || matches.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '48px 16px' }}>
            <div style={{ fontSize: '3rem', marginBottom: '16px' }}>⚽</div>
            <h3 style={{ color: 'var(--color-text-primary)', marginBottom: '8px' }}>
              No hay partidos en esta fecha
            </h3>
            <p style={{ color: 'var(--color-text-secondary)' }}>
              Todavía no se cargaron partidos para esta fecha.
            </p>
          </div>
        ) : (
          /*
           * El `<form>` esta para poder guardar con Enter desde cualquier marcador,
           * que es como se carga una fecha entera sin soltar el teclado. `margin: 0`
           * porque es un envoltorio y algunos navegadores le ponen margen propio.
           */
          <form onSubmit={handleSubmit} style={{ margin: 0 }}>
            {pending.length > 0 ? (
              <>
                <h3 className={styles.sectionTitle}>Pendientes ({pending.length})</h3>
                <div className={styles.list}>
                  {pending.map(match => (
                    <MatchResult
                      key={match.id}
                      match={match}
                      resultValues={resultValues}
                      onValueChange={handleValueChange}
                    />
                  ))}
                </div>
              </>
            ) : (
              <p className={styles.allLoaded}>Todos los resultados de esta fecha están cargados</p>
            )}

            {loaded.length > 0 && (
              <>
                <h3 className={styles.sectionTitle}>Ya cargados ({loaded.length})</h3>
                <ul className={styles.loadedList}>
                  {loaded.map(match => (
                    <LoadedResultRow key={match.id} match={match} />
                  ))}
                </ul>
              </>
            )}

            {/* Botón para guardar todos */}
            {pending.length > 0 && (
              <div className={styles.saveBar}>
                <Button
                  type="submit"
                  variant="success"
                  size="lg"
                  fullWidth
                  disabled={saving || !hasValidResults}
                >
                  <span style={{ fontSize: 'var(--font-size-2xl)' }}>{saving ? '⏳' : '💾'}</span>
                  <span>{saving ? 'Guardando...' : 'Guardar Todos los Resultados'}</span>
                </Button>
              </div>
            )}
          </form>
        )
      ) : null}

      <ScoreCheck tournamentId={activeTournament?.id} rounds={rounds} />

      {/* Toast notifications */}
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}
