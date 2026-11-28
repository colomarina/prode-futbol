import { useMemo, useState } from 'react'
import { useTournament } from '../../../contexts/TournamentContext'
import { useEspnImport } from '../../../hooks/useEspnImport'
import { useTeams } from '../../../hooks/useTeams'
import { toSyncPayload, type PreviewRow as Row } from '../../../utils/espnImport/preview'
import Button from '../../Common/Button'
import Toast, { type ToastType } from '../../Common/Toast'
import type { Uuid } from '../../../types/domain'
import PreviewRow from './PreviewRow'
import styles from './EspnImport.module.css'

export default function EspnImport() {
  const { activeTournament, isReadOnly } = useTournament()
  const { available, search, target, rows, teamOptions, loading, error, confirm, saving } =
    useEspnImport(activeTournament)
  const { teams } = useTeams()
  const [searched, setSearched] = useState(false)
  const [chosen, setChosen] = useState<Record<string, Uuid>>({})
  const [numbers, setNumbers] = useState<Record<string, number>>({})
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)

  const { ready, repeated } = useMemo(() => {
    if (!target) return { ready: 0, repeated: false }
    const { matches } = toSyncPayload(rows, chosen, numbers, target.phase)
    const taken = rows
      .filter(row => row.existingId && row.matchNumber != null)
      .map(row => row.matchNumber)
    const added = matches.flatMap(match => (match.existing_id ? [] : [match.match_number]))
    const all = [...taken, ...added]
    return { ready: matches.length, repeated: new Set(all).size !== all.length }
  }, [rows, chosen, numbers, target])

  if (!available || isReadOnly) return null

  const isFolded = (row: Row) => row.kind === 'same' && row.warnings.length === 0
  const visibleRows = rows.filter(row => !isFolded(row))
  const foldedRows = rows.filter(isFolded)

  const renderRow = (row: Row) => (
    <PreviewRow
      key={row.event.id}
      row={row}
      teams={teams}
      teamOptions={teamOptions}
      chosen={chosen}
      onChoose={(key, teamId) => setChosen(prev => ({ ...prev, [key]: teamId }))}
      number={numbers[row.event.id] ?? row.matchNumber}
      numberOptions={rows.length}
      onNumber={value => setNumbers(prev => ({ ...prev, [row.event.id]: value }))}
    />
  )

  const handleSearch = () => {
    setSearched(true)
    setChosen({})
    setNumbers({})
    search()
  }

  const handleConfirm = async () => {
    const { data, error: saveError } = await confirm(chosen, numbers)
    if (saveError || !data) {
      setToast({
        message: `No se pudo cargar la fecha: ${saveError?.message ?? 'sin respuesta'}`,
        type: 'error',
      })
      return
    }
    const linked = data.linked ? `, ${data.linked} vinculados a ESPN` : ''
    const skipped = data.skipped.length > 0 ? `, ${data.skipped.length} salteados` : ''
    setToast({
      message: `${data.inserted} cargados, ${data.updated} actualizados${linked}${skipped}`,
      type: skipped ? 'warning' : 'success',
    })
    setChosen({})
    setNumbers({})
  }

  return (
    <section className={styles.section} aria-label="Importar de ESPN">
      <Button variant="secondary" onClick={handleSearch} disabled={loading || saving} fullWidth>
        {loading ? 'Buscando en ESPN...' : 'Buscar próxima fecha'}
      </Button>

      {error && (
        <p className={styles.error} role="alert">
          {error.message}
        </p>
      )}

      <div role="status">
        {loading && <span className={styles.srOnly}>Buscando en ESPN...</span>}
        {!error && !loading && searched && !target && (
          <p className={styles.empty}>ESPN no tiene partidos para cargar</p>
        )}
      </div>

      {target && !error && (
        <div className={styles.preview}>
          <h3 className={styles.title}>
            {target.roundName === `Fecha ${target.roundNumber}`
              ? target.roundName
              : `${target.roundName} (fecha ${target.roundNumber})`}
          </h3>

          {target.warnings.length > 0 && (
            <ul className={styles.warnings}>
              {target.warnings.map(warning => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}

          {rows.length > 0 && (
            <>
              {visibleRows.length > 0 && (
                <ul className={styles.list} aria-label="Partidos de la fecha">
                  {visibleRows.map(renderRow)}
                </ul>
              )}

              {foldedRows.length > 0 && (
                <details className={styles.unchanged}>
                  <summary>{foldedRows.length} sin cambios</summary>
                  <ul className={styles.list} aria-label="Partidos sin cambios">
                    {foldedRows.map(renderRow)}
                  </ul>
                </details>
              )}

              {repeated && (
                <p className={styles.error} role="alert">
                  Hay números de partido repetidos
                </p>
              )}

              {(ready > 0 || rows.some(row => row.kind === 'unresolved')) && (
                <div className={styles.saveBar}>
                  <Button
                    variant="success"
                    size="lg"
                    onClick={handleConfirm}
                    disabled={saving || ready === 0 || repeated}
                    fullWidth
                  >
                    {saving ? 'Cargando fecha...' : `Confirmar carga (${ready})`}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </section>
  )
}
