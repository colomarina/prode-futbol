import type { MutationError } from '../types/results'

/**
 * Lo que llega a un `catch` es `unknown`: JS deja tirar cualquier cosa. Esto lo
 * lleva al `MutationError` que esperan los `{ data, error }` sin cambiar lo que ya
 * llegaba en la práctica:
 *
 * - un `Error` (incluidos `AuthError` y `PostgrestError`) pasa tal cual;
 * - un objeto con `message` también: es la forma de un error de Supabase que no
 *   es instancia de `Error`, y conserva su `code` y sus `details`;
 * - cualquier otra cosa se envuelve en un `Error`, para que `.message` siempre
 *   exista y la pantalla tenga algo que mostrar.
 */
export const toMutationError = (error: unknown): MutationError => {
  if (error instanceof Error) return error
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error as MutationError
  }
  return new Error(typeof error === 'string' ? error : 'Ocurrió un error inesperado.')
}
