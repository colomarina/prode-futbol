import { vi } from 'vitest'

/** Lo que resuelve una consulta de supabase-js. */
export interface QueryResult {
  data?: unknown
  error?: unknown
  count?: number | null
}

type OnFilter = (column: string, value: unknown) => void
type OnOrder = (column: string, options?: unknown) => void

/**
 * Mock del query builder de Supabase.
 *
 * El builder real es encadenable y "thenable": `supabase.from(t).select(s).eq(...)`
 * devuelve algo que se puede await-ear y resuelve `{ data, error }`. Este mock
 * replica esa forma para poder testear los hooks sin red.
 *
 * No se tipa como el builder real: el mock reemplaza al módulo entero
 * (`vi.mock('../lib/supabase')`), así que el compilador nunca los compara, y
 * describir el builder de supabase-js acá sería copiar su tipo sin ganar nada.
 */
/** Un resultado ya resuelto, o una promesa para controlar cuándo llega. */
export type MockResult = QueryResult | PromiseLike<QueryResult>

export const createQueryResult = (result: MockResult, onFilter?: OnFilter, onOrder?: OnOrder) => {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((column: string, value: unknown) => {
      onFilter?.(column, value)
      return query
    }),
    in: vi.fn((column: string, value: unknown) => {
      onFilter?.(column, value)
      return query
    }),
    order: vi.fn((column: string, options?: unknown) => {
      onOrder?.(column, options)
      return query
    }),
    insert: vi.fn(() => query),
    update: vi.fn(() => query),
    delete: vi.fn(() => query),
    maybeSingle: vi.fn(() => query),
    single: vi.fn(() => query),
    then: <T>(resolve: (value: QueryResult) => T, reject?: (reason: unknown) => T) =>
      Promise.resolve(result).then(resolve, reject),
  }

  return query
}

interface QueryRecord {
  table: string
  filters: [string, unknown][]
  orders: string[]
}

/**
 * Arma un mock de `supabase` que devuelve datos distintos por tabla y cuenta
 * cuántas veces se consultó cada una.
 */
export const createSupabaseMock = (
  resultsByTable: Record<string, MockResult>,
  rpcResults: Record<string, MockResult> = {}
) => {
  const callsByTable: Record<string, number> = {}
  const queries: QueryRecord[] = []

  const from = vi.fn((table: string) => {
    callsByTable[table] = (callsByTable[table] || 0) + 1
    const record: QueryRecord = { table, filters: [], orders: [] }
    queries.push(record)

    return createQueryResult(
      resultsByTable[table] ?? { data: [], error: null },
      (column, value) => record.filters.push([column, value]),
      column => record.orders.push(column)
    )
  })

  const rpc = vi.fn((name: string, _params?: unknown) =>
    Promise.resolve(rpcResults[name] ?? { data: [], error: null })
  )

  return {
    supabase: { from, rpc },
    /** Cuántas veces se consultó una tabla. */
    callsTo: (table: string) => callsByTable[table] || 0,
    /** Todas las consultas hechas a una tabla, con los filtros que se aplicaron. */
    queriesTo: (table: string) => queries.filter(query => query.table === table),
    /** Si toda consulta a esa tabla filtró por la columna indicada. */
    everyQueryFilteredBy: (table: string, column: string) => {
      const tableQueries = queries.filter(query => query.table === table)
      if (tableQueries.length === 0) return false
      return tableQueries.every(query => query.filters.some(([name]) => name === column))
    },
  }
}

export type SupabaseMock = ReturnType<typeof createSupabaseMock>
