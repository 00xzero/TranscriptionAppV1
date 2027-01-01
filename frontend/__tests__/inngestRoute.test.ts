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

/** By the name each is exported under; the callback handlers come as a list, one for each engine. */
const written = Object.entries(jobs).flatMap(([name, job]) => [job].flat().map((one) => [name, one] as const))

test('every background job is served', () => {
  const { functions } = served
  const missing = written.filter(([, job]) => !functions.includes(job)).map(([name]) => name)
  expect(missing).toEqual([])
  expect(functions).toHaveLength(written.length)
})

// A schedule with a month or a weekday in it still looks fine, and stops for the rest of the year.
test('every scheduled job runs as often as it should, all year', () => {
  const schedules = written.flatMap(([, { opts }]) =>
    (opts.triggers ?? []).flatMap((trigger) => ('cron' in trigger ? [[opts.id, trigger.cron]] : [])))
  expect(Object.fromEntries(schedules)).toEqual({
    'handle-transcription-timeouts': '*/10 * * * *',
    'delete-engine-copies': '20 * * * *',
    'delete-accounts': '5 * * * *',
    'retry-waveforms': '40 * * * *',
    'expire-failed-events': '0 3 * * *',
  })
})
