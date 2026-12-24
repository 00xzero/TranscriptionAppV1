/** @vitest-environment node */
import { expect, type Mock, test, vi } from 'vitest'

/** The job that asks again for waveforms that failed or never came. */

import { InngestTestEngine } from '@inngest/test'
import { FakeAdmin, type Row } from './helpers/fakeAdmin'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))

import { retryWaveforms } from '@/lib/inngest/functions/retry-waveforms'

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString()
const transcript = (id: string, over: Partial<Row> = {}): Row => ({
  id, user_id: 'u', status: 'completed', source_object_key: `u/${id}/a.m4a`,
  waveform_status: 'error', waveform_retries: 0, updated_at: hoursAgo(2), ...over,
})
const row = (id: string) => mockAdmin.db.rows('transcripts').find((found) => found.id === id)
const request = (id: string, retry = 0) => ({
  name: 'waveform/requested',
  id: `waveform:${id}:u/${id}/a.m4a${retry ? `:retry:${retry}` : ''}`,
  data: { transcriptId: id, userId: 'u', sourceObjectKey: `u/${id}/a.m4a`, ...(retry && { retry }) },
})

async function run(rows: Row[], found?: unknown) {
  mockAdmin.db = new FakeAdmin()
  mockAdmin.db.tables.transcripts.push(...rows)
  const { ctx, result } = await new InngestTestEngine({ function: retryWaveforms }).execute({
    events: [{ name: 'inngest/scheduled.timer', data: { cron: '40 * * * *' } }],
    steps: [
      { id: 'request-waveforms', handler: () => ({ ids: [] }) },
      ...(found ? [{ id: 'find-missing-waveforms', handler: () => found }] : []),
    ],
  })
  return { result, sent: (ctx.step.sendEvent as unknown as Mock).mock.calls.flatMap(([, events]) => events) }
}

test('asks again for a failed or stuck waveform, under a new id', async () => {
  const { sent } = await run([transcript('failed'), transcript('stuck', { waveform_status: 'processing' })])

  expect(sent).toEqual([request('failed', 1), request('stuck', 1)])
  expect(row('failed')).toEqual(expect.objectContaining({ waveform_status: 'pending', waveform_retries: 1 }))
})

test('sends a pending one again under the id it had, spending no retry', async () => {
  const { sent } = await run([
    transcript('first', { waveform_status: 'pending' }),
    transcript('third', { waveform_status: 'pending', waveform_retries: 3 }),
  ])

  expect(sent).toEqual([request('first'), request('third', 3)])
  expect(row('first')?.waveform_retries).toBe(0)
})

test.each([
  ['retry 1', 0, 0.9, false], ['retry 1', 0, 1.1, true],
  ['retry 2', 1, 5.9, false], ['retry 2', 1, 6.1, true],
  ['retry 3', 2, 23.9, false], ['retry 3', 2, 24.1, true],
  ['no retry after three', 3, 1000, false],
])('%s: with %i done, after %d hours', async (_case, waveform_retries, hours, asked) => {
  const { sent } = await run([transcript('t', { waveform_retries, updated_at: hoursAgo(hours) })])
  expect(sent).toHaveLength(asked ? 1 : 0)
})

test('many that are not due yet hold up none that is', async () => {
  const early = Array.from({ length: 100 }, (_, i) => transcript(`early-${i}`, { waveform_retries: 2, updated_at: hoursAgo(10) }))
  const { sent } = await run([...early, transcript('due')])
  expect(sent).toEqual([request('due', 1)])
})

test('leaves alone what is ready, was never asked for, has no file or is not finished', async () => {
  const { sent } = await run([
    transcript('ready', { waveform_status: 'ready' }),
    transcript('skipped', { waveform_status: 'skipped' }),
    transcript('no-file', { source_object_key: null }),
    transcript('running', { status: 'processing' }),
  ])
  expect(sent).toEqual([])
})

test('one that moved on since it was read is not asked for', async () => {
  const read = transcript('t')
  const { sent } = await run([{ ...read, waveform_status: 'ready' }], { unsent: [], failed: [read] })
  expect(sent).toEqual([])
  expect(row('t')?.waveform_status).toBe('ready')
})
