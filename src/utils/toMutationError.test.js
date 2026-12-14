import { describe, it, expect } from 'vitest'
import { toMutationError } from './toMutationError'

describe('toMutationError', () => {
  it('devuelve el mismo Error, sin envolverlo', () => {
    const error = new Error('falló')
    expect(toMutationError(error)).toBe(error)
  })

  it('deja pasar un error de Supabase que no es instancia de Error, con su código', () => {
    const error = { message: 'duplicate key', code: '23505', details: null, hint: null }
    expect(toMutationError(error)).toBe(error)
  })

  it('envuelve un string usándolo como mensaje', () => {
    const error = toMutationError('No autenticado')
    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe('No autenticado')
  })

  it('cualquier otra cosa queda con un mensaje genérico', () => {
    expect(toMutationError(undefined).message).toBeTruthy()
    expect(toMutationError(42).message).toBeTruthy()
    expect(toMutationError({ sinMensaje: true }).message).toBeTruthy()
  })
})
