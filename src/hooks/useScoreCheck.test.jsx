import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createSupabaseMock } from '../test/supabaseMock'

const DIFERENCIA = {
  round_number: 19,
  user_id: 'u1',
  username: 'La Coloneta',
  stored_total: 0,
  expected_total: 2,
  wrong_predictions: 0,
}

let mock

vi.mock('../lib/supabase', () => ({
  get supabase() {
    return mock.supabase
  },
}))

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
  const wrapper = ({ children }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )

  return wrapper
}

const nombresLlamados = () => mock.supabase.rpc.mock.calls.map(([name]) => name)

const cargarHook = async () => (await import('./useScoreCheck')).useScoreCheck

beforeEach(() => {
  vi.resetModules()
})

describe('useScoreCheck', () => {
  it('no verifica hasta que se lo piden', async () => {
    mock = createSupabaseMock({}, { admin_verify_scores: { data: [DIFERENCIA], error: null } })
    const useScoreCheck = await cargarHook()

    const { result } = renderHook(() => useScoreCheck('t1'), { wrapper: createWrapper() })

    expect(result.current.checked).toBe(false)
    expect(mock.supabase.rpc).not.toHaveBeenCalled()
  })

  it('verifica con scope de torneo y devuelve las diferencias', async () => {
    mock = createSupabaseMock({}, { admin_verify_scores: { data: [DIFERENCIA], error: null } })
    const useScoreCheck = await cargarHook()

    const { result } = renderHook(() => useScoreCheck('t1'), { wrapper: createWrapper() })
    act(() => result.current.check())

    await waitFor(() => expect(result.current.checked).toBe(true))
    expect(mock.supabase.rpc).toHaveBeenCalledWith('admin_verify_scores', { p_tournament_id: 't1' })
    expect(result.current.differences).toEqual([DIFERENCIA])
  })

  it('sin diferencias, checked es true y la lista queda vacía', async () => {
    mock = createSupabaseMock({}, { admin_verify_scores: { data: [], error: null } })
    const useScoreCheck = await cargarHook()

    const { result } = renderHook(() => useScoreCheck('t1'), { wrapper: createWrapper() })
    act(() => result.current.check())

    await waitFor(() => expect(result.current.checked).toBe(true))
    expect(result.current.differences).toEqual([])
  })

  it('propaga el error de la verificación', async () => {
    mock = createSupabaseMock(
      {},
      { admin_verify_scores: { data: null, error: { message: 'Solo admin' } } }
    )
    const useScoreCheck = await cargarHook()

    const { result } = renderHook(() => useScoreCheck('t1'), { wrapper: createWrapper() })
    act(() => result.current.check())

    await waitFor(() => expect(result.current.error?.message).toBe('Solo admin'))
  })

  it('recalcula el torneo y vuelve a verificar', async () => {
    mock = createSupabaseMock(
      {},
      {
        admin_verify_scores: { data: [], error: null },
        admin_recalculate_scores: {
          data: { differences_found: 3, predictions_fixed: 0, differences_left: 0 },
          error: null,
        },
      }
    )
    const useScoreCheck = await cargarHook()

    const { result } = renderHook(() => useScoreCheck('t1'), { wrapper: createWrapper() })

    let respuesta
    await act(async () => {
      respuesta = await result.current.recalculate()
    })

    expect(respuesta).toEqual({
      data: { differences_found: 3, predictions_fixed: 0, differences_left: 0 },
      error: null,
    })
    expect(mock.supabase.rpc).toHaveBeenCalledWith('admin_recalculate_scores', {
      p_tournament_id: 't1',
    })
    await waitFor(() => expect(nombresLlamados()).toContain('admin_verify_scores'))
  })

  it('devuelve el error del recálculo en vez de tirarlo', async () => {
    mock = createSupabaseMock(
      {},
      { admin_recalculate_scores: { data: null, error: { message: 'Solo admin' } } }
    )
    const useScoreCheck = await cargarHook()

    const { result } = renderHook(() => useScoreCheck('t1'), { wrapper: createWrapper() })

    let respuesta
    await act(async () => {
      respuesta = await result.current.recalculate()
    })

    expect(respuesta.data).toBeNull()
    expect(respuesta.error.message).toBe('Solo admin')
  })
})
