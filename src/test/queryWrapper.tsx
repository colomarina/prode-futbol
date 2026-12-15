import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

/**
 * Un `QueryClient` nuevo por test, sin reintentos y sin que el cache se borre a
 * mitad del test: con `retry` un error tarda en llegar y con el `gcTime` por
 * defecto una query sin observadores puede desaparecer antes del `expect`.
 */
export const createQueryWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })

  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )

  return { wrapper, queryClient }
}
