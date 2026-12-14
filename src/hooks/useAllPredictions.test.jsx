import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createSupabaseMock } from '../test/supabaseMock'

let mock

vi.mock('../lib/supabase', () => ({
  get supabase() {
    return mock.supabase
  },
}))

vi.mock('../contexts/TournamentContext', () => ({
  useTournament: () => ({ activeTournament: { id: 't1', slug: 'test' } }),
}))

const AYER = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()

const RONDA = { id: 'r1', round_number: 1, name: 'Fecha 1', tournament_id: 't1' }
const PARTIDO = {
  id: 'm1',
  round_number: 1,
  match_number: 1,
  match_date: AYER,
  is_finished: true,
  is_playoff: false,
  tournament_id: 't1',
}
const PERFIL = { id: 'u1', username: 'colo', full_name: 'Colo' }
const PRONOSTICO = {
  id: 'p1',
  match_id: 'm1',
  user_id: 'u1',
  home_prediction: 1,
  away_prediction: 0,
}

const ok = data => ({ data, error: null })
const falla = { data: null, error: { message: 'boom' } }

const tablas = (overrides = {}) => ({
  rounds: ok([RONDA]),
  matches: ok([PARTIDO]),
  profiles: ok([PERFIL]),
  predictions: ok([PRONOSTICO]),
  ...overrides,
})

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
  const wrapper = ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )

  return wrapper
}

const cargarHook = async () => (await import('./useAllPredictions')).useAllPredictions

beforeEach(() => {
  vi.resetModules()
})

describe('useAllPredictions', () => {
  it('sin fallas no devuelve error y trae los pronósticos del partido elegido', async () => {
    mock = createSupabaseMock(tablas())
    const useAllPredictions = await cargarHook()

    const { result } = renderHook(() => useAllPredictions({ initialRound: 1 }), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.matches).toHaveLength(1))
    act(() => result.current.setSelectedMatchId('m1'))

    await waitFor(() => expect(result.current.matchPredictions).toHaveProperty('u1'))
    expect(result.current.error).toBeNull()
  })

  it('si fallan los pronósticos del partido devuelve error en vez de una lista vacía', async () => {
    // Era el bug: "Ver pronósticos" mostraba el partido sin ningún pronóstico, como si
    // nadie hubiera jugado.
    mock = createSupabaseMock(tablas({ predictions: falla }))
    const useAllPredictions = await cargarHook()

    const { result } = renderHook(() => useAllPredictions({ initialRound: 1 }), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.matches).toHaveLength(1))
    act(() => result.current.setSelectedMatchId('m1'))

    await waitFor(() => expect(result.current.error).toBe('boom'))
  })

  it('si fallan los perfiles devuelve error, y reintentar vuelve a consultar solo eso', async () => {
    mock = createSupabaseMock(tablas({ profiles: falla }))
    const useAllPredictions = await cargarHook()

    const { result } = renderHook(() => useAllPredictions({ initialRound: 1 }), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.error).toBe('boom'))
    const perfilesAntes = mock.callsTo('profiles')
    const rondasAntes = mock.callsTo('rounds')

    act(() => result.current.retry())

    await waitFor(() => expect(mock.callsTo('profiles')).toBe(perfilesAntes + 1))
    expect(mock.callsTo('rounds')).toBe(rondasAntes)
  })

  it('si fallan las fechas devuelve error en vez de "no hay partidos para ver"', async () => {
    mock = createSupabaseMock(tablas({ rounds: falla }))
    const useAllPredictions = await cargarHook()

    const { result } = renderHook(() => useAllPredictions(), { wrapper: createWrapper() })

    await waitFor(() => expect(result.current.error).toBeTruthy())
    expect(result.current.availableRounds).toEqual([])
  })
})
