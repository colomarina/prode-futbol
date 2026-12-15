import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { useWorldCupBonus } from '../../hooks/useWorldCupBonus'
import type { Tables } from '../../types/database'
import { WORLD_CUP_BONUS_QUESTIONS, toBonusValues } from '../../constants/worldCupBonus'
import { makeTeam, makeTournament } from '../../test/factories'
import { definido } from '../../test/assert'
import AdminWorldCupBonus from './index'

/*
 * `/admin/mundial` no se puede abrir hoy en la app: `AdminRoute` exige un torneo
 * no finalizado y el único Mundial está `finished`. Este test es lo que la cubre
 * hasta el próximo Mundial activo.
 */

type Hook = ReturnType<typeof useWorldCupBonus>

let hook: Hook
let tournament = makeTournament({ id: 't-mundial', slug: 'mundial-2026', type: 'world_cup' })

vi.mock('../../contexts/TournamentContext', () => ({
  useTournament: () => ({ activeTournament: tournament }),
}))

vi.mock('../../hooks/useWorldCupBonus', () => ({
  useWorldCupBonus: () => hook,
}))

const TEAMS = [
  makeTeam({ id: 'arg', name: 'Argentina', slug: 'argentina' }),
  makeTeam({ id: 'fra', name: 'Francia', slug: 'francia' }),
  makeTeam({ id: 'cpv', name: 'Cabo Verde', slug: 'cabo-verde' }),
]

const config = (
  overrides: Partial<Tables<'world_cup_bonus_config'>> = {}
): Tables<'world_cup_bonus_config'> => ({
  tournament_id: 't-mundial',
  enabled: true,
  is_locked: false,
  lock_at: null,
  locked_at: null,
  locked_by: null,
  created_at: '2026-06-01T00:00:00Z',
  updated_at: '2026-06-01T00:00:00Z',
  ...overrides,
})

const officialResults = (
  overrides: Partial<Tables<'world_cup_official_results'>> = {}
): Tables<'world_cup_official_results'> => ({
  tournament_id: 't-mundial',
  champion_team_id: null,
  runner_up_team_id: null,
  third_place_team_id: null,
  top_scorer_text: null,
  best_player_text: null,
  best_goalkeeper_text: null,
  least_goals_conceded_team_id: null,
  revelation_team_id: null,
  most_assists_text: null,
  most_cards_team_id: null,
  will_there_be_hat_trick: null,
  argentina_stage: null,
  final_goals: null,
  best_debutant_team_id: null,
  published_at: null,
  published_by: null,
  created_at: '2026-07-20T00:00:00Z',
  updated_at: '2026-07-20T00:00:00Z',
  ...overrides,
})

const ok = () => vi.fn().mockResolvedValue({ data: null, error: null })

const setHook = (overrides: Partial<Hook> = {}) => {
  hook = {
    config: config(),
    teams: TEAMS,
    prediction: null,
    officialResults: null,
    bonusScore: null,
    stats: { totalPredictions: 12 },
    loading: false,
    error: null,
    fetchData: vi.fn().mockResolvedValue(undefined),
    upsertPrediction: ok(),
    adminSetLock: ok(),
    adminForceLock: ok(),
    adminUpsertOfficialResults: ok(),
    adminRecalculateBonus: ok(),
    ...overrides,
  }
}

const lockInputs = () => {
  const group = screen.getByRole('group', { name: 'Calendario de bloqueo' })
  return {
    date: definido(group.querySelector<HTMLInputElement>('input[type="date"]'), 'el día'),
    time: definido(group.querySelector<HTMLInputElement>('input[type="time"]'), 'la hora'),
  }
}

/**
 * El control de una pregunta, buscado por el texto de su etiqueta y no por
 * nombre accesible, que es mucho más caro (ver el test de los nombres).
 */
const control = (label: string, role: 'button' | 'textbox') => {
  const card = definido(screen.getByText(label).closest('div'), `la pregunta "${label}"`)
  return within(card).getByRole(role)
}

beforeEach(() => {
  tournament = makeTournament({ id: 't-mundial', slug: 'mundial-2026', type: 'world_cup' })
  setHook()
})

describe('AdminWorldCupBonus', () => {
  it('en un torneo que no es Mundial no muestra el panel', () => {
    tournament = makeTournament({ type: 'league' })
    render(<AdminWorldCupBonus />)
    expect(screen.getByText(/aplica solo a torneos Mundial/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Guardar lock' })).toBeNull()
  })

  it('mientras carga lo anuncia', () => {
    setHook({ loading: true })
    render(<AdminWorldCupBonus />)
    expect(screen.getByText('Cargando configuracion mundialista...')).toBeInTheDocument()
  })

  it('un error de carga se muestra con reintentar', async () => {
    setHook({ error: 'se cayó la red' })
    render(<AdminWorldCupBonus />)
    await userEvent.click(screen.getByRole('button', { name: /Reintentar/i }))
    expect(hook.fetchData).toHaveBeenCalled()
  })

  it('cada pregunta tiene su control', () => {
    render(<AdminWorldCupBonus />)
    expect(screen.getByText('Predicciones recibidas: 12')).toBeInTheDocument()
    WORLD_CUP_BONUS_QUESTIONS.forEach(question => {
      expect(control(question.label, question.type === 'text' ? 'textbox' : 'button')).toBeTruthy()
    })
  })

  it('el control de cada tipo de pregunta se nombra con la pregunta y sus puntos', () => {
    // Uno por tipo y no los 14: `getByRole` con nombre calcula el nombre de toda
    // la pantalla en cada consulta, y con 14 el test rozaba los 5 segundos.
    render(<AdminWorldCupBonus />)
    const types = new Set<string>()
    WORLD_CUP_BONUS_QUESTIONS.forEach(question => {
      if (types.has(question.type)) return
      types.add(question.type)
      const role = question.type === 'text' ? 'textbox' : 'button'
      // jsdom arma el nombre sin el espacio que abre el `<span>` de los puntos
      // ("Campeon del Mundial(8 pts)"); Chrome lo conserva. Se aceptan las dos.
      const name = new RegExp(
        `${question.label.replace(/[?]/g, '\\?')} ?\\(${question.points} pts\\)`
      )
      expect(screen.getByRole(role, { name })).toBeInTheDocument()
    })
    expect(types.size).toBe(5)
  })

  it('la fecha de bloqueo guardada vuelve a guardarse igual', async () => {
    // Ida y vuelta por la hora local: si la conversión corriera el horario, se
    // notaría acá sin depender de la zona horaria de la máquina.
    const lockAt = '2026-06-11T19:00:00.000Z'
    setHook({ config: config({ lock_at: lockAt }) })
    render(<AdminWorldCupBonus />)

    const { date, time } = lockInputs()
    expect(date.value).toMatch(/^2026-06-1[01]$/)
    expect(time.value).toMatch(/^\d{2}:00$/)

    await userEvent.click(screen.getByRole('button', { name: 'Guardar lock' }))
    expect(hook.adminSetLock).toHaveBeenCalledWith({ enabled: true, lockAt })
    expect(await screen.findByText('Configuracion de lock guardada')).toBeInTheDocument()
    expect(hook.fetchData).toHaveBeenCalled()
  })

  it('sin fecha de bloqueo guarda sin fecha', async () => {
    render(<AdminWorldCupBonus />)
    expect(lockInputs().date.value).toBe('')
    expect(lockInputs().time.value).toBe('18:00')
    await userEvent.click(screen.getByRole('button', { name: 'Guardar lock' }))
    expect(hook.adminSetLock).toHaveBeenCalledWith({ enabled: true, lockAt: null })
  })

  it('"Bloquear ahora" bloquea y lo avisa', async () => {
    render(<AdminWorldCupBonus />)
    await userEvent.click(screen.getByRole('button', { name: 'Bloquear ahora' }))
    expect(hook.adminForceLock).toHaveBeenCalled()
    expect(await screen.findByText('Predicciones bloqueadas manualmente')).toBeInTheDocument()
  })

  it('los resultados ya cargados aparecen y se guardan con lo que se cambió', async () => {
    const saved = officialResults({ champion_team_id: 'arg', top_scorer_text: 'Messi' })
    setHook({ officialResults: saved })
    render(<AdminWorldCupBonus />)

    expect(control('Campeon del Mundial', 'button')).toHaveTextContent('Argentina')
    const scorer = control('Maximo goleador', 'textbox')
    expect(scorer).toHaveValue('Messi')

    // Pegado y no tipeado: cada tecla redibuja las 14 preguntas, y bajo carga
    // el test pasaba los 5 segundos.
    await userEvent.clear(scorer)
    await userEvent.paste('Mbappé')
    await userEvent.click(control('Subcampeon', 'button'))
    await userEvent.click(within(screen.getByRole('listbox')).getByText('Francia'))
    await userEvent.click(screen.getByText('Guardar resultados oficiales'))

    expect(hook.adminUpsertOfficialResults).toHaveBeenCalledWith({
      ...toBonusValues(saved),
      top_scorer_text: 'Mbappé',
      runner_up_team_id: 'fra',
    })
    expect(await screen.findByText('Resultados oficiales guardados')).toBeInTheDocument()
  })

  it('la mejor debutante ofrece solo selecciones debutantes', async () => {
    render(<AdminWorldCupBonus />)
    const question = definido(
      WORLD_CUP_BONUS_QUESTIONS.find(q => q.key === 'best_debutant_team_id'),
      'la pregunta de la debutante'
    )
    await userEvent.click(screen.getByRole('button', { name: new RegExp(question.label) }))
    const listbox = screen.getByRole('listbox')
    expect(
      within(listbox)
        .getAllByRole('option')
        .map(o => o.textContent)
    ).toEqual(['Cabo Verde'])
  })

  it('recalcula el bonus', async () => {
    render(<AdminWorldCupBonus />)
    await userEvent.click(screen.getByRole('button', { name: 'Recalcular bonus' }))
    expect(hook.adminRecalculateBonus).toHaveBeenCalled()
    expect(await screen.findByText('Bonus recalculado correctamente')).toBeInTheDocument()
  })

  it('si la base rechaza, muestra el error y no recarga', async () => {
    setHook({
      adminRecalculateBonus: vi
        .fn()
        .mockResolvedValue({ data: null, error: new Error('Solo admins') }),
    })
    render(<AdminWorldCupBonus />)
    await userEvent.click(screen.getByRole('button', { name: 'Recalcular bonus' }))
    expect(await screen.findByText('Solo admins')).toBeInTheDocument()
    expect(hook.fetchData).not.toHaveBeenCalled()
  })
})
