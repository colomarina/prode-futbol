/**
 * La forma completa del objeto de estadísticas, con todo en cero: es lo que se
 * muestra cuando no hay nada que mostrar.
 *
 * La anotación `TournamentStats` es la que ata las dos puntas: si `types.ts` gana
 * un campo, este literal deja de compilar hasta que se lo agregue.
 */
import type { TournamentStats } from './types'

export const emptyStats: TournamentStats = {
  metrics: {
    totalPoints: 0,
    hitPercentage: 0,
    avgPerRound: 0,
    currentPosition: null,
    totalParticipants: 0,
  },
  evolutionByRound: [],
  positionByRound: [],
  streaks: {
    longestPointStreak: 0,
    longestPlenoStreak: 0,
    longestTop3Streak: 0,
    longestTop10Streak: 0,
  },
  bestRound: {
    roundNumber: null,
    points: 0,
  },
  worstRound: {
    roundNumber: null,
    points: 0,
  },
  accuracyBreakdown: {
    exactScores: 0,
    winnerHits: 0,
    bonusGoals: 0,
    totalAnalyzed: 0,
    goalDiffCorrect: 0,
    winnerOnly: 0,
    errors: 0,
  },
  additionalStats: {
    totalPredictions: 0,
    avgPointsPerMatch: 0,
    finishedMatches: 0,
  },
  teamStats: {
    favoriteTeam: null,
    bestReadTeam: null,
    worstReadTeam: null,
  },
  personalRecords: {
    bestMatch: null,
    mostPreciseRound: null,
  },
  history: {
    roundsWon: 0,
    podiums: 0,
    bestPosition: null,
    bestPositionRound: null,
    roundsImproved: 0,
  },
}
