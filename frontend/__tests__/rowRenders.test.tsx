import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FolderOpen } from 'lucide-react'
import ProjectPage from '@/app/(app)/projects/[projectId]/page'
import ProjectsPage from '@/app/(app)/projects/page'
import TranscriptsPage from '@/app/(app)/transcripts/page'
import UnfiledPage from '@/app/(app)/unfiled/page'
import { PeopleListView } from '@/components/People/PeopleListView'
import { PersonDialog } from '@/components/People/PersonDialog'
import { SidebarProjects } from '@/components/SidebarProjects'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PeopleDirectory, Project, TranscriptSummary } from '@/contracts/db'
import { PeopleDirectoryProvider } from '@/lib/people/PeopleDirectoryContext'
import { ProjectsProvider, useProjectsData, useTranscriptsData } from '@/lib/projects/ProjectsProvider'
import {
  fetchPeopleDirectory, fetchPersonAppearances, fetchProjects, fetchTagsSnapshot, fetchTranscriptSummaries,
} from '@/lib/supabase/queries'
import { withLink } from '@/lib/tags/snapshot'
import { TagsProvider, useTags, type TagsStore } from '@/lib/tags/TagsProvider'
import { setTestAuth } from './helpers/auth'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/infra/workos/access-token', () => ({ getAccessToken: vi.fn(async () => 'token'), notifyAccountChanged: vi.fn() }))
vi.mock('@/lib/ModalContext', () => ({ useModal: () => ({ openCaptureModal: vi.fn() }) }))
vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  usePathname: () => '/people',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/lib/supabase/realtime', async () => ({
  ...(await vi.importActual('@/lib/supabase/realtime')),
  useListSignals: () => 'connected',
}))
vi.mock('@/lib/supabase/queries', () => ({
  fetchTranscriptSummaries: vi.fn(),
  fetchProjects: vi.fn(),
  fetchTagsSnapshot: vi.fn(),
  fetchPeopleDirectory: vi.fn(),
  fetchPersonAppearances: vi.fn(),
  fetchProjectSpeakerSummaries: vi.fn(async () => new Map()),
}))

// Each row draws one of these, so its draws are the row's.
const mockDrawn = vi.fn()
vi.mock('@/components/TranscriptActionsMenu', () => ({
  TranscriptActionsMenu: ({ transcriptId }: { transcriptId: string }) => { mockDrawn(transcriptId); return null },
}))
const mockBoxDrawn = vi.fn()
vi.mock('@/components/ui/checkbox', async () => {
  const { Checkbox } = await vi.importActual<typeof import('@/components/ui/checkbox')>('@/components/ui/checkbox')
  return { Checkbox: (props: React.ComponentProps<typeof Checkbox>) => { mockBoxDrawn(props['aria-label']); return <Checkbox {...props} /> } }
})
vi.mock('@/components/ui/avatar', () => ({
  Avatar: ({ children }: { children: React.ReactNode }) => { mockDrawn(children); return null },
}))

// A row of the project tree or the projects table draws its folder, and one of a person's transcripts its Remove.
vi.mock('lucide-react', async () => ({
  ...(await vi.importActual('lucide-react')),
  Folder: () => { mockDrawn('folder'); return null },
  UserMinus: () => { mockDrawn('remove'); return null },
}))

const drawn = () => [...new Set(mockDrawn.mock.calls.map(([id]) => id))]
const STAMP = '2026-12-01T00:00:00Z'
const summary = (id: string, overrides: Partial<TranscriptSummary> = {}): TranscriptSummary => ({
  id, project_id: null, title: id, status: 'completed', source_object_key: `user-1/${id}/audio.webm`, duration_seconds: 60, meeting_date: null, created_at: STAMP, updated_at: STAMP, ...overrides,
})

let rows: TranscriptSummary[]
let store: TagsStore
let refetch: () => Promise<void>
function Probe() {
  store = useTags()
  const { refetchTranscripts } = useTranscriptsData()
  const { refetchProjects } = useProjectsData()
  refetch = async () => { await Promise.all([refetchTranscripts(), refetchProjects()]) }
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
  vi.mocked(fetchTranscriptSummaries).mockImplementation(async () => rows.map((row) => ({ ...row })))
  vi.mocked(fetchProjects).mockResolvedValue([])
  vi.mocked(fetchTagsSnapshot).mockImplementation(async () => ({
    tags: [{ id: 'g1', user_id: 'u1', name: 'Interview', color: '#4F638C', created_at: STAMP, updated_at: STAMP }],
    links: [{ transcript_id: 'one', tag_id: 'g1' }],
  }))
})

describe.each([['/transcripts', TranscriptsPage], ['/unfiled', UnfiledPage]])('the rows of %s', (_name, Page) => {
  beforeEach(async () => {
    render(
      <TooltipProvider>
        <ProjectsProvider><TagsProvider><Probe /><Page /></TagsProvider></ProjectsProvider>
      </TooltipProvider>
    )
    await screen.findByText('three')
    await screen.findByText('Interview')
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
    expect(screen.getAllByText('Interview')).toHaveLength(2)
    expect(drawn()).toEqual(['two'])
  })
})

test('ticking draws only the boxes ticked, and a reload that finds nothing changed draws none', async () => {
  const user = userEvent.setup()
  render(
    <TooltipProvider>
      <ProjectsProvider><TagsProvider><Probe /><TranscriptsPage /></TagsProvider></ProjectsProvider>
    </TooltipProvider>
  )
  await screen.findByText('three')
  await screen.findByText('Interview')
  mockDrawn.mockClear()
  mockBoxDrawn.mockClear()

  await user.click(screen.getByRole('checkbox', { name: 'Select two' }))
  expect(await screen.findByRole('region', { name: 'Selected transcripts' })).toHaveTextContent('1 selected')
  const boxes = () => mockBoxDrawn.mock.calls.map(([label]) => label).filter((label) => !label.startsWith('Select all'))
  expect(boxes()).toEqual(['Select two'])
  await reloadAll()
  expect(boxes()).toEqual(['Select two'])

  await user.click(screen.getByRole('checkbox', { name: 'Select all 3 shown' }))
  expect(boxes().sort()).toEqual(['Select one', 'Select three', 'Select two'])
  // The rest of a row is never drawn again for a tick, or thousands at once would take seconds.
  expect(drawn()).toEqual([])
})

test('starting a transcript redraws only its own row', async () => {
  const user = userEvent.setup()
  Object.defineProperty(global, 'fetch', { configurable: true, writable: true, value: vi.fn(() => new Promise(() => {})) })
  render(
    <TooltipProvider>
      <ProjectsProvider><TagsProvider><Probe /><TranscriptsPage /></TagsProvider></ProjectsProvider>
    </TooltipProvider>
  )
  await screen.findByText('three')
  await waitFor(() => expect(store.loaded).toBe(true))
  mockDrawn.mockClear()
  await user.click(screen.getByRole('button', { name: 'Start transcribing two' }))
  expect(await screen.findByText('Starting…')).toBeInTheDocument()
  expect(drawn()).toEqual(['two'])
  Reflect.deleteProperty(global, 'fetch')
})

test('a person row redraws only when that person changed', async () => {
  const names = { a: 'Ada Lovelace', b: 'Grace Hopper' }
  const directory = (): PeopleDirectory => ({
    people: Object.entries(names).map(([id, name]) => ({
      id, name, user_id: 'u1', organisation_id: null, organisation_name: null, preferred_color: '#4F638C', hidden: false,
      created_at: STAMP, updated_at: STAMP, transcript_count: 1, last_meeting_date: null, last_undated_at: STAMP,
    })),
    organisations: [],
  })
  vi.mocked(fetchPeopleDirectory).mockImplementation(async () => directory())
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

  // Another order moves the rows, and draws none again.
  await userEvent.click(screen.getByRole('button', { name: 'Name' }))
  expect(screen.getAllByTestId(/^person-row-/).map((row) => row.dataset.testid)).toEqual(['person-row-b', 'person-row-a'])
  expect(drawn()).toEqual([])

  names.b = 'Grace Murray'
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(screen.getByText('Grace Murray')).toBeInTheDocument()
  expect(drawn()).toEqual(['GM'])
})

test("a row of a person's transcripts redraws only when that transcript changed", async () => {
  const user = userEvent.setup()
  const titles = { one: 'First', two: 'Second' }
  vi.mocked(fetchPeopleDirectory).mockResolvedValue({
    people: [{
      id: 'a', name: 'Ada Lovelace', user_id: 'u1', organisation_id: null, organisation_name: null, preferred_color: '#4F638C',
      hidden: false, created_at: STAMP, updated_at: STAMP, transcript_count: 2, last_meeting_date: null, last_undated_at: STAMP,
    }],
    organisations: [],
  })
  vi.mocked(fetchPersonAppearances).mockImplementation(async () => Object.entries(titles).map(([id, title], day) => ({
    transcript_id: id, title, project_id: null, meeting_date: `2026-12-0${day + 1}`, created_at: STAMP, talk_ms: 1000, transcript_talk_ms: 2000,
  })))
  render(
    <TooltipProvider>
      <ProjectsProvider><PeopleDirectoryProvider><PersonDialog personId="a" /></PeopleDirectoryProvider></ProjectsProvider>
    </TooltipProvider>
  )
  await screen.findByRole('link', { name: 'Second' })
  mockDrawn.mockClear()
  const shown = () => screen.getAllByTestId(/^appearance-/).map((row) => row.dataset.testid)
  // The dialog's own heading draws an avatar too.
  const removes = () => mockDrawn.mock.calls.filter(([what]) => what === 'remove').length

  expect(shown()).toEqual(['appearance-two', 'appearance-one'])
  // Another order, a box over the dialog, and a reload that finds the same.
  await user.click(screen.getByRole('button', { name: 'Transcript' }))
  expect(shown()).toEqual(['appearance-one', 'appearance-two'])
  await user.click(screen.getByRole('button', { name: 'Rename person' }))
  await user.keyboard('{Escape}')
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(removes()).toBe(0)

  titles.two = 'Third'
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  expect(await screen.findByRole('link', { name: 'Third' })).toBeInTheDocument()
  expect(removes()).toBe(1)
})

test('a row of the project tree redraws only when that project changed', async () => {
  const project = (id: string, name: string): Project => ({
    id, name, user_id: 'u1', parent_id: null, deleting_at: null, created_at: STAMP, updated_at: STAMP,
  })
  const projects = [project('p1', 'Research'), project('p2', 'Studio')]
  vi.mocked(fetchProjects).mockImplementation(async () => projects.map((row) => ({ ...row })))
  rows = [summary('one', { project_id: 'p1' })]
  render(
    <TooltipProvider>
      <ProjectsProvider>
        <TagsProvider><Probe /></TagsProvider>
        <SidebarProjects
          item={{ label: 'Projects', icon: FolderOpen, href: '/projects', at: () => null }}
          pathname="/"
          isCollapsed={false}
          labelClass=""
        />
      </ProjectsProvider>
    </TooltipProvider>
  )
  await screen.findByRole('link', { name: 'Research 1 transcript' })
  mockDrawn.mockClear()

  await reloadAll()
  expect(mockDrawn).not.toHaveBeenCalled()

  rows = [...rows, summary('two', { project_id: 'p2' })]
  await reloadAll()
  expect(screen.getByRole('link', { name: 'Studio 1 transcript' })).toBeInTheDocument()
  expect(mockDrawn).toHaveBeenCalledTimes(1)
})

test('a row of the projects table redraws only when that project changed', async () => {
  const project = (id: string, name: string): Project => ({
    id, name, user_id: 'u1', parent_id: null, deleting_at: null, created_at: STAMP, updated_at: STAMP,
  })
  let projects = [project('p1', 'Research'), project('p2', 'Studio')]
  vi.mocked(fetchProjects).mockImplementation(async () => projects.map((row) => ({ ...row })))
  rows = [summary('one', { project_id: 'p1' })]
  render(
    <TooltipProvider>
      <ProjectsProvider><TagsProvider><Probe /><ProjectsPage /></TagsProvider></ProjectsProvider>
    </TooltipProvider>
  )
  await screen.findByRole('link', { name: 'Research' })
  mockDrawn.mockClear()

  await reloadAll()
  expect(mockDrawn).not.toHaveBeenCalled()

  rows = [...rows, summary('two', { project_id: 'p2' })]
  await reloadAll()
  expect(mockDrawn).toHaveBeenCalledTimes(1)

  projects = [projects[0], { ...projects[1], name: 'Workshop' }]
  await reloadAll()
  expect(screen.getByRole('link', { name: 'Workshop' })).toBeInTheDocument()
  expect(mockDrawn).toHaveBeenCalledTimes(2)
})

test("renaming a project draws none of its page's transcripts again: they don't show its name", async () => {
  let name = 'Research'
  vi.mocked(fetchProjects).mockImplementation(async () => [{
    id: 'p1', name, user_id: 'u1', parent_id: null, deleting_at: null, created_at: STAMP, updated_at: STAMP,
  }])
  rows = rows.map((row) => ({ ...row, project_id: 'p1' }))
  render(
    <TooltipProvider>
      <ProjectsProvider><TagsProvider><Probe /><ProjectPage /></TagsProvider></ProjectsProvider>
    </TooltipProvider>
  )
  await screen.findByText('three')
  await screen.findByText('Interview')
  mockDrawn.mockClear()

  name = 'Fieldwork'
  await reloadAll()
  expect(screen.getByRole('heading', { level: 1, name: 'Fieldwork' })).toBeInTheDocument()
  expect(drawn()).toEqual([])
})

test('hiding the Project column draws each row once', async () => {
  const user = userEvent.setup()
  vi.mocked(fetchProjects).mockResolvedValue([{
    id: 'p1', name: 'Research', user_id: 'u1', parent_id: null, deleting_at: null, created_at: STAMP, updated_at: STAMP,
  }])
  rows = rows.map((row) => ({ ...row, project_id: 'p1' }))
  render(
    <TooltipProvider>
      <ProjectsProvider><TagsProvider><Probe /><TranscriptsPage /></TagsProvider></ProjectsProvider>
    </TooltipProvider>
  )
  await screen.findByText('Interview')
  await user.click(screen.getByRole('button', { name: 'Columns' }))
  mockDrawn.mockClear()

  await user.click(await screen.findByRole('menuitemcheckbox', { name: /^Project/ }))
  expect(screen.queryByRole('columnheader', { name: 'Project', hidden: true })).not.toBeInTheDocument()
  expect(mockDrawn.mock.calls.map(([id]) => id).sort()).toEqual(['one', 'three', 'two'])
})
