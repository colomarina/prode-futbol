import { describe, expect, it } from 'vitest'
import quarterfinals from './fixtures/scoreboard-20261129.json'
import regular from './fixtures/scoreboard-20261017.json'
import { parseScoreboard } from './parse'

describe('parseScoreboard', () => {
  it('lee los partidos de cuartos con local y visitante por homeAway', () => {
    const { events } = parseScoreboard(quarterfinals)
    expect(events).toHaveLength(2)
    const rosario = events.find(event => event.id === '401936373')
    expect(rosario).toEqual({
      id: '401936373',
      date: '2026-11-29T20:00Z',
      status: 'scheduled',
      seasonSlug: 'clausura---quarterfinals',
      home: { id: '17', name: 'Rosario Central' },
      away: { id: '10060', name: 'Barracas Central' },
    })
  })

  it('devuelve el calendario como días YYYYMMDD', () => {
    const { calendar } = parseScoreboard(quarterfinals)
    expect(calendar).toContain('20261129')
    expect(calendar.every(day => /^\d{8}$/.test(day))).toBe(true)
  })

  it('marca como terminados los partidos jugados', () => {
    const { events } = parseScoreboard(regular)
    expect(events.length).toBeGreaterThan(0)
    expect(events.every(event => event.status === 'finished')).toBe(true)
    expect(events[0].seasonSlug).toBe('torneo-clausura')
  })

  it('traduce el estado por completed y state, no por el nombre', () => {
    const event = quarterfinals.events[0]
    const withStatus = (type: Record<string, unknown>) => ({
      ...quarterfinals,
      events: [{ ...event, status: { type } }],
    })
    const statusOf = (type: Record<string, unknown>) =>
      parseScoreboard(withStatus(type)).events[0].status
    expect(statusOf({ name: 'STATUS_POSTPONED', state: 'post', completed: false })).toBe(
      'postponed'
    )
    expect(statusOf({ name: 'STATUS_FINAL_PEN', state: 'post', completed: true })).toBe('finished')
    expect(statusOf({ name: 'STATUS_FINAL_AET', state: 'post', completed: true })).toBe('finished')
    expect(statusOf({ name: 'STATUS_SCHEDULED', state: 'pre', completed: false })).toBe('scheduled')
    expect(statusOf({ name: 'STATUS_FIRST_HALF', state: 'in', completed: false })).toBe('other')
    expect(statusOf({ name: 'STATUS_CANCELED', state: 'post', completed: false })).toBe('other')
  })

  it('sin eventos devuelve listas vacías', () => {
    expect(parseScoreboard({})).toEqual({ events: [], calendar: [] })
    expect(parseScoreboard(null)).toEqual({ events: [], calendar: [] })
  })
})
