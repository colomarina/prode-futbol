import { useRef } from 'react'
import type { KeyboardEvent } from 'react'
import type { TeamSummary, Uuid } from '../../../types/domain'
import styles from './QualifierPicker.module.css'

/**
 * Quién clasifica si el partido de playoff termina empatado.
 *
 * Se muestra solo cuando el marcador pronosticado es un empate; las reglas de
 * cuándo y con qué seleccionado están en `PredictionForm/MatchPrediction/qualifier.ts`.
 *
 * Teclado según el patrón radiogroup de APG: el grupo es **un solo tab stop** (el
 * equipo elegido, o el primero si no hay ninguno) y las flechas mueven el foco y
 * eligen a la vez, dando la vuelta. Antes cada botón era su propio tab stop.
 */
export default function QualifierPicker({
  teams,
  selectedTeamId,
  isLocked,
  canPredict,
  onSelect,
  hint = 'Elegí quién pensás que clasifica por penales.',
}: {
  teams: TeamSummary[]
  selectedTeamId: Uuid | null
  isLocked?: boolean
  canPredict?: boolean
  onSelect: (teamId: Uuid) => void
  hint?: string
}) {
  const disabled = !canPredict || isLocked
  const buttonsRef = useRef<(HTMLButtonElement | null)[]>([])

  const selectedIndex = teams.findIndex(team => team.id === selectedTeamId)
  const tabStopIndex = selectedIndex === -1 ? 0 : selectedIndex

  const STEP_BY_KEY: Record<string, number> = {
    ArrowRight: 1,
    ArrowDown: 1,
    ArrowLeft: -1,
    ArrowUp: -1,
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = STEP_BY_KEY[event.key]
    if (!step || disabled || teams.length === 0) return

    event.preventDefault()
    const nextIndex = (index + step + teams.length) % teams.length
    buttonsRef.current[nextIndex]?.focus()
    onSelect(teams[nextIndex].id)
  }

  return (
    <div className={styles.panel}>
      <p className={styles.question}>🥊 Si empatan, ¿quién clasifica por penales?</p>

      <div
        className={styles.options}
        role="radiogroup"
        aria-label="Seleccionar equipo que clasifica"
      >
        {teams.map((team, index) => {
          const isSelected = selectedTeamId === team.id

          return (
            <button
              key={team.id}
              ref={element => {
                buttonsRef.current[index] = element
              }}
              type="button"
              role="radio"
              aria-checked={isSelected}
              tabIndex={index === tabStopIndex ? 0 : -1}
              disabled={disabled}
              onClick={() => onSelect(team.id)}
              onKeyDown={event => handleKeyDown(event, index)}
              className={styles.option}
            >
              {isSelected && (
                <span className={styles.check} data-testid="qualifier-check" aria-hidden="true">
                  ✓
                </span>
              )}
              {team.logo_url ? (
                <img className={styles.logo} src={team.logo_url} alt="" loading="lazy" />
              ) : (
                <span className={styles.logo} aria-hidden="true">
                  ⚽
                </span>
              )}
              <span className={styles.teamName}>{team.name}</span>
            </button>
          )
        })}
      </div>

      {canPredict && (
        <p className={styles.hint}>
          {isLocked ? 'No hace falta elegir: con ese marcador hay ganador directo.' : hint}
        </p>
      )}
    </div>
  )
}
