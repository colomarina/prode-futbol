import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react-swc'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.js'],
    include: ['src/**/*.{test,spec}.{js,jsx}'],
    coverage: {
      provider: 'v8',
      // `src/` es TypeScript: medir solo `.js`/`.jsx` dejaba afuera casi todo.
      // `types/database.ts` lo genera Supabase y `main.tsx` solo monta la app.
      include: ['src/**/*.{ts,tsx,js,jsx}'],
      exclude: [
        'src/**/*.{test,spec}.{ts,tsx,js,jsx}',
        'src/test/**',
        'src/main.tsx',
        'src/types/database.ts',
      ],
    },
  },
})
