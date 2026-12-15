import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchScoreboard } from './espn'
import { queryKeys } from './queryKeys'

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer/arg.1/scoreboard'

const stubFetch = (response: unknown) => {
  const fetchMock = vi.fn().mockResolvedValue(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchScoreboard', () => {
  it('sin día pide el scoreboard de la liga', async () => {
    const fetchMock = stubFetch({ ok: true, json: async () => ({ events: [] }) })
    await expect(fetchScoreboard('arg.1')).resolves.toEqual({ events: [] })
    expect(fetchMock).toHaveBeenCalledWith(BASE)
  })

  it('con día lo pasa en dates', async () => {
    const fetchMock = stubFetch({ ok: true, json: async () => ({}) })
    await fetchScoreboard('arg.1', '20261129')
    expect(fetchMock).toHaveBeenCalledWith(`${BASE}?dates=20261129`)
  })

  it('una respuesta con error rechaza con el status', async () => {
    stubFetch({ ok: false, status: 400, json: async () => ({}) })
    await expect(fetchScoreboard('arg.1', '20261129')).rejects.toThrow('ESPN respondió 400')
  })
})

describe('queryKeys de la importación', () => {
  it('la vista previa es del torneo y los equipos no', () => {
    expect(queryKeys.espnPreview('t1')).toEqual(['t1', 'espn', 'preview'])
    expect(queryKeys.teams()).toEqual([null, 'teams'])
  })
})
