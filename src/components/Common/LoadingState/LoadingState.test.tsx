import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import LoadingState from './index'
import { definido } from '../../../test/assert'

/** El spinner propiamente dicho: el resto del componente es el texto. */
const spinner = (container: HTMLElement) =>
  definido(container.querySelector<HTMLElement>('[aria-hidden="true"]'), 'el spinner')

describe('LoadingState', () => {
  it('muestra el mensaje y el spinner', () => {
    render(<LoadingState message="Cargando fechas..." />)

    expect(screen.getByText('Cargando fechas...')).toBeInTheDocument()
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('Cargando fechas...')
  })

  it('el mensaje por defecto es "Cargando..."', () => {
    render(<LoadingState />)
    expect(screen.getByText('Cargando...')).toBeInTheDocument()
  })

  it('cada tamaño da un spinner distinto', () => {
    // Los cuatro pasos salen de agrupar los tamaños reales que había sueltos por
    // la app: 16, 20, 24, 48 y 56px, con bordes de 2.5, 3 y 4.
    const medidas: Record<string, string> = {}
    for (const size of ['xs', 'sm', 'md', 'lg'] as const) {
      const { unmount, container } = render(<LoadingState size={size} />)
      medidas[size] = spinner(container).style.getPropertyValue('--spinner-size')
      unmount()
    }

    expect(medidas).toEqual({ xs: '16px', sm: '24px', md: '48px', lg: '56px' })
  })

  it('un tamaño que no existe cae en lg en vez de romperse', () => {
    // @ts-expect-error -- un tamaño inválido a propósito: es lo que se prueba.
    const { container } = render(<LoadingState size="gigante" />)
    expect(spinner(container).style.getPropertyValue('--spinner-size')).toBe('56px')
  })

  it('el color se le pasa al spinner', () => {
    const { container } = render(<LoadingState color="var(--color-error)" />)
    expect(spinner(container).style.getPropertyValue('--spinner-color')).toBe('var(--color-error)')
  })
})
