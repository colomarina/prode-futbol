import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createSupabaseMock, type MockResult, type SupabaseMock } from '../test/supabaseMock'
import { makeMatch, makeTeam } from '../test/factories'
import { definido } from '../test/assert'
import type { Tournament } from '../types/domain'
import { createQueryWrapper } from '../test/queryWrapper'
import quarterfinals from '../utils/espnImport/fixtures/scoreboard-20261129.json'

const NOW = new Date('2026-11-28T12:00:00.000Z')
type Torneo = Pick<Tournament, 'id' | 'slug'>

const SANDBOX: Torneo = { id: 't1', slug: 'test-sandbox' }

let mock: SupabaseMock

vi.mock('../lib/supabase', () => ({
  get supabase() {
    return mock.supabase
  },
}))

const octavo = (n: number, home: string, away: string) =>
  makeMatch({
    id: `o${n}`,
    round_number: 17,
    match_number: n,
    match_date: '2026-11-22T20:00:00Z',
    is_finished: true,
    is_playoff: true,
    external_id: null,
    home_team_id: home,
    away_team_id: away,
    home_score: 1,
    away_score: 0,
    qualifier_team_id: null,
  })

const OCTAVOS = [
  octavo(1, 'ins', 'x1'),
  octavo(2, 'riv', 'x2'),
  octavo(3, 'vel', 'x3'),
  octavo(4, 'ind', 'x4'),
  octavo(5, 'ros', 'x5'),
  octavo(6, 'bar', 'x6'),
  octavo(7, 'boc', 'x7'),
  octavo(8, 'gim', 'x8'),
]

const ALIASES = [
  { external_id: '17', team_id: 'ros' },
  { external_id: '10060', team_id: 'bar' },
  { external_id: '5', team_id: 'boc' },
  { external_id: '9', team_id: 'gim' },
]

const createWrapper = createQueryWrapper

const setup = async (rpcResults: Record<string, MockResult> = {}) => {
  mock = createSupabaseMock(
    {
      matches: { data: OCTAVOS, error: null },
      team_external_ids: { data: ALIASES, error: null },
      teams: { data: [], error: null },
    },
    rpcResults
  )
  const { wrapper } = createWrapper()
  const { useEspnImport } = await import('./useEspnImport')
  return renderHook(({ tournament }: { tournament: Torneo | null }) => useEspnImport(tournament), {
    wrapper,
    initialProps: { tournament: SANDBOX as Torneo | null },
  })
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useEspnImport', () => {
  it('no está disponible para un torneo sin fuente de ESPN', async () => {
    const { result, rerender } = await setup()
    expect(result.current.available).toBe(true)
    rerender({ tournament: { id: 't2', slug: 'mundial-2026' } })
    expect(result.current.available).toBe(false)
    rerender({ tournament: null })
    expect(result.current.available).toBe(false)
  })

  it('no consulta nada hasta que se busca', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { result } = await setup()
    expect(result.current.rows).toEqual([])
    expect(result.current.loading).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('al buscar arma la vista previa de los cuartos', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => quarterfinals })
    vi.stubGlobal('fetch', fetchMock)
    const { result } = await setup()

    act(() => result.current.search())
    await waitFor(() => expect(result.current.rows).toHaveLength(2))

    expect(result.current.target?.roundNumber).toBe(18)
    expect(result.current.target?.roundName).toBe('Cuartos de Final')
    expect(result.current.rows.map(r => [r.kind, r.matchNumber])).toEqual([
      ['new', 3],
      ['new', 4],
    ])
    expect(mock.everyQueryFilteredBy('matches', 'tournament_id')).toBe(true)
    expect(fetchMock.mock.calls[0][0]).toMatch(/scoreboard$/)
    expect(fetchMock.mock.calls.slice(1).every(([url]) => /dates=\d{8}$/.test(url))).toBe(true)
  })

  it('con un número de fecha arma esa, y la próxima búsqueda vuelve a deducirla', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => quarterfinals }))
    const { result } = await setup()

    act(() => result.current.search(19))
    await waitFor(() => expect(result.current.target?.roundNumber).toBe(19))
    expect(result.current.lastRound).toBe(17)

    act(() => result.current.search())
    await waitFor(() => expect(result.current.target?.roundNumber).toBe(18))
  })

  it('al salir de la pantalla se olvida la vista previa', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => quarterfinals }))
    mock = createSupabaseMock({
      matches: { data: OCTAVOS, error: null },
      team_external_ids: { data: ALIASES, error: null },
    })
    const { wrapper, queryClient } = createWrapper()
    const { useEspnImport } = await import('./useEspnImport')
    const first = renderHook(() => useEspnImport(SANDBOX), { wrapper })

    act(() => first.result.current.search())
    await waitFor(() => expect(first.result.current.rows).toHaveLength(2))
    first.unmount()

    expect(queryClient.getQueryData(['t1', 'espn', 'preview'])).toBeUndefined()
    const second = renderHook(() => useEspnImport(SANDBOX), { wrapper })
    expect(second.result.current.rows).toEqual([])
  })

  it('si ESPN falla, lo dice', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    const { result } = await setup()

    act(() => result.current.search())
    await waitFor(() => expect(result.current.error).not.toBeNull())

    expect(result.current.error?.message).toBe('ESPN respondió 500')
    expect(result.current.rows).toEqual([])
  })

  it('confirmar llama a la RPC con la fecha y los partidos', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => quarterfinals }))
    const summary = { inserted: 2, updated: 0, skipped: [] }
    const { result } = await setup({ admin_sync_round: { data: summary, error: null } })

    act(() => result.current.search())
    await waitFor(() => expect(result.current.rows).toHaveLength(2))

    let response: Awaited<ReturnType<typeof result.current.confirm>> | undefined
    await act(async () => {
      response = await result.current.confirm({}, {})
    })

    expect(response).toEqual({ data: summary, error: null })
    const [name, args] = definido(mock.supabase.rpc.mock.calls.at(-1), 'la llamada a la RPC')
    expect(name).toBe('admin_sync_round')
    expect(args).toMatchObject({
      p_tournament_id: 't1',
      p_round_number: 18,
      p_round_name: 'Cuartos de Final',
      p_aliases: [],
    })
    expect(args).toMatchObject({ p_matches: [{ match_number: 3 }, { match_number: 4 }] })
  })

  it('un error de la RPC vuelve en el contrato', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => quarterfinals }))
    const { result } = await setup({
      admin_sync_round: { data: null, error: { message: 'Solo admin' } },
    })

    act(() => result.current.search())
    await waitFor(() => expect(result.current.rows).toHaveLength(2))

    let response: Awaited<ReturnType<typeof result.current.confirm>> | undefined
    await act(async () => {
      response = await result.current.confirm({}, {})
    })
    expect(definido(response).data).toBeNull()
    expect(definido(response).error?.message).toBe('Solo admin')
  })

  it('ofrece primero los equipos del torneo y después el resto', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => quarterfinals }))
    const team = (id: string, name: string) => makeTeam({ id, name, slug: id })
    mock = createSupabaseMock({
      matches: { data: [octavo(1, 'boc', 'gim'), octavo(2, 'riv', 'ind')], error: null },
      team_external_ids: { data: ALIASES, error: null },
      teams: {
        data: [
          team('ale', 'Alemania'),
          team('boc', 'Boca Juniors'),
          team('gim', 'Gimnasia y Esgrima La Plata'),
          team('ind', 'Independiente'),
          team('riv', 'River Plate'),
        ],
        error: null,
      },
    })
    const { wrapper } = createWrapper()
    const { useEspnImport } = await import('./useEspnImport')
    const { result } = renderHook(() => useEspnImport(SANDBOX), { wrapper })

    act(() => result.current.search())
    await waitFor(() => expect(result.current.target).not.toBeNull())
    expect(result.current.teamOptions.map(t => t.id)).toEqual(['boc', 'gim', 'ind', 'riv', 'ale'])
  })

  it('en un torneo sin partidos ofrece todos los equipos', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => quarterfinals }))
    const team = (id: string, name: string) => makeTeam({ id, name, slug: id })
    mock = createSupabaseMock({
      matches: { data: [], error: null },
      team_external_ids: { data: ALIASES, error: null },
      teams: { data: [team('ale', 'Alemania'), team('boc', 'Boca Juniors')], error: null },
    })
    const { wrapper } = createWrapper()
    const { useEspnImport } = await import('./useEspnImport')
    const { result } = renderHook(() => useEspnImport(SANDBOX), { wrapper })

    act(() => result.current.search())
    await waitFor(() => expect(result.current.target).not.toBeNull())
    expect(result.current.teamOptions.map(t => t.id)).toEqual(['ale', 'boc'])
  })
})
