import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import RoundManager from './index'
import { makeMatch, makeRound } from '../../test/factories'
import type { MatchMeta, Round, Tournament } from '../../types/domain'

let activeRound: Round | null = null
let matchesMeta: MatchMeta[] = []
let tournament: Pick<Tournament, 'id'> & Partial<Tournament> = { id: 't1' }
let importMounts = 0

vi.mock('../../contexts/TournamentContext', () => ({
  useTournament: () => ({ activeTournament: tournament, isReadOnly: false }),
}))

function FakeImport() {
  useEffect(() => {
    importMounts++
  }, [])
  return <div>Importador de ESPN</div>
}

vi.mock('./EspnImport', () => ({
  default: FakeImport,
}))

vi.mock('../../hooks/useRounds', () => ({
  useRounds: () => ({ rounds: [], activeRound, loading: false, error: null }),
}))

vi.mock('../../hooks/useMatchesMeta', () => ({
  useMatchesMeta: () => ({ matchesMeta, loading: false, error: null }),
}))

vi.mock('../../hooks/useRoundProgress', () => ({
  useRoundProgress: () => ({ progress: [], loading: false, error: null }),
}))

vi.mock('../../hooks/useMatches', () => ({
  useMatches: () => ({ matches: [], loading: false }),
}))

const CUARTOS = makeRound({ id: 'r18', round_number: 18, name: 'Cuartos de Final' })
const partido = (id: string, is_finished: boolean) =>
  makeMatch({ id, round_number: 18, is_finished, is_playoff: true })

describe('RoundManager', () => {
  beforeEach(() => {
    activeRound = null
    matchesMeta = []
    tournament = { id: 't1' }
    importMounts = 0
  })

  it('sin fecha en juego muestra un aviso en vez de la tarjeta', () => {
    render(<RoundManager />)

    expect(screen.getByText('No hay una fecha en juego')).toBeInTheDocument()
  })

  it('con todos los partidos de la fecha terminados muestra el aviso', () => {
    activeRound = CUARTOS
    matchesMeta = ['a', 'b', 'c', 'd'].map(id => partido(id, true))
    render(<RoundManager />)

    expect(screen.getByText('No hay una fecha en juego')).toBeInTheDocument()
  })

  it('con un partido sin resultado la fecha sigue en juego', () => {
    activeRound = CUARTOS
    matchesMeta = [partido('a', true), partido('b', true), partido('c', true), partido('d', false)]
    render(<RoundManager />)

    expect(screen.getByText('Cuartos de Final')).toBeInTheDocument()
    expect(screen.queryByText('No hay una fecha en juego')).toBeNull()
  })

  it('sin fuente de ESPN no muestra el importador', () => {
    render(<RoundManager />)

    expect(screen.queryByText('Importador de ESPN')).toBeNull()
  })

  it('con fuente de ESPN y sin fecha en juego, el importador reemplaza el aviso', () => {
    tournament = { id: 't1', slug: 'test-sandbox' }
    render(<RoundManager />)

    expect(screen.getByText('Importador de ESPN')).toBeInTheDocument()
    expect(screen.queryByText('No hay una fecha en juego')).toBeNull()
  })

  it('con fecha en juego, el importador va arriba de la tarjeta', () => {
    tournament = { id: 't1', slug: 'test-sandbox' }
    activeRound = CUARTOS
    matchesMeta = [partido('a', false)]
    render(<RoundManager />)

    expect(screen.getByText('Importador de ESPN')).toBeInTheDocument()
    expect(screen.getByText('Cuartos de Final')).toBeInTheDocument()
  })

  it('al cargar una fecha el importador no se vuelve a montar', () => {
    tournament = { id: 't1', slug: 'test-sandbox' }
    const { rerender } = render(<RoundManager />)
    activeRound = CUARTOS
    matchesMeta = [partido('a', false)]
    rerender(<RoundManager />)

    expect(screen.getByText('Cuartos de Final')).toBeInTheDocument()
    expect(importMounts).toBe(1)
  })
})
