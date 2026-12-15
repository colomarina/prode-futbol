import { describe, expect, it } from 'vitest'
import { getPhase, getRoundName, pickDays } from './stage'

describe('getPhase', () => {
  it('reconoce las etapas de playoff por el sufijo', () => {
    expect(getPhase('clausura---quarterfinals', 'clausura')).toEqual({
      kind: 'playoff',
      stage: 'cuartos',
    })
    expect(getPhase('clausura---round-of-16', 'clausura')).toEqual({
      kind: 'playoff',
      stage: 'octavos',
    })
    expect(getPhase('clausura---semifinals', 'clausura')).toEqual({
      kind: 'playoff',
      stage: 'semifinal',
    })
    expect(getPhase('clausura---final', 'clausura')).toEqual({ kind: 'playoff', stage: 'final' })
  })

  it('reconoce la fase regular', () => {
    expect(getPhase('torneo-clausura', 'clausura')).toEqual({ kind: 'regular' })
  })

  it('un sufijo desconocido o de otra temporada es unknown', () => {
    expect(getPhase('clausura---third-place', 'clausura')).toEqual({
      kind: 'unknown',
      slug: 'clausura---third-place',
    })
    expect(getPhase('torneo-apertura', 'clausura')).toEqual({
      kind: 'unknown',
      slug: 'torneo-apertura',
    })
  })
})

describe('getRoundName', () => {
  it('sigue la convención de la base', () => {
    expect(getRoundName({ kind: 'playoff', stage: 'cuartos' }, 18)).toBe('Cuartos de Final')
    expect(getRoundName({ kind: 'playoff', stage: 'octavos' }, 17)).toBe('Octavos de Final')
    expect(getRoundName({ kind: 'playoff', stage: 'semifinal' }, 19)).toBe('Semifinal')
    expect(getRoundName({ kind: 'playoff', stage: 'final' }, 20)).toBe('Final')
    expect(getRoundName({ kind: 'regular' }, 5)).toBe('Fecha 5')
  })
})

describe('pickDays', () => {
  it('se queda con los días posteriores, en hora argentina', () => {
    expect(
      pickDays(['20261203', '20261128', '20261129'], new Date('2026-11-28T12:00:00Z'))
    ).toEqual(['20261129', '20261203'])
  })

  it('un partido a la madrugada UTC cuenta en el día argentino anterior', () => {
    expect(pickDays(['20261128', '20261129'], new Date('2026-11-29T01:00:00Z'))).toEqual([
      '20261129',
    ])
  })

  it('corta en max', () => {
    const calendar = Array.from({ length: 15 }, (_, i) => `202612${String(i + 1).padStart(2, '0')}`)
    expect(pickDays(calendar, new Date('2026-11-30T12:00:00Z'))).toHaveLength(10)
    expect(pickDays(calendar, new Date('2026-11-30T12:00:00Z'), 3)).toEqual([
      '20261201',
      '20261202',
      '20261203',
    ])
  })
})
