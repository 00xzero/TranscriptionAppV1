/** @vitest-environment node */
// A background job that is written but not served never runs, and nothing says so.
import { expect, test, vi } from 'vitest'

const served = vi.hoisted(() => ({ functions: [] as unknown[] }))
vi.mock('inngest/next', () => ({
  serve: ({ functions }: { functions: unknown[] }) => {
    served.functions = functions
    return {}
  },
}))

import * as jobs from '@/lib/inngest/functions'
import '@/app/api/inngest/route'

test('every background job is served', () => {
  const { functions } = served
  const missing = Object.entries(jobs).filter(([, job]) => !functions.includes(job)).map(([name]) => name)
  expect(missing).toEqual([])
  expect(functions).toHaveLength(Object.keys(jobs).length)
})
