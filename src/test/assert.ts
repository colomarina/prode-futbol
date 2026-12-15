/**
 * Para cuando un test espera un valor y la función puede devolver `null`.
 *
 * `expect(x).not.toBeNull()` no estrecha el tipo, así que lo que sigue tendría que
 * ir con `!` o con `?.`. El `!` calla al compilador y, si el valor faltara, el test
 * rompería con un "cannot read properties of null" que no dice qué faltó. El `?.`
 * convierte la falta en un `undefined` que se compara contra lo esperado. Esto
 * falla en el lugar y con nombre:
 *
 *   const target = definido(chooseTarget(...), 'la fecha a importar')
 */
export function definido<T>(value: T | null | undefined, que = 'el valor'): T {
  if (value === null || value === undefined) {
    throw new Error(`Se esperaba ${que}, pero llegó ${String(value)}`)
  }
  return value
}
