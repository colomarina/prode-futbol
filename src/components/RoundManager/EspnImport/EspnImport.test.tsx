import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  CHECK_BRACKET,
  NOT_IN_BRACKET,
  type PreviewKind,
  type PreviewRow,
} from '../../../utils/espnImport/preview'
import type { EspnEvent } from '../../../utils/espnImport/parse'
import type { ImportTarget } from '../../../utils/espnImport/target'
import type { useEspnImport } from '../../../hooks/useEspnImport'
import { makeTeam } from '../../../test/factories'
import { definido } from '../../../test/assert'
import EspnImport from './index'

type Hook = ReturnType<typeof useEspnImport>

let hook: Hook
let readOnly = false

vi.mock('../../../contexts/TournamentContext', () => ({
  useTournament: () => ({
    activeTournament: { id: 't1', slug: 'test-sandbox' },
    isReadOnly: readOnly,
  }),
}))

vi.mock('../../../hooks/useEspnImport', () => ({
  useEspnImport: () => hook,
}))

const team = (id: string, name: string) => makeTeam({ id, name, slug: id })
const TOURNAMENT_TEAMS = [team('boc', 'Boca Juniors'), team('gim', 'Gimnasia y Esgrima La Plata')]
const TEAMS = [team('ale', 'Alemania'), ...TOURNAMENT_TEAMS]

vi.mock('../../../hooks/useTeams', () => ({
  useTeams: () => ({ teams: TEAMS, loading: false, error: null }),
}))

const event = (id: string, home: string, away: string): EspnEvent => ({
  id,
  date: '2026-11-29T23:30Z',
  status: 'scheduled',
  seasonSlug: 'clausura---quarterfinals',
  home: { id: `e-${home}`, name: home },
  away: { id: `e-${away}`, name: away },
})

const row = (kind: PreviewKind, overrides: Partial<PreviewRow> = {}): PreviewRow => ({
  kind,
  event: event(`ev-${kind}`, 'Boca Juniors', 'Gimnasia y Esgrima La Plata'),
  homeTeamId: 'boc',
  awayTeamId: 'gim',
  matchDate: '2026-11-29T23:30:00.000Z',
  matchNumber: 4,
  numberEditable: false,
  existingId: kind === 'new' || kind === 'unresolved' ? null : 'm1',
  matchedBy: kind === 'new' || kind === 'unresolved' ? null : 'external_id',
  previousDate: null,
  inferredAliases: [],
  warnings: [],
  ...overrides,
})

const TARGET: ImportTarget = {
  roundNumber: 18,
  roundName: 'Cuartos de Final',
  phase: { kind: 'playoff', stage: 'cuartos' },
  events: [],
  warnings: [],
}

const setHook = (overrides: Partial<Hook> = {}) => {
  hook = {
    available: true,
    search: vi.fn(),
    target: null,
    rows: [],
    teamOptions: TOURNAMENT_TEAMS,
    lastRound: 17,
    loading: false,
    error: null,
    confirm: vi
      .fn()
      .mockResolvedValue({ data: { inserted: 2, updated: 0, skipped: [] }, error: null }),
    saving: false,
    ...overrides,
  }
}

beforeEach(() => {
  readOnly = false
  setHook()
})

describe('EspnImport', () => {
  it('sin fuente de ESPN no se muestra', () => {
    setHook({ available: false })
    const { container } = render(<EspnImport />)
    expect(container).toBeEmptyDOMElement()
  })

  it('en un torneo cerrado no se muestra', () => {
    readOnly = true
    const { container } = render(<EspnImport />)
    expect(container).toBeEmptyDOMElement()
  })

  it('el botón dispara la búsqueda', async () => {
    render(<EspnImport />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar próxima fecha' }))
    expect(hook.search).toHaveBeenCalled()
  })

  it('muestra cada fila con su cartel', () => {
    setHook({
      target: TARGET,
      rows: [
        row('new', { matchNumber: 1 }),
        row('reschedule', { matchNumber: 2, previousDate: '2026-11-30T01:00:00Z' }),
        row('no-time', { matchNumber: null }),
        row('same', { matchNumber: 3 }),
        row('locked', { matchNumber: 4, previousDate: '2026-11-29T20:00:00Z' }),
      ],
    })
    render(<EspnImport />)

    expect(screen.getByRole('heading', { name: 'Cuartos de Final (fecha 18)' })).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    expect(screen.getByText('Nuevo')).toBeInTheDocument()
    expect(screen.getByText('Cambia (antes 22:00)')).toBeInTheDocument()
    expect(screen.getByText('Sin horario')).toBeInTheDocument()
    expect(screen.getByText('Sin cambios')).toBeInTheDocument()
    expect(screen.getByText('Cerrado (cargado 17:00)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirmar carga (2)' })).toBeEnabled()
  })

  it('una fila sin equipo pide elegirlo y no cuenta hasta que se elige', async () => {
    setHook({
      target: TARGET,
      rows: [
        row('new', { matchNumber: 3 }),
        row('unresolved', {
          awayTeamId: null,
          event: event('ev-u', 'Boca Juniors', 'Gimnasia La Plata'),
        }),
      ],
    })
    render(<EspnImport />)

    expect(screen.getByText('Elegí el equipo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirmar carga (1)' })).toBeInTheDocument()

    const picker = screen.getByRole('button', { name: /Equipo para Gimnasia La Plata/ })
    await userEvent.click(picker)
    await userEvent.click(screen.getByRole('option', { name: /Gimnasia y Esgrima La Plata/ }))

    const confirm = screen.getByRole('button', { name: 'Confirmar carga (2)' })
    await userEvent.click(confirm)
    expect(hook.confirm).toHaveBeenCalledWith({ 'ev-u:away': 'gim' }, {})
  })

  it('en la primera ronda de playoff cada fila elige su número', async () => {
    setHook({
      target: TARGET,
      rows: [
        row('new', {
          numberEditable: true,
          matchNumber: 1,
          event: event('a', 'Boca Juniors', 'X'),
        }),
        row('new', { numberEditable: true, matchNumber: 2, event: event('b', 'Y', 'Z') }),
      ],
    })
    render(<EspnImport />)

    const pickers = screen.getAllByRole('button', { name: /Número de partido/ })
    expect(pickers).toHaveLength(2)
    await userEvent.click(pickers[0])
    await userEvent.click(screen.getByRole('option', { name: 'Partido 2' }))
    await userEvent.click(pickers[1])
    await userEvent.click(screen.getByRole('option', { name: 'Partido 1' }))
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar carga (2)' }))
    expect(hook.confirm).toHaveBeenCalledWith({}, { a: 2, b: 1 })
  })

  it('al confirmar avisa cuántos cargó', async () => {
    setHook({
      target: TARGET,
      rows: [row('new', { matchNumber: 1 }), row('new', { event: event('b', 'Y', 'Z') })],
    })
    render(<EspnImport />)
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar carga (2)' }))
    expect(await screen.findByText('2 cargados, 0 actualizados')).toBeInTheDocument()
  })

  it('si falla, avisa y la vista previa sigue', async () => {
    setHook({
      target: TARGET,
      rows: [row('new')],
      confirm: vi.fn().mockResolvedValue({ data: null, error: new Error('Solo admin') }),
    })
    render(<EspnImport />)
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar carga (1)' }))
    expect(await screen.findByText('No se pudo cargar la fecha: Solo admin')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('muestra el error de ESPN', () => {
    setHook({ error: new Error('ESPN respondió 500') })
    render(<EspnImport />)
    expect(screen.getByText('ESPN respondió 500')).toBeInTheDocument()
  })

  it('después de buscar sin resultados lo dice', async () => {
    const { rerender } = render(<EspnImport />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar próxima fecha' }))
    rerender(<EspnImport />)
    expect(screen.getByText('ESPN no tiene partidos para cargar')).toBeInTheDocument()
  })

  it('muestra los avisos de la búsqueda', () => {
    setHook({ target: { ...TARGET, warnings: ['Etapa desconocida en ESPN (x): A vs B'] } })
    render(<EspnImport />)
    expect(screen.getByText('Etapa desconocida en ESPN (x): A vs B')).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: /Importar de ESPN/ })).queryByRole('list', {
        name: 'Partidos de la fecha',
      })
    ).toBeNull()
  })

  it('con un error no muestra la vista previa anterior', () => {
    setHook({ target: TARGET, rows: [row('new')], error: new Error('ESPN respondió 500') })
    render(<EspnImport />)
    expect(screen.getByText('ESPN respondió 500')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Confirmar carga/ })).toBeNull()
  })

  it('no deja confirmar con números de partido repetidos', async () => {
    setHook({
      target: TARGET,
      rows: [
        row('new', {
          numberEditable: true,
          matchNumber: 1,
          event: event('a', 'Boca Juniors', 'X'),
        }),
        row('new', { numberEditable: true, matchNumber: 2, event: event('b', 'Y', 'Z') }),
        row('same', { matchNumber: 3, event: event('c', 'V', 'W') }),
      ],
    })
    render(<EspnImport />)

    const pickers = screen.getAllByRole('button', { name: /Número de partido/ })
    await userEvent.click(pickers[1])
    await userEvent.click(screen.getByRole('option', { name: 'Partido 3' }))

    expect(screen.getByText('Hay números de partido repetidos')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Confirmar carga/ })).toBeDisabled()
  })

  it('si la etapa no se reconoce, el título no repite la fecha', () => {
    setHook({
      target: {
        ...TARGET,
        roundNumber: 19,
        roundName: 'Fecha 19',
        phase: { kind: 'unknown', slug: 'x' },
      },
    })
    render(<EspnImport />)
    expect(screen.getByRole('heading', { name: 'Fecha 19' })).toBeInTheDocument()
  })

  it('un horario que cambió de día muestra el día anterior', () => {
    setHook({
      target: TARGET,
      rows: [
        row('reschedule', {
          matchNumber: 1,
          matchDate: '2026-11-28T23:30:00.000Z',
          previousDate: '2026-11-28T01:00:00Z',
        }),
      ],
    })
    render(<EspnImport />)
    expect(screen.getByText('Cambia (antes vie, 27 nov 22:00)')).toBeInTheDocument()
  })

  it('los partidos sin cambios van plegados', () => {
    setHook({
      target: TARGET,
      rows: [
        row('new', { matchNumber: 1, event: event('a', 'A', 'B') }),
        row('new', { matchNumber: 2, event: event('b', 'C', 'D') }),
        row('same', { matchNumber: 3, event: event('c', 'E', 'F') }),
        row('same', { matchNumber: 4, event: event('d', 'G', 'H') }),
      ],
    })
    const { container } = render(<EspnImport />)
    const visible = screen.getByRole('list', { name: 'Partidos de la fecha' })
    expect(within(visible).getAllByRole('listitem')).toHaveLength(2)
    const details = definido(container.querySelector('details'), 'el desplegable')
    expect(within(details).getByText('2 sin cambios')).toBeInTheDocument()
    expect(within(details).getAllByText('Sin cambios')).toHaveLength(2)
  })

  it('una fila sin cambios con aviso no se pliega', () => {
    setHook({
      target: TARGET,
      rows: [row('same', { matchNumber: 3, warnings: [CHECK_BRACKET] })],
    })
    const { container } = render(<EspnImport />)
    const visible = screen.getByRole('list', { name: 'Partidos de la fecha' })
    expect(within(visible).getAllByRole('listitem')).toHaveLength(1)
    expect(container.querySelector('details')).toBeNull()
  })

  it('el aviso de que no cierra con el cuadro va como error', () => {
    setHook({
      target: TARGET,
      rows: [
        row('new', { matchNumber: null, warnings: [NOT_IN_BRACKET] }),
        row('new', { matchNumber: 2, event: event('b', 'C', 'D'), warnings: [CHECK_BRACKET] }),
      ],
    })
    render(<EspnImport />)
    expect(screen.getByText(NOT_IN_BRACKET)).toHaveAttribute('data-tone', 'error')
    expect(screen.getByText(CHECK_BRACKET)).toHaveAttribute('data-tone', 'warning')
  })

  it('cada selector de número nombra su partido', () => {
    setHook({
      target: TARGET,
      rows: [
        row('new', {
          numberEditable: true,
          matchNumber: 1,
          event: event('a', 'Rosario Central', 'Barracas Central'),
        }),
        row('new', {
          numberEditable: true,
          matchNumber: 2,
          event: event('b', 'Boca Juniors', 'Gimnasia La Plata'),
        }),
      ],
    })
    render(<EspnImport />)
    expect(
      screen.getByRole('button', {
        name: /^Número de partido para Rosario Central vs Barracas Central/,
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: /^Número de partido para Boca Juniors vs Gimnasia La Plata/,
      })
    ).toBeInTheDocument()
  })

  it('la búsqueda en curso y la búsqueda vacía se anuncian', async () => {
    setHook({ loading: true })
    const { rerender } = render(<EspnImport />)
    expect(screen.getByRole('status')).toHaveTextContent('Buscando en ESPN...')
    setHook()
    rerender(<EspnImport />)
    await userEvent.click(screen.getByRole('button', { name: 'Buscar próxima fecha' }))
    rerender(<EspnImport />)
    expect(screen.getByRole('status')).toHaveTextContent('ESPN no tiene partidos para cargar')
  })

  it('al confirmar cuenta los vinculados a ESPN', async () => {
    setHook({
      target: TARGET,
      rows: [row('same', { matchNumber: 1, matchedBy: 'teams' })],
      confirm: vi.fn().mockResolvedValue({
        data: { inserted: 0, updated: 0, linked: 4, skipped: [] },
        error: null,
      }),
    })
    render(<EspnImport />)
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar carga (1)' }))
    expect(
      await screen.findByText('0 cargados, 0 actualizados, 4 vinculados a ESPN')
    ).toBeInTheDocument()
  })

  it('el selector de equipo usa los equipos del torneo', async () => {
    setHook({
      target: TARGET,
      rows: [
        row('unresolved', {
          awayTeamId: null,
          event: event('ev-u', 'Boca Juniors', 'Gimnasia La Plata'),
        }),
      ],
    })
    render(<EspnImport />)
    await userEvent.click(screen.getByRole('button', { name: /Equipo para Gimnasia La Plata/ }))
    expect(screen.getByRole('option', { name: /Gimnasia y Esgrima La Plata/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Alemania/ })).toBeNull()
  })

  it('al elegir el equipo que faltaba el cartel pasa a Nuevo', async () => {
    setHook({
      target: TARGET,
      rows: [
        row('unresolved', {
          awayTeamId: null,
          event: event('ev-u', 'Boca Juniors', 'Gimnasia La Plata'),
        }),
      ],
    })
    render(<EspnImport />)
    expect(screen.getByText('Elegí el equipo')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Equipo para Gimnasia La Plata/ }))
    await userEvent.click(screen.getByRole('option', { name: /Gimnasia y Esgrima La Plata/ }))
    expect(screen.getByText('Nuevo')).toBeInTheDocument()
    expect(screen.queryByText('Elegí el equipo')).toBeNull()
  })

  it('si no hay nada para cargar no muestra el botón de confirmar', () => {
    setHook({
      target: TARGET,
      rows: [
        row('same', { matchNumber: 1, event: event('a', 'A', 'B') }),
        row('same', { matchNumber: 2, event: event('b', 'C', 'D') }),
      ],
    })
    render(<EspnImport />)
    expect(screen.getByText('2 sin cambios')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Confirmar carga/ })).toBeNull()
  })

  it('con un equipo sin elegir el botón sigue a la vista deshabilitado', () => {
    setHook({
      target: TARGET,
      rows: [
        row('unresolved', {
          awayTeamId: null,
          event: event('ev-u', 'Boca Juniors', 'Gimnasia La Plata'),
        }),
      ],
    })
    render(<EspnImport />)
    expect(screen.getByRole('button', { name: 'Confirmar carga (0)' })).toBeDisabled()
  })

  it('en la fase regular deja elegir otro número de fecha y busca esa', async () => {
    setHook({
      target: { ...TARGET, roundNumber: 12, roundName: 'Fecha 12', phase: { kind: 'regular' } },
      rows: [row('new')],
      lastRound: 12,
    })
    render(<EspnImport />)
    await userEvent.click(screen.getByRole('button', { name: /Número de fecha/ }))
    expect(screen.getAllByRole('option')).toHaveLength(13)
    await userEvent.click(screen.getByRole('option', { name: 'Fecha 9' }))
    expect(hook.search).toHaveBeenCalledWith(9)
  })

  it('en un playoff no ofrece cambiar la fecha', () => {
    setHook({ target: TARGET, rows: [row('new')] })
    render(<EspnImport />)
    expect(screen.queryByRole('button', { name: /Número de fecha/ })).toBeNull()
  })
})
