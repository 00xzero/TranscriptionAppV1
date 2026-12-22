import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import TranscriptsPage from '@/app/(app)/transcripts/page'
import ProjectsPage from '@/app/(app)/projects/page'
import { PeopleListView } from '@/components/People/PeopleListView'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PeopleDirectory, TranscriptSummary } from '@/contracts/db'
import { PeopleDirectoryProvider } from '@/lib/people/PeopleDirectoryContext'
import { ProjectsProvider, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import {
  fetchPeopleDirectory, fetchProjects, fetchTags, fetchTranscriptSummaries, fetchTranscriptTags,
} from '@/lib/supabase/queries'
import { withLink } from '@/lib/tags/snapshot'
import { TagsProvider, useTags, type TagsStore } from '@/lib/tags/TagsProvider'
import { setTestAuth } from './helpers/auth'

jest.mock('@/lib/auth/AuthProvider', () => require('@/__tests__/helpers/auth').authProviderMock)
jest.mock('@/infra/workos/access-token', () => ({ getAccessToken: jest.fn(async () => 'token'), notifyAccountChanged: jest.fn() }))
jest.mock('@/lib/ModalContext', () => ({ useModal: () => ({ openCaptureModal: jest.fn() }) }))
jest.mock('next/navigation', () => ({
  usePathname: () => '/people',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
jest.mock('@/lib/supabase/realtime', () => ({
  ...jest.requireActual('@/lib/supabase/realtime'),
  useListSignals: () => 'connected',
}))
jest.mock('@/lib/supabase/queries', () => ({
  fetchTranscriptSummaries: jest.fn(),
  fetchProjects: jest.fn(),
  fetchTags: jest.fn(),
  fetchTranscriptTags: jest.fn(),
  fetchPeopleDirectory: jest.fn(),
}))

// Each row draws one of these, so its draws are the row's.
const mockDrawn = jest.fn()
jest.mock('@/components/TranscriptActionsMenu', () => ({
  TranscriptActionsMenu: ({ transcriptId }: { transcriptId: string }) => { mockDrawn(transcriptId); return null },
}))
jest.mock('@/components/ui/avatar', () => ({
  Avatar: ({ children }: { children: React.ReactNode }) => { mockDrawn(children); return null },
}))

const drawn = () => [...new Set(mockDrawn.mock.calls.map(([id]) => id))]
const STAMP = '2026-12-01T00:00:00Z'
const summary = (id: string, overrides: Partial<TranscriptSummary> = {}): TranscriptSummary => ({
  id, project_id: null, title: id, status: 'completed', duration_seconds: 60, created_at: STAMP, updated_at: STAMP, ...overrides,
})

let rows: TranscriptSummary[]
let store: TagsStore
let refetch: () => Promise<void>
function Probe() {
  store = useTags()
  refetch = useTranscriptsData().refetchTranscripts
  return null
}

const reloadAll = () => act(async () => {
  window.dispatchEvent(new Event('focus'))
  await refetch()
})

beforeEach(() => {
  setTestAuth({ userId: 'user-a', ready: true })
  rows = [summary('one'), summary('two', { status: 'created' }), summary('three', { status: 'created' })]
  // Every read is new objects, as from the database.
  jest.mocked(fetchTranscriptSummaries).mockImplementation(async () => rows.map((row) => ({ ...row })))
  jest.mocked(fetchProjects).mockResolvedValue([])
  jest.mocked(fetchTags).mockImplementation(async () => [
    { id: 'g1', user_id: 'u1', name: 'Interview', color: '#4F638C', created_at: STAMP, updated_at: STAMP },
  ])
  jest.mocked(fetchTranscriptTags).mockImplementation(async () => [{ transcript_id: 'one', tag_id: 'g1' }])
})

describe.each([['/transcripts', TranscriptsPage], ['Unfiled', ProjectsPage]])('the rows of %s', (_name, Page) => {
  beforeEach(async () => {
    render(
      <TooltipProvider>
        <ProjectsProvider><TagsProvider><Probe /><Page /></TagsProvider></ProjectsProvider>
      </TooltipProvider>
    )
    await screen.findByText('three')
    await waitFor(() => expect(screen.getAllByText('Interview')).toHaveLength(2))
    mockDrawn.mockClear()
  })

  test('stay as they are through a reload that finds nothing changed', async () => {
    await reloadAll()
    expect(fetchTranscriptSummaries).toHaveBeenCalled()
    expect(drawn()).toEqual([])
  })

  test('only the changed one redraws', async () => {
    rows = rows.map((row) => (row.id === 'two' ? { ...row, title: 'Renamed' } : row))
    await reloadAll()
    expect(screen.getByText('Renamed')).toBeInTheDocument()
    expect(drawn()).toEqual(['two'])
  })

  test('only the tagged one redraws', async () => {
    await act(() => store.write({ edit: (s) => withLink(s, 'two', 'g1', true), send: async () => undefined }))
    expect(screen.getAllByText('Interview')).toHaveLength(3)
    expect(drawn()).toEqual(['two'])
  })
})

test('starting a transcript redraws only its own row', async () => {
  const user = userEvent.setup()
  Object.defineProperty(global, 'fetch', { configurable: true, writable: true, value: jest.fn(() => new Promise(() => {})) })
  render(
    <TooltipProvider>
      <ProjectsProvider><TagsProvider><Probe /><TranscriptsPage /></TagsProvider></ProjectsProvider>
    </TooltipProvider>
  )
  await screen.findByText('three')
  await waitFor(() => expect(store.loaded).toBe(true))
  mockDrawn.mockClear()
  await user.click(screen.getAllByRole('button', { name: 'Transcribe' })[0])
  expect(await screen.findByRole('button', { name: 'Transcribing...' })).toBeDisabled()
  expect(drawn()).toEqual(['two'])
  Reflect.deleteProperty(global, 'fetch')
})

test('a person row redraws only when that person changed', async () => {
  const names = { a: 'Ada Lovelace', b: 'Grace Hopper' }
  const directory = (): PeopleDirectory => ({
    people: Object.entries(names).map(([id, name]) => ({
      id, name, user_id: 'u1', organisation_id: null, organisation_name: null, preferred_color: '#4F638C', hidden: false,
      created_at: STAMP, updated_at: STAMP, transcript_count: 1, last_seen_at: STAMP,
    })),
    organisations: [],
  })
  jest.mocked(fetchPeopleDirectory).mockImplementation(async () => directory())
  render(
    <TooltipProvider>
      <ProjectsProvider><PeopleDirectoryProvider><PeopleListView /></PeopleDirectoryProvider></ProjectsProvider>
    </TooltipProvider>
  )
  await screen.findByText('Ada Lovelace')
  mockDrawn.mockClear()

  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(fetchPeopleDirectory).toHaveBeenCalledTimes(2)
  expect(drawn()).toEqual([])

  names.b = 'Grace Murray'
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(screen.getByText('Grace Murray')).toBeInTheDocument()
  expect(drawn()).toEqual(['GM'])
})
