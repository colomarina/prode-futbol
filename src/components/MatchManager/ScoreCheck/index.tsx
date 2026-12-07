/**
 * Verificar los puntos del torneo y, si hay diferencias, recalcularlos.
 *
 * Va al final de Resultados porque es donde se escriben los puntos: un resultado
 * cargado dispara el cálculo. Verificar solo lee; recalcular aparece recién cuando
 * hay algo que arreglar, para que no se apriete "por las dudas".
 */
import { useCallback, useMemo, useState } from 'react'
import { useScoreCheck, type ScoreDifference } from '../../../hooks/useScoreCheck'
import { getRoundDisplayNameByNumber } from '../../../utils/roundLabels'
import type { Round, Uuid } from '../../../types/domain'
import Button from '../../Common/Button'
import ErrorMessage from '../../Common/ErrorMessage'
import Toast from '../../Common/Toast'
import styles from './ScoreCheck.module.css'

interface ScoreCheckProps {
  tournamentId: Uuid | null | undefined
  rounds: Pick<Round, 'name' | 'round_number'>[]
}

type ToastState = { message: string; type: 'success' | 'warning' | 'error' } | null

const plural = (n: number, singular: string, pluralForm: string) =>
  `${n} ${n === 1 ? singular : pluralForm}`

/** Agrupa las diferencias por fecha, en orden. */
const groupByRound = (differences: ScoreDifference[]) => {
  const groups = new Map<number, ScoreDifference[]>()
  differences.forEach(row => {
    const list = groups.get(row.round_number) ?? []
    list.push(row)
    groups.set(row.round_number, list)
  })
  return [...groups.entries()].sort(([a], [b]) => a - b)
}

export default function ScoreCheck({ tournamentId, rounds }: ScoreCheckProps) {
  const { check, recalculate, differences, checked, checking, recalculating, error } =
    useScoreCheck(tournamentId)
  const [toast, setToast] = useState<ToastState>(null)

  const groups = useMemo(() => groupByRound(differences), [differences])
  const busy = checking || recalculating

  const handleRecalculate = useCallback(async () => {
    const { data, error: recalcError } = await recalculate()
    if (recalcError || !data) {
      setToast({ message: recalcError?.message || 'No se pudo recalcular', type: 'error' })
      return
    }
    if (data.differences_left > 0) {
      setToast({
        message: `Quedan ${plural(data.differences_left, 'diferencia', 'diferencias')} después de recalcular`,
        type: 'warning',
      })
      return
    }
    setToast({ message: 'Puntos recalculados: la tabla está al día', type: 'success' })
  }, [recalculate])

  return (
    <section className={styles.section} aria-labelledby="score-check-title">
      <h3 id="score-check-title" className={styles.title}>
        Verificar puntos
      </h3>
      <p className={styles.description}>
        Compara los puntos guardados de todo el torneo con los que corresponden según los resultados
        cargados.
      </p>

      <Button variant="secondary" onClick={check} disabled={busy}>
        {checking ? 'Verificando…' : checked ? 'Verificar de nuevo' : 'Verificar puntos'}
      </Button>

      {/* El resultado se anuncia: sin esto, un lector de pantalla no se entera de
          que la verificación terminó ni de qué encontró. */}
      <div role="status" className={styles.result}>
        {error ? null : checking ? (
          <p className={styles.pending}>Revisando todos los pronósticos del torneo…</p>
        ) : checked && differences.length === 0 ? (
          <p className={styles.ok}>✓ Los puntos están bien.</p>
        ) : checked ? (
          <p className={styles.warning}>
            {plural(differences.length, 'jugador', 'jugadores')} con puntos distintos de los que
            corresponden.
          </p>
        ) : null}
      </div>

      {error && <ErrorMessage error={error.message} onRetry={check} />}

      {!checking && groups.length > 0 && (
        <>
          {groups.map(([roundNumber, rows]) => (
            <div key={roundNumber} className={styles.group}>
              <h4 className={styles.roundName}>
                {getRoundDisplayNameByNumber(roundNumber, rounds)}
              </h4>
              <ul className={styles.list}>
                {rows.map(row => (
                  <li key={row.user_id} className={styles.row}>
                    <span className={styles.player}>{row.username ?? 'Jugador sin perfil'}</span>
                    {row.stored_total === row.expected_total ? (
                      <span className={styles.detail}>
                        {plural(
                          row.wrong_predictions,
                          'pronóstico con puntos mal',
                          'pronósticos con puntos mal'
                        )}
                      </span>
                    ) : (
                      <span className={styles.detail}>
                        tiene <strong>{row.stored_total ?? 'sin fila'}</strong>, le corresponden{' '}
                        <strong>{row.expected_total}</strong>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <Button variant="primary" onClick={handleRecalculate} disabled={busy}>
            {recalculating ? 'Recalculando…' : 'Recalcular puntos'}
          </Button>
        </>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </section>
  )
}
