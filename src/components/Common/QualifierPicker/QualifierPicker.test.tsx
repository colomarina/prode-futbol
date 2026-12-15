import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import QualifierPicker from './index'
import { makeTeam } from '../../../test/factories'

const LOCAL = makeTeam({ id: 'local', name: 'Argentina' })
const VISITA = makeTeam({ id: 'visita', name: 'Brasil' })

const renderPicker = (props = {}) =>
  render(
    <QualifierPicker
      teams={[LOCAL, VISITA]}
      selectedTeamId={LOCAL.id}
      isLocked={false}
      canPredict
      onSelect={() => {}}
      {...props}
    />
  )

describe('QualifierPicker', () => {
  it('es un radiogroup con una opción por equipo', () => {
    renderPicker()
    expect(screen.getByRole('radiogroup', { name: /clasifica/ })).toBeInTheDocument()
    expect(screen.getAllByRole('radio')).toHaveLength(2)
  })

  it('marca el equipo elegido y solo ese', () => {
    renderPicker({ selectedTeamId: VISITA.id })

    const [local, visita] = screen.getAllByRole('radio')
    expect(local).toHaveAttribute('aria-checked', 'false')
    expect(visita).toHaveAttribute('aria-checked', 'true')
    const checks = screen.getAllByTestId('qualifier-check')
    expect(checks).toHaveLength(1)
    expect(visita).toContainElement(checks[0])
  })

  it('avisa qué equipo se eligió', async () => {
    const onSelect = vi.fn()
    renderPicker({ onSelect })

    await userEvent.click(screen.getByRole('radio', { name: /Brasil/ }))

    expect(onSelect).toHaveBeenCalledWith(VISITA.id)
  })

  it('explica que hay que elegir cuando se puede', () => {
    renderPicker()
    expect(screen.getByText(/Elegí quién pensás que clasifica/)).toBeInTheDocument()
  })

  it('bloqueado explica que el marcador ya definió al ganador', async () => {
    const onSelect = vi.fn()
    renderPicker({ isLocked: true, onSelect })

    expect(screen.getByText(/con ese marcador hay ganador directo/)).toBeInTheDocument()
    screen.getAllByRole('radio').forEach(radio => expect(radio).toBeDisabled())

    await userEvent.click(screen.getByRole('radio', { name: /Brasil/ }))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('en solo lectura no se puede tocar y no hay instrucciones', () => {
    renderPicker({ canPredict: false })

    screen.getAllByRole('radio').forEach(radio => expect(radio).toBeDisabled())
    expect(screen.queryByText(/Elegí quién pensás/)).not.toBeInTheDocument()
    expect(screen.queryByText(/ganador directo/)).not.toBeInTheDocument()
  })

  it('sin nada elegido no marca ninguna opción', () => {
    renderPicker({ selectedTeamId: null })

    screen
      .getAllByRole('radio')
      .forEach(radio => expect(radio).toHaveAttribute('aria-checked', 'false'))
    expect(screen.queryByTestId('qualifier-check')).not.toBeInTheDocument()
  })

  it('muestra el escudo de cada equipo', () => {
    const conEscudo = [
      { ...LOCAL, logo_url: 'https://escudos/argentina.png' },
      { ...VISITA, logo_url: 'https://escudos/brasil.png' },
    ]
    renderPicker({ teams: conEscudo })

    screen.getAllByRole('radio').forEach((radio, index) => {
      const escudo = radio.querySelector('img')
      expect(escudo).toHaveAttribute('src', conEscudo[index].logo_url)
      expect(escudo).toHaveAttribute('alt', '')
    })
  })

  it('sin escudo muestra la pelota', () => {
    renderPicker({ teams: [{ ...LOCAL, logo_url: null }, VISITA] })

    const pelota = within(screen.getAllByRole('radio')[0]).getByText('⚽')
    expect(pelota).toHaveAttribute('aria-hidden', 'true')
  })

  it('ya no dice SELECCIONADO', () => {
    renderPicker({ selectedTeamId: VISITA.id })

    expect(screen.queryByText('SELECCIONADO')).not.toBeInTheDocument()
  })
})

describe('QualifierPicker: texto de ayuda', () => {
  it('sin hint muestra el texto de los pronosticos', () => {
    renderPicker({ canPredict: true })

    expect(screen.getByText('Elegí quién pensás que clasifica por penales.')).toBeInTheDocument()
  })

  it('con hint muestra ese texto', () => {
    renderPicker({ canPredict: true, hint: 'Otro texto' })

    expect(screen.getByText('Otro texto')).toBeInTheDocument()
  })
})

describe('QualifierPicker: teclado (patrón radiogroup de APG)', () => {
  it('tiene un solo tab stop: el equipo elegido', () => {
    renderPicker({ selectedTeamId: VISITA.id })
    const [local, visita] = screen.getAllByRole('radio')
    expect(visita).toHaveAttribute('tabindex', '0')
    expect(local).toHaveAttribute('tabindex', '-1')
  })

  it('sin nada elegido, el tab stop es el primero', () => {
    renderPicker({ selectedTeamId: null })
    const [local, visita] = screen.getAllByRole('radio')
    expect(local).toHaveAttribute('tabindex', '0')
    expect(visita).toHaveAttribute('tabindex', '-1')
  })

  it('Tab entra una sola vez al grupo', async () => {
    render(
      <>
        <QualifierPicker
          teams={[LOCAL, VISITA]}
          selectedTeamId={LOCAL.id}
          canPredict
          onSelect={() => {}}
        />
        <button type="button">después</button>
      </>
    )
    await userEvent.tab()
    expect(screen.getByRole('radio', { name: /Argentina/ })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'después' })).toHaveFocus()
  })

  it('las flechas mueven el foco y eligen, dando la vuelta', async () => {
    const onSelect = vi.fn()
    renderPicker({ onSelect })
    const local = screen.getByRole('radio', { name: /Argentina/ })
    const visita = screen.getByRole('radio', { name: /Brasil/ })

    local.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(visita).toHaveFocus()
    expect(onSelect).toHaveBeenLastCalledWith(VISITA.id)

    await userEvent.keyboard('{ArrowDown}')
    expect(local).toHaveFocus()
    expect(onSelect).toHaveBeenLastCalledWith(LOCAL.id)

    await userEvent.keyboard('{ArrowLeft}')
    expect(visita).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}')
    expect(local).toHaveFocus()
    expect(onSelect).toHaveBeenCalledTimes(4)
  })

  it('bloqueado, las flechas no eligen nada', async () => {
    const onSelect = vi.fn()
    renderPicker({ isLocked: true, onSelect })
    screen.getByRole('radio', { name: /Argentina/ }).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(onSelect).not.toHaveBeenCalled()
  })
})
