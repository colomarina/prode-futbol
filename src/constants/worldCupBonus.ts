import type { ArgentinaStage, Uuid, WorldCupPrediction } from '../types/domain'

/** Las preguntas que se responden eligiendo una selección. */
type TeamKey =
  | 'champion_team_id'
  | 'runner_up_team_id'
  | 'third_place_team_id'
  | 'least_goals_conceded_team_id'
  | 'revelation_team_id'
  | 'most_cards_team_id'
  | 'best_debutant_team_id'

/** Las preguntas de texto libre. */
type TextKey = 'top_scorer_text' | 'best_player_text' | 'best_goalkeeper_text' | 'most_assists_text'

/**
 * Las 14 respuestas tal como las maneja el formulario. Sin responder es `''`, salvo
 * el hat-trick, que es `null` porque `false` es una respuesta.
 *
 * Sirve para las dos pantallas: el pronóstico de un usuario y los resultados
 * oficiales que carga el admin, que tienen las mismas columnas.
 */
export type WorldCupBonusValues = Record<TeamKey, Uuid | ''> &
  Record<TextKey, string> & {
    will_there_be_hat_trick: boolean | null
    argentina_stage: ArgentinaStage | ''
    final_goals: number | ''
  }

export type WorldCupBonusKey = keyof WorldCupBonusValues

/**
 * Una pregunta. Es una unión discriminada por `type` para que, adentro de
 * `question.type === 'text'`, `values[question.key]` ya sea un `string`: cada
 * tipo de pregunta va con su control y con su tipo de valor.
 */
export type WorldCupBonusQuestion = { label: string; points: number } & (
  | { key: TeamKey; type: 'team' }
  | { key: TextKey; type: 'text' }
  | { key: 'will_there_be_hat_trick'; type: 'boolean' }
  | { key: 'argentina_stage'; type: 'stage' }
  | { key: 'final_goals'; type: 'number' }
)

export const WORLD_CUP_BONUS_QUESTIONS: WorldCupBonusQuestion[] = [
  { key: 'champion_team_id', label: 'Campeon del Mundial', points: 8, type: 'team' },
  { key: 'runner_up_team_id', label: 'Subcampeon', points: 5, type: 'team' },
  { key: 'third_place_team_id', label: 'Tercer puesto', points: 3, type: 'team' },
  { key: 'top_scorer_text', label: 'Maximo goleador', points: 5, type: 'text' },
  { key: 'best_player_text', label: 'Mejor jugador del torneo', points: 4, type: 'text' },
  { key: 'best_goalkeeper_text', label: 'Mejor arquero', points: 4, type: 'text' },
  {
    key: 'least_goals_conceded_team_id',
    label: 'Seleccion con menos goles recibidos',
    points: 3,
    type: 'team',
  },
  { key: 'revelation_team_id', label: 'Equipo revelacion', points: 3, type: 'team' },
  { key: 'most_assists_text', label: 'Jugador con mas asistencias', points: 3, type: 'text' },
  { key: 'most_cards_team_id', label: 'Seleccion con mas tarjetas', points: 2, type: 'team' },
  {
    key: 'will_there_be_hat_trick',
    label: 'Habra algun hat-trick en el torneo?',
    points: 2,
    type: 'boolean',
  },
  {
    key: 'argentina_stage',
    label: 'Hasta que instancia llega Argentina?',
    points: 4,
    type: 'stage',
  },
  { key: 'final_goals', label: 'Cuantos goles tendra la final?', points: 2, type: 'number' },
  {
    key: 'best_debutant_team_id',
    label: 'Que seleccion debutante llegara mas lejos?',
    points: 2,
    type: 'team',
  },
]

export const ARGENTINA_STAGE_OPTIONS: { id: ArgentinaStage; label: string }[] = [
  { id: 'fase_de_grupos', label: 'Fase de grupos' },
  { id: 'dieciseisavos', label: 'Dieciseisavos' },
  { id: 'octavos', label: 'Octavos' },
  { id: 'cuartos', label: 'Cuartos' },
  { id: 'semifinal', label: 'Semifinal' },
  { id: 'tercer_puesto', label: 'Tercer puesto' },
  { id: 'subcampeon', label: 'Subcampeon' },
  { id: 'campeon', label: 'Campeon' },
]

export const HAT_TRICK_OPTIONS = [
  { id: true, label: 'Si' },
  { id: false, label: 'No' },
]

export const FINAL_GOALS_OPTIONS = Array.from({ length: 11 }, (_, goals) => ({
  id: goals,
  label: `${goals} gol${goals === 1 ? '' : 'es'}`,
}))

export const DEBUTANT_TEAM_SLUGS = ['cabo-verde', 'curazao', 'jordania', 'uzbekistan']

export const WORLD_CUP_BONUS_MAX_POINTS = 50

/** La columna es `text` con CHECK: el tipo generado es `string`. */
const isArgentinaStage = (value: string | null): value is ArgentinaStage =>
  ARGENTINA_STAGE_OPTIONS.some(option => option.id === value)

/**
 * Lleva una fila guardada (pronóstico o resultados oficiales, o nada) a los valores
 * del formulario. Estaba copiada igual en `WorldCupPredictions` y en
 * `AdminWorldCupBonus`.
 */
export const toBonusValues = (
  source: Pick<WorldCupPrediction, WorldCupBonusKey> | null | undefined
): WorldCupBonusValues => ({
  champion_team_id: source?.champion_team_id || '',
  runner_up_team_id: source?.runner_up_team_id || '',
  third_place_team_id: source?.third_place_team_id || '',
  top_scorer_text: source?.top_scorer_text || '',
  best_player_text: source?.best_player_text || '',
  best_goalkeeper_text: source?.best_goalkeeper_text || '',
  least_goals_conceded_team_id: source?.least_goals_conceded_team_id || '',
  revelation_team_id: source?.revelation_team_id || '',
  most_assists_text: source?.most_assists_text || '',
  most_cards_team_id: source?.most_cards_team_id || '',
  will_there_be_hat_trick: source?.will_there_be_hat_trick ?? null,
  argentina_stage: source && isArgentinaStage(source.argentina_stage) ? source.argentina_stage : '',
  final_goals: source?.final_goals ?? '',
  best_debutant_team_id: source?.best_debutant_team_id || '',
})

const TEAM_COUNTRY_CODE_BY_SLUG: Record<string, string> = {
  mexico: 'mx',
  sudafrica: 'za',
  'corea-del-sur': 'kr',
  'republica-checa': 'cz',
  canada: 'ca',
  'bosnia-y-herzegovina': 'ba',
  catar: 'qa',
  suiza: 'ch',
  brasil: 'br',
  marruecos: 'ma',
  haiti: 'ht',
  escocia: 'gb',
  'estados-unidos': 'us',
  paraguay: 'py',
  australia: 'au',
  turquia: 'tr',
  alemania: 'de',
  curazao: 'cw',
  'costa-de-marfil': 'ci',
  ecuador: 'ec',
  'paises-bajos': 'nl',
  japon: 'jp',
  suecia: 'se',
  tunez: 'tn',
  belgica: 'be',
  egipto: 'eg',
  iran: 'ir',
  'nueva-zelanda': 'nz',
  espana: 'es',
  'cabo-verde': 'cv',
  'arabia-saudi': 'sa',
  uruguay: 'uy',
  francia: 'fr',
  senegal: 'sn',
  irak: 'iq',
  noruega: 'no',
  argentina: 'ar',
  argelia: 'dz',
  austria: 'at',
  jordania: 'jo',
  portugal: 'pt',
  'rd-congo': 'cd',
  uzbekistan: 'uz',
  colombia: 'co',
  inglaterra: 'gb',
  croacia: 'hr',
  ghana: 'gh',
  panama: 'pa',
}

export const getTeamCountryCode = (slug: string | null | undefined) =>
  (slug && TEAM_COUNTRY_CODE_BY_SLUG[slug]) || null

export const getTeamFlagImageUrl = (slug: string | null | undefined) => {
  const code = getTeamCountryCode(slug)
  if (!code) return null
  return `https://flagcdn.com/w40/${code}.png`
}
