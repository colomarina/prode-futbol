/**
 * Filas completas para los tests.
 *
 * Un fixture escrito a mano suele tener solo las columnas que el test mira, y con
 * los tests en TypeScript eso no compila: a `{ id, match_date }` le faltan quince
 * columnas para ser un `Match`. Cada factory arma la fila entera con valores
 * válidos y neutros, y el test pisa solo lo que le importa:
 *
 *   makeMatch({ round_number: 3, is_finished: true })
 *
 * Los defaults no tienen que significar nada para ningún test: si un test depende
 * de un valor, lo escribe. Por eso las fechas son fijas (no `new Date()`) y los
 * ids siguen un contador, para que dos filas armadas sin id no choquen.
 */
import type {
  Match,
  MatchWithTeams,
  Prediction,
  Profile,
  Round,
  TeamSummary,
  Tournament,
} from '../types/domain'
import type { AnalyzedPrediction, StatsMatch, StatsPrediction } from '../utils/stats/types'

let secuencia = 0
const nextId = (prefijo: string) => `${prefijo}-${++secuencia}`

const FECHA = '2026-01-01T00:00:00Z'

export const makeTournament = (overrides: Partial<Tournament> = {}): Tournament => ({
  id: nextId('tournament'),
  name: 'Torneo de prueba',
  slug: 'torneo-de-prueba',
  season: null,
  status: 'active',
  type: null,
  created_at: FECHA,
  updated_at: FECHA,
  ...overrides,
})

export const makeRound = (overrides: Partial<Round> = {}): Round => ({
  id: nextId('round'),
  tournament_id: 'tournament-1',
  round_number: 1,
  name: null,
  status: null,
  opens_at: null,
  closes_at: null,
  created_at: FECHA,
  updated_at: FECHA,
  ...overrides,
})

export const makeMatch = (overrides: Partial<Match> = {}): Match => ({
  id: nextId('match'),
  tournament_id: 'tournament-1',
  round_number: 1,
  match_number: 1,
  match_date: FECHA,
  home_team_id: 'home',
  away_team_id: 'away',
  home_score: null,
  away_score: null,
  is_finished: false,
  is_playoff: false,
  playoff_stage: null,
  qualifier_team_id: null,
  group_label: null,
  external_id: null,
  created_at: FECHA,
  ...overrides,
})

/** El equipo como viene embebido en un partido. */
export const makeTeam = (overrides: Partial<TeamSummary> = {}): TeamSummary => {
  const id = overrides.id ?? nextId('team')
  return { id, name: id, slug: id, logo_url: '', ...overrides }
}

/**
 * Un partido con sus equipos embebidos. Si no se pasan, los equipos salen de
 * `home_team_id` y `away_team_id`, así los dos lados quedan coherentes.
 */
export const makeMatchWithTeams = (overrides: Partial<MatchWithTeams> = {}): MatchWithTeams => {
  const match = makeMatch(overrides)
  return {
    ...match,
    home_team: makeTeam({ id: match.home_team_id }),
    away_team: makeTeam({ id: match.away_team_id }),
    qualifier_team: null,
    ...overrides,
  }
}

export const makePrediction = (overrides: Partial<Prediction> = {}): Prediction => ({
  id: nextId('prediction'),
  user_id: 'user-1',
  match_id: 'match-1',
  home_prediction: 0,
  away_prediction: 0,
  points: null,
  qualifier_prediction_id: null,
  created_at: FECHA,
  updated_at: FECHA,
  ...overrides,
})

export const makeProfile = (overrides: Partial<Profile> = {}): Profile => ({
  id: nextId('user'),
  username: 'jugador',
  full_name: null,
  avatar_url: null,
  role: 'user',
  created_at: FECHA,
  ...overrides,
})

/**
 * Un partido terminado con el pronóstico del usuario: la entrada de todos los
 * cálculos de `utils/stats`. El default es un 1-0 pronosticado 0-0, o sea un error
 * sin puntos; cada test pisa lo que mide.
 */
export const makeAnalyzed = ({
  match = {},
  prediction = {},
}: {
  match?: Partial<StatsMatch>
  prediction?: Partial<StatsPrediction>
} = {}): AnalyzedPrediction => {
  const id = match.id ?? nextId('match')
  return {
    match: {
      id,
      round_number: 1,
      match_date: FECHA,
      home_score: 1,
      away_score: 0,
      is_finished: true,
      home_team: null,
      away_team: null,
      ...match,
    },
    prediction: {
      match_id: id,
      home_prediction: 0,
      away_prediction: 0,
      points: 0,
      ...prediction,
    },
  }
}
