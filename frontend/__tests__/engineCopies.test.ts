/** @vitest-environment node */
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

/** The job that deletes queued copies at the engines: an entry goes only once its copy has. */

import { InngestTestEngine } from '@inngest/test'
import { FakeAdmin } from './helpers/fakeAdmin'

const mockAdmin: { db: FakeAdmin } = { db: new FakeAdmin() }
const mockForget = { soniox: vi.fn(), assemblyai: vi.fn(), elevenlabs: vi.fn() }

vi.mock('@/infra/supabase/admin', () => ({ createAdminClient: () => mockAdmin.db.asClient() }))
vi.mock('@/infra/soniox', () => ({
  startSonioxTranscription: vi.fn(), fetchSonioxTranscription: vi.fn(), fetchSonioxTranscript: vi.fn(), deleteSonioxTranscription: (...a: unknown[]) => mockForget.soniox(...a) }))
vi.mock('@/infra/assemblyai', () => ({
  startAssemblyAITranscription: vi.fn(), fetchAssemblyAITranscript: vi.fn(), deleteAssemblyAITranscript: (...a: unknown[]) => mockForget.assemblyai(...a) }))

vi.mock('@/infra/elevenlabs', () => ({
  startElevenLabsTranscription: vi.fn(), fetchElevenLabsTranscript: vi.fn(), deleteElevenLabsTranscript: (...a: unknown[]) => mockForget.elevenlabs(...a) }))

import { EngineJobMissingError } from '@/infra/engine-errors'
import { deleteEngineCopies } from '@/lib/inngest/functions/delete-engine-copies'

const HOUR = 60 * 60_000
const copy = (engine: string, request_id: string, dueIn = -HOUR) =>
  ({ engine, request_id, due_at: new Date(Date.now() + dueIn).toISOString() })
const left = () => mockAdmin.db.rows('engine_copies_to_delete')
const run = () => new InngestTestEngine({ function: deleteEngineCopies }).execute({
  events: [{ name: 'inngest/scheduled.timer', data: { cron: '20 * * * *' } }],
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  mockAdmin.db = new FakeAdmin()
})
afterEach(() => vi.restoreAllMocks())

test('deletes every copy that is due at its own engine, a few at a time, and then its entry', async () => {
  const ids = Array.from({ length: 12 }, (_, i) => `s-${i}`)
  mockAdmin.db.tables.engine_copies_to_delete = [
    ...ids.map((id) => copy('soniox', id)), copy('assemblyai', 'a-1'), copy('soniox', 'later', HOUR),
  ]
  let running = 0
  let most = 0
  mockForget.soniox.mockImplementation(async () => {
    most = Math.max(most, ++running)
    await new Promise((resolve) => setTimeout(resolve, 1))
    running--
  })

  const { result } = await run()

  expect(result).toEqual({ deleted: 13, failed: 0 })
  expect(mockForget.soniox.mock.calls.flat().sort()).toEqual([...ids].sort())
  expect(mockForget.assemblyai.mock.calls).toEqual([['a-1']])
  expect(most).toBeLessThanOrEqual(5)
  expect(left().map((row) => row.request_id)).toEqual(['later'])
})

test('a copy the engine would not delete stays, is tried once a run, and holds up no other', async () => {
  mockAdmin.db.tables.engine_copies_to_delete = [copy('soniox', 'running', -2 * HOUR), copy('soniox', 'fine')]
  mockForget.soniox.mockImplementation(async (id) => { if (id === 'running') throw new Error('409') })

  const { result } = await run()

  expect(result).toEqual({ deleted: 1, failed: 1 })
  expect(mockForget.soniox).toHaveBeenCalledTimes(2)
  expect(left()).toEqual([expect.objectContaining({ request_id: 'running' })])
  const wait = Date.parse(left()[0].due_at as string) - Date.now()
  expect(wait).toBeGreaterThan(0.75 * HOUR)
  expect(wait).toBeLessThan(HOUR)
})

// ElevenLabs says so of one still being made too, which appears afterwards.
test('a copy the engine says it does not have is looked for again until its job must have ended', async () => {
  const queued = (id: string, hoursAgo: number) => ({ ...copy('elevenlabs', id), created_at: new Date(Date.now() - hoursAgo * HOUR).toISOString() })
  mockAdmin.db.tables.engine_copies_to_delete = [queued('new', 1), queued('old', 25), queued('old but refused', 25), queued('there', 1)]
  mockForget.elevenlabs.mockImplementation(async (id) => {
    if (id === 'old but refused') throw new Error('503')
    if (id !== 'there') throw new EngineJobMissingError('404')
  })

  await run()

  const waits = Object.fromEntries(left().map((row) => [row.request_id, Math.round((Date.parse(row.due_at as string) - Date.now()) / HOUR)]))
  expect(waits).toEqual({ new: 6, 'old but refused': 1 })
})

test('an entry that cannot be updated makes the run fail rather than go round for ever', async () => {
  mockAdmin.db.tables.engine_copies_to_delete = [copy('soniox', 's-1')]
  mockAdmin.db.failingUpdates.add('engine_copies_to_delete')

  const { error } = await run()

  expect(error).toBeTruthy()
  expect(mockForget.soniox).toHaveBeenCalledTimes(1)
})

test('starts no new batch once the time is up', async () => {
  mockAdmin.db.tables.engine_copies_to_delete = Array.from({ length: 6 }, (_, i) => copy('soniox', `s-${i}`))
  const start = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  mockForget.soniox.mockImplementation(async () => { clock.mockReturnValue(start + 201_000) })

  await run()
  clock.mockRestore()

  expect(left()).toHaveLength(1)
})
