import { resolvePredictedQualifierTeam } from '../../../utils/teams'
import type { MatchWithTeams, Prediction } from '../../../types/domain'
import type { PredictionsUser } from '../../../hooks/useAllPredictions'
import styles from './UserPredictionRow.module.css'

interface UserPredictionRowProps {
  user: PredictionsUser
  prediction: Prediction
  isFinished?: boolean | null
  match?: MatchWithTeams | null
}

const UserPredictionRow = ({ user, prediction, isFinished, match }: UserPredictionRowProps) => {
  const showPlayoffColumn = Boolean(match?.is_playoff)
  const qualifierPredictionTeam = resolvePredictedQualifierTeam(prediction, match)
  // Sin puntos todavía (el trigger no corrió) cuenta como 0, igual que antes con `null > 0`.
  const points = prediction.points ?? 0

  return (
    <div className={`${styles.row} ${showPlayoffColumn ? styles.playoff : ''}`}>
      <div className={styles.user}>
        <div className={styles.username}>{user.username}</div>
        <div className={styles.fullName}>@{user.full_name}</div>
      </div>

      <div className={styles.main}>
        {prediction && (
          <>
            <div className={styles.etiqueta}>Pronóstico</div>
            <div className={styles.marcador}>
              {prediction.home_prediction} - {prediction.away_prediction}
            </div>
          </>
        )}
      </div>

      {showPlayoffColumn && (
        <div className={styles.qualifier}>
          <div className={styles.etiqueta}>Clasifica</div>
          {qualifierPredictionTeam ? (
            <div className={styles.chip}>
              {qualifierPredictionTeam.logo_url && (
                <img
                  src={qualifierPredictionTeam.logo_url}
                  alt=""
                  loading="lazy"
                  className={styles.chipLogo}
                />
              )}
              <span className={styles.chipNombre}>{qualifierPredictionTeam.name}</span>
            </div>
          ) : (
            <div className={styles.vacio}>-</div>
          )}
        </div>
      )}

      <div className={styles.score}>
        {isFinished && (
          <div className={`${styles.puntos} ${points > 0 ? styles.acerto : styles.fallo}`}>
            {points > 0 ? '✅' : '❌'} {points} pts
          </div>
        )}
      </div>
    </div>
  )
}

export default UserPredictionRow
