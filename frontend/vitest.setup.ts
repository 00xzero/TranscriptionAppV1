import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach, beforeEach, type Mock, vi } from 'vitest'

// How long `findBy…` and `waitFor` keep looking. The usual second is too short on
// a busy machine; a test that finds its element never waits this long.
configure({ asyncUtilTimeout: 5_000 })

// Testing Library cleans up by itself only where test functions are global.
afterEach(() => cleanup())

// Files that share a worker share its settings, so each puts back what it found.
// Nothing may swap the whole object: `vi.stubEnv` would go on changing the old one.
Object.defineProperty(process, 'env', { value: process.env, writable: false, enumerable: true, configurable: true })
const settings = { ...process.env }
afterAll(() => {
  for (const name of Object.keys(process.env)) if (!(name in settings)) delete process.env[name]
  Object.assign(process.env, settings)
})

process.env.NEXT_PUBLIC_RECORDING_DEV_CONTROLS = 'true'

// Polyfill missing DOM APIs in jsdom
if (typeof window !== 'undefined') {
  Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', {
    writable: true,
    value: vi.fn(),
  })
  // jsdom implements no scrolling, so the carousel's paging calls would throw.
  Object.defineProperty(window.HTMLElement.prototype, 'scrollBy', {
    writable: true,
    value: vi.fn(),
  })
  // Radix menus/dropdowns driven by userEvent call the Pointer Capture APIs,
  // which jsdom does not implement. Stub them so components can open in tests.
  for (const method of ['hasPointerCapture', 'setPointerCapture', 'releasePointerCapture'] as const) {
    Object.defineProperty(window.HTMLElement.prototype, method, {
      writable: true,
      value: vi.fn(),
    })
  }
}

beforeEach(async () => {
  const { __resetForTesting: __resetRecordingSession } =
    (await import('@/lib/recording/session')) as typeof import('@/lib/recording/session')
  __resetRecordingSession()
})

// In case any code queries ResizeObserver implicitly
// @ts-ignore
global.ResizeObserver = class {
  observe() { }
  unobserve() { }
  disconnect() { }
}

// Testing Library moves fake timers along by itself only when it finds Jest's.
Object.assign(globalThis, { jest: { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) } })

// Typing is saved after half a second; tests needn't wait that long.
vi.mock('./app/(app)/editor/[id]/utils', async (original) => ({
  ...(await original<typeof import('./app/(app)/editor/[id]/utils')>()),
  SAVE_DEBOUNCE_MS: 10,
}))

// Mock Supabase queries for tests. A query without a stub here rejects with an
// error that names it; `satisfies` catches a stub for one that is gone.
vi.mock('./lib/supabase/queries', async () => {
  const names = Object.keys(await vi.importActual('./lib/supabase/queries'))
  const unstubbed = Object.fromEntries(names.map((name) => [
    name,
    vi.fn(async () => { throw new Error(`${name} has no stub in this test (see vitest.setup.ts)`) }),
  ]))
  const stubs = {
    fetchTranscriptData: vi.fn().mockResolvedValue({
      items: [
        {
          id: 's1',
          start_ms: 0,
          end_ms: 2000,
          text: 'hello world. Hello again.',
          transcript_id: 'p1',
          speaker_id: null,
          is_edited: false,
          is_filler: false,
          algo_version: 'test',
          revision: 0,
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2024-01-01T00:00:00Z',
        },
        {
          id: 's2',
          start_ms: 2000,
          end_ms: 4000,
          text: 'world says hello.',
          transcript_id: 'p1',
          speaker_id: null,
          is_edited: false,
          is_filler: false,
          algo_version: 'test',
          revision: 0,
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2024-01-01T00:00:00Z',
        },
      ],
    }),
    // No stored words by default: cards fall back to spreading words evenly.
    fetchSegmentWordSets: vi.fn().mockResolvedValue([]),
    fetchEditorSegmentSnapshot: vi.fn().mockResolvedValue({ segments: [], speakers: [] }),
    fetchSpeakers: vi.fn().mockResolvedValue([]),
    fetchTranscriptById: vi.fn().mockResolvedValue({
      id: 'p1', title: 'Test Transcript', status: 'completed', project_id: null,
      created_at: '2024-01-01T00:00:00Z', engine: 'deepgram', model: null, engine_model: null,
      duration_seconds: null, meeting_date: null, waveform_status: 'skipped',
    }),
    fetchJobErrors: vi.fn().mockResolvedValue(new Map()),
    fetchTranscriptWaveformStatus: vi.fn().mockResolvedValue('skipped'),
    fetchSegments: vi.fn().mockResolvedValue([]),
    // The editor's guarded writes answer with what they wrote.
    updateTranscriptTitleGuarded: vi.fn(async (id: string, _expected: string | null, title: string | null) => ({ id, title })),
    setTranscriptMeetingDate: vi.fn(async (id: string, _expected: string | null, meeting_date: string | null) => ({ id, meeting_date })),
    setSegmentTexts: vi.fn(async (edits: { segment_id: string; text: string; expected_revision: number }[]) =>
      edits.map((edit) => ({ id: edit.segment_id, text: edit.text, revision: edit.expected_revision }))),
    reassignSegments: vi.fn().mockResolvedValue([]),
    setSpeakerCustomLabel: vi.fn(),
    fetchEditorPeopleContext: vi.fn().mockResolvedValue({ people: [] }),
    createLocalSpeaker: vi.fn(),
    renamePerson: vi.fn(),
    correctSegmentsToPerson: vi.fn(),
    undoCreatedPerson: vi.fn(),
    restoreCreatedPerson: vi.fn(),
    fetchPeopleDirectory: vi.fn().mockResolvedValue({ people: [], organisations: [] }),
    fetchPersonAppearances: vi.fn().mockResolvedValue([]),
    fetchMergePreview: vi.fn(),
    createPerson: vi.fn(),
    setPersonOrganisation: vi.fn(),
    setPersonColor: vi.fn(),
    setPersonHidden: vi.fn(),
    deletePerson: vi.fn(),
    removePersonFromTranscript: vi.fn(),
    mergePeople: vi.fn(),
    renameOrganisation: vi.fn(),
    deleteOrganisation: vi.fn(),
    // Any surface rendering a project card or header reaches for this. Defaulting
    // it to an empty map keeps those tests from hitting an undefined export and
    // silently exercising the hook's error path.
    fetchProjectSpeakerSummaries: vi.fn().mockResolvedValue(new Map()),
    fetchProjectPeople: vi.fn().mockResolvedValue({ people: [], voices: [] }),
    // Tags: none by default, and every write succeeds.
    fetchTagsSnapshot: vi.fn().mockResolvedValue({ tags: [], links: [] }),
    addTranscriptTag: vi.fn().mockResolvedValue(undefined),
    removeTranscriptTag: vi.fn().mockResolvedValue(undefined),
    createTranscriptTag: vi.fn(async (_transcriptId: string, id: string, name: string, color: string) => ({
      tag: { id, user_id: 'u1', name, color, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' },
      outcome: 'created',
    })),
    undoCreatedTag: vi.fn().mockResolvedValue('deleted'),
    renameTag: vi.fn(),
    setTagColor: vi.fn(),
    deleteTag: vi.fn().mockResolvedValue(true),
    mergeTags: vi.fn(),
  } satisfies { [Name in keyof typeof import('./lib/supabase/queries')]?: Mock }
  return { ...unstubbed, ...stubs }
})
