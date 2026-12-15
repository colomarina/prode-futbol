import MatchupLogos from '../../../Common/MatchupLogos'
import SelectDropdown from '../../../Common/SelectDropdown'
import Badge, { type BadgeTone } from '../../../Common/Badge'
import { formatMatchDateShort, formatMatchTime } from '../../../../utils/matchDate'
import { NOT_IN_BRACKET, type PreviewRow as Row } from '../../../../utils/espnImport/preview'
import type { EspnTeam } from '../../../../utils/espnImport/parse'
import { toArgentinaDay } from '../../../../utils/espnImport/stage'
import type { TeamSummary, Uuid } from '../../../../types/domain'
import styles from './PreviewRow.module.css'

type Side = 'home' | 'away'

const BADGES: Record<Row['kind'], { tone: BadgeTone; text: (row: Row) => string }> = {
  new: { tone: 'success', text: () => 'Nuevo' },
  reschedule: {
    tone: 'warning',
    text: row => `Cambia (antes ${formatPrevious(row)})`,
  },
  // `locked` sale de un partido encontrado, así que `previousDate` es el horario
  // de la base: el que está por empezar o ya empezó, y por eso no se mueve.
  locked: { tone: 'error', text: row => `Cerrado (cargado ${formatPrevious(row)})` },
  'no-time': { tone: 'neutral', text: () => 'Sin horario' },
  same: { tone: 'neutral', text: () => 'Sin cambios' },
  unresolved: { tone: 'warning', text: () => 'Elegí el equipo' },
}

const formatPrevious = (row: Row) => {
  const time = formatMatchTime(row.previousDate)
  if (!row.previousDate) return time
  const sameDay =
    toArgentinaDay(new Date(row.previousDate)) === toArgentinaDay(new Date(row.matchDate))
  return sameDay ? time : `${formatMatchDateShort(row.previousDate)} ${time}`
}

const asSummary = (espn: EspnTeam): TeamSummary => ({
  id: espn.id,
  name: espn.name,
  slug: espn.id,
  // Un equipo de ESPN sin alias todavía no tiene escudo nuestro. La columna es
  // NOT NULL, así que va vacío: `TeamDisplay` dibuja el escudo solo si hay texto.
  logo_url: '',
})

interface NumberOption {
  id: number
}

export default function PreviewRow({
  row,
  teams,
  teamOptions,
  chosen,
  onChoose,
  number,
  numberOptions,
  onNumber,
}: {
  row: Row
  teams: TeamSummary[]
  teamOptions: TeamSummary[]
  chosen: Record<string, Uuid>
  onChoose: (key: string, teamId: Uuid) => void
  number: number | null
  numberOptions: number
  onNumber: (value: number) => void
}) {
  const teamFor = (side: Side) => {
    const key = `${row.event.id}:${side}`
    const id = (side === 'home' ? row.homeTeamId : row.awayTeamId) ?? chosen[key]
    return teams.find(team => team.id === id) ?? asSummary(row.event[side])
  }
  const missing = (['home', 'away'] as Side[]).filter(side =>
    side === 'home' ? !row.homeTeamId : !row.awayTeamId
  )
  const completed =
    row.kind === 'unresolved' && missing.every(side => chosen[`${row.event.id}:${side}`])
  const badge = BADGES[completed ? 'new' : row.kind]
  const when =
    row.kind === 'no-time'
      ? '—'
      : `${formatMatchDateShort(row.matchDate)} ${formatMatchTime(row.matchDate)}`
  const numbers: NumberOption[] = Array.from({ length: numberOptions }, (_, i) => ({ id: i + 1 }))

  return (
    <li className={styles.card} data-kind={row.kind}>
      <span className={styles.matchup}>
        <MatchupLogos home={teamFor('home')} away={teamFor('away')} middle="vs" />
      </span>
      <span className={styles.status}>
        <span className={styles.when}>{when}</span>
        <Badge tone={badge.tone} size="sm">
          {badge.text(row)}
        </Badge>
      </span>

      {row.kind !== 'no-time' &&
        missing.map(side => (
          <div key={side} className={styles.control}>
            <SelectDropdown
              label={`Equipo para ${row.event[side].name}`}
              items={teamOptions}
              selectedId={chosen[`${row.event.id}:${side}`] ?? ''}
              onSelect={id => onChoose(`${row.event.id}:${side}`, id as Uuid)}
              placeholder="Elegí el equipo..."
              renderButton={team => <span>{team.name}</span>}
              renderOption={team => <span>{team.name}</span>}
            />
          </div>
        ))}

      {row.numberEditable && (
        <div className={styles.control}>
          <SelectDropdown<NumberOption, number>
            label={`Número de partido para ${row.event.home.name} vs ${row.event.away.name}`}
            items={numbers}
            selectedId={number ?? undefined}
            onSelect={onNumber}
            renderButton={option => <span>Partido {option.id}</span>}
            renderOption={option => <span>Partido {option.id}</span>}
          />
        </div>
      )}

      {row.warnings.map(warning => (
        <p
          key={warning}
          className={styles.extra}
          data-tone={warning === NOT_IN_BRACKET ? 'error' : 'warning'}
        >
          {warning}
        </p>
      ))}
    </li>
  )
}
