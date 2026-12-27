import { beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProjectPage from '@/app/(app)/projects/[projectId]/page'
import UnfiledPage from '@/app/(app)/unfiled/page'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Tag } from '@/contracts/db'
import {
  addTranscriptTag,
  createTranscriptTag,
  fetchTagsSnapshot,
} from '@/lib/supabase/queries'
import { TagsProvider } from '@/lib/tags/TagsProvider'
import { makeProject, makeTranscript, NOTHING_STARTING, projectProviderData, transcriptProviderData } from '../projects/fixtures'

vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ userId: 'app-user-a' }) }))
vi.mock('@/components/ui/toaster', () => ({ toast: vi.fn() }))

const mockUseProjectsData = vi.fn()
const mockUseTranscriptsData = vi.fn()
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
  useTranscriptsData: () => mockUseTranscriptsData(),
  useTranscriptStarts: () => NOTHING_STARTING,
}))
vi.mock('next/navigation', async () => ({
  useParams: () => ({ projectId: 'current' }),
  useRouter: () => ({ replace: vi.fn() }),
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  useSearchParams: (await import('../helpers/locationSearchParams')).useLocationSearchParams,
}))

const tag = (id: string, name: string, color = '#4F638C'): Tag => ({
  id, user_id: 'u1', name, color, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z',
})
const INTERVIEW = tag('g1', 'Interview')
const RESEARCH = tag('g2', 'Research', '#7C3AED')
const STANDUP = tag('g3', 'Stand-up', '#C73E1D')
const ELSEWHERE = tag('g4', 'Elsewhere', '#0D9488')
const SNAPSHOT = {
  tags: [INTERVIEW, RESEARCH, STANDUP, ELSEWHERE],
  links: [
    { transcript_id: 't1', tag_id: 'g1' },
    { transcript_id: 't1', tag_id: 'g2' },
    { transcript_id: 't2', tag_id: 'g2' },
    { transcript_id: 't4', tag_id: 'g4' },
  ],
}

function setUp() {
  const project = makeProject({ id: 'current', name: 'Current' })
  const transcripts = [
    makeTranscript({ id: 't1', project_id: 'current', title: 'Kickoff', updated_at: '2026-10-03T00:00:00Z' }),
    makeTranscript({ id: 't2', project_id: 'current', title: 'Review', updated_at: '2026-10-02T00:00:00Z' }),
    makeTranscript({ id: 't3', project_id: 'current', title: 'Retro', updated_at: '2026-10-01T00:00:00Z' }),
    makeTranscript({ id: 't4', project_id: null, title: 'Unfiled one' }),
  ]
  mockUseProjectsData.mockReturnValue(projectProviderData([project]))
  mockUseTranscriptsData.mockReturnValue(transcriptProviderData(transcripts))
  vi.mocked(fetchTagsSnapshot).mockResolvedValue(SNAPSHOT)
}

function renderPage() {
  return render(
    <TooltipProvider>
      <TagsProvider>
        <ProjectPage />
      </TagsProvider>
    </TooltipProvider>
  )
}

const row = (id: string) => screen.getByTestId(`transcript-row-${id}`)

beforeEach(() => {
  vi.clearAllMocks()
  window.history.replaceState(null, '', '/projects/current')
  setUp()
})

test('rows show their tags as chips', async () => {
  renderPage()
  await waitFor(() => expect(within(row('t1')).getByText('Interview')).toBeInTheDocument())
  expect(within(row('t1')).getByText('Research')).toBeInTheDocument()
  expect(within(row('t2')).getByText('Research')).toBeInTheDocument()
  expect(within(row('t3')).queryByText('Interview')).not.toBeInTheDocument()
})

test('Tags… opens the tag box with focus in its search, and choices write at once', async () => {
  const user = userEvent.setup()
  renderPage()
  await waitFor(() => expect(within(row('t3')).getByRole('button', { name: 'More options for Retro' })).toBeInTheDocument())
  await user.click(within(row('t3')).getByRole('button', { name: 'More options for Retro' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Tags…' }))

  const search = await screen.findByRole('combobox', { name: 'Search or create a tag' })
  await waitFor(() => expect(search).toHaveFocus())
  await user.type(search, 'stand{Enter}')
  expect(addTranscriptTag).toHaveBeenCalledWith('t3', 'g3')
  await waitFor(() => expect(within(row('t3')).getByText('Stand-up')).toBeInTheDocument())

  await user.type(search, 'Planning{Enter}')
  expect(createTranscriptTag).toHaveBeenCalledWith('t3', expect.any(String), 'Planning', expect.any(String))
  await waitFor(() => expect(within(row('t3')).getByText('Planning')).toBeInTheDocument())
})

test('closing the tag box gives focus back to the row’s ⋯ button', async () => {
  const user = userEvent.setup()
  renderPage()
  const more = await within(row('t3')).findByRole('button', { name: 'More options for Retro' })
  await user.click(more)
  await user.click(await screen.findByRole('menuitem', { name: 'Tags…' }))
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Search or create a tag' })).toHaveFocus())
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Search or create a tag' })).not.toBeInTheDocument())
  expect(more).toHaveFocus()
})

test('clicking elsewhere only closes the tag box, and gives focus back to the row’s ⋯ button', async () => {
  // The page under the box takes no clicks, which user-event would refuse to make.
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  renderPage()
  const more = await within(row('t3')).findByRole('button', { name: 'More options for Retro' })
  await user.click(more)
  await user.click(await screen.findByRole('menuitem', { name: 'Tags…' }))
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Search or create a tag' })).toHaveFocus())
  await user.click(document.body)
  await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Search or create a tag' })).not.toBeInTheDocument())
  await waitFor(() => expect(more).toHaveFocus())
})

test('after a failed first load, Retry brings the tag box back and a new tag shows at once', async () => {
  const user = userEvent.setup()
  vi.mocked(fetchTagsSnapshot).mockReset().mockRejectedValueOnce({ code: '', message: 'Failed to fetch' })
    .mockResolvedValue(SNAPSHOT)
  renderPage()
  const more = await within(row('t3')).findByRole('button', { name: 'More options for Retro' })
  await user.click(more)
  await user.click(await screen.findByRole('menuitem', { name: 'Tags…' }))
  expect(await screen.findByText('Couldn’t load your tags.')).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Retry' }))
  const search = await screen.findByRole('combobox', { name: 'Search or create a tag' })
  await user.type(search, 'Planning{Enter}')
  await waitFor(() => expect(within(row('t3')).getByText('Planning')).toBeInTheDocument())
})

test('a project’s page filters by tag, and its heading says how many are left', async () => {
  const user = userEvent.setup()
  renderPage()
  await screen.findByText('Interview')
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  // They are all in this project.
  expect(screen.queryByRole('menuitem', { name: 'Project' })).not.toBeInTheDocument()
  await user.click(await screen.findByRole('menuitem', { name: 'Tag' }))
  await user.click(await screen.findByRole('menuitemcheckbox', { name: /^Research/ }))
  await user.keyboard('{Escape}')
  expect(screen.queryByTestId('transcript-row-t3')).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('2 of 3 transcripts')
})

test('Unfiled filters by its own transcripts\' tags', async () => {
  const user = userEvent.setup()
  mockUseTranscriptsData.mockReturnValue(transcriptProviderData([
    makeTranscript({ id: 't1', project_id: 'current', title: 'Kickoff' }),
    makeTranscript({ id: 't4', project_id: null, title: 'Unfiled one' }),
    makeTranscript({ id: 't5', project_id: null, title: 'Unfiled two' }),
  ]))
  render(<TooltipProvider><TagsProvider><UnfiledPage /></TagsProvider></TooltipProvider>)

  await screen.findByText('Elsewhere')
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  // Every transcript here is in no project.
  expect(screen.queryByRole('menuitem', { name: 'Project' })).not.toBeInTheDocument()
  await user.click(await screen.findByRole('menuitem', { name: 'Tag' }))
  await user.click(await screen.findByRole('menuitemcheckbox', { name: /^Elsewhere/ }))
  expect(row('t4')).toBeInTheDocument()
  expect(screen.queryByTestId('transcript-row-t5')).not.toBeInTheDocument()
})
