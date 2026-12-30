import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vitest/config'

const file = (name: string) => path.resolve(import.meta.dirname, name)

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^react-virtuoso$/, replacement: file('__mocks__/react-virtuoso.tsx') },
      { find: /^@number-flow\/react$/, replacement: file('__mocks__/number-flow-react.tsx') },
      { find: /^@workos-inc\/authkit-nextjs$/, replacement: file('__mocks__/workos-authkit-nextjs.ts') },
      { find: /^@workos-inc\/authkit-nextjs\/components$/, replacement: file('__mocks__/workos-authkit-nextjs-components.tsx') },
      // Next swaps `server-only` for an empty module on the server; tests run there too.
      { find: /^server-only$/, replacement: 'next/dist/compiled/server-only/empty.js' },
      { find: /^@\/(.*)$/, replacement: file('$1') },
    ],
  },
  test: {
    // The Supabase function's tests are beside it: a copy of this folder is built without them.
    include: ['__tests__/**/*.test.{ts,tsx}', '../infra/supabase/functions/**/*.test.ts'],
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    // Each file still gets a world of its own, at two thirds of the time the
    // default takes. A worker that grows past the limit is replaced.
    pool: 'vmThreads',
    vmMemoryLimit: '1GB',
    // Longer than one wait for something on the page (vitest.setup.ts).
    testTimeout: 20_000,
    // `vi.stubEnv` lasts for one test.
    unstubEnvs: true,
    // Values are written out in full in test names and failures.
    chaiConfig: { truncateThreshold: 0 },
  },
})
