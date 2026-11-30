import React from 'react'
import UserBadge from '../UserBadge'
import ThemeToggle from '../../Common/ThemeToggle'
import styles from './NavHeader.module.css'
import Sidebar from '../Sidebar'
import { useTournament } from '../../../contexts/TournamentContext'
import { getTournamentConfig } from '../../../config/tournaments.config'
import type { Profile } from '../../../types/domain'

function NavHeader({
  profile,
  onNavigate,
  signOut,
}: {
  profile?: Profile | null
  onNavigate?: (viewType: string) => void
  signOut?: () => void | Promise<unknown>
}) {
  const { activeTournament, isReadOnly } = useTournament()
  const tournamentConfig = getTournamentConfig(activeTournament?.slug)
  const prodeName = tournamentConfig?.prodeName || 'Prode Chiqui Tapia'

  return (
    <header className={styles.prodeHeader}>
      <div className={styles.headerLeft}>
        <div className={styles.logoContainer}>
          {/* El nombre del prode ya está escrito al lado: alt vacío para no anunciarlo dos veces. */}
          <img src="/favicon.svg" alt="" width={32} height={32} />
        </div>
        <div className={styles.brandInfo}>
          <h1>{prodeName}</h1>
          <div className={styles.badges}>
            <UserBadge username={profile?.username} />
            {isReadOnly && <span className={styles.finishedBadge}>🏁 Finalizado</span>}
          </div>
        </div>
      </div>

      <div className={styles.headerRight}>
        <ThemeToggle />
        <Sidebar onNavigate={onNavigate} onSignOut={signOut} />
      </div>
    </header>
  )
}

export default React.memo(NavHeader)
