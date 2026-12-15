import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest'

// El modulo calcula todo al evaluarse, asi que cada caso necesita reimportarlo
// con las env vars ya stubbeadas.
const importFresh = async () => {
  vi.resetModules()
  return import('./supabase')
}

// Cargar `@supabase/supabase-js` por primera vez en el worker tarda ~3,5 s, y esa
// carga caía adentro del primer test: bajo carga (CI, o la suite junto con un `tsc`)
// pasaba los 5 s de timeout y fallaba un test que no tenía nada roto. Era el test
// intermitente de `CLAUDE.md` ("Tests intermitentes"). Se precarga acá, con su propio margen, y los tests
// miden solo lo suyo. `vi.resetModules()` no la descarta: reimporta `./supabase`,
// no sus dependencias de `node_modules`.
beforeAll(async () => {
  await import('@supabase/supabase-js')
}, 30_000)

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('cliente de supabase', () => {
  it('no explota al importarse sin variables de entorno', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY', '')

    // Antes esto tiraba "supabaseUrl is required." al evaluar el modulo, y como
    // pasa antes de que React monte el resultado era una pantalla en blanco.
    const mod = await importFresh()

    expect(mod.supabase).toBeDefined()
    expect(mod.missingSupabaseEnvVars).toEqual([
      'VITE_SUPABASE_URL',
      'VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY',
    ])
  })

  it('reporta solo la variable que falta', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://ejemplo.supabase.co')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY', '')

    const mod = await importFresh()

    expect(mod.missingSupabaseEnvVars).toEqual(['VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY'])
  })

  it('no reporta nada cuando estan las dos', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://ejemplo.supabase.co')
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY', 'una-key')

    const mod = await importFresh()

    expect(mod.missingSupabaseEnvVars).toEqual([])
    expect(mod.supabase).toBeDefined()
  })
})
