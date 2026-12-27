import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FolderOpen } from 'lucide-react'
import { SidebarProjects } from '@/components/SidebarProjects'
import type { NavItem } from '@/components/SidebarRow'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SIDEBAR_PROJECTS_OPEN_KEY } from '@/lib/constants'
import { makeProject, makeTranscript, projectProviderData, transcriptProviderData } from './fixtures'

// jsdom can't follow a link, so these go nowhere.
vi.mock('@/lib/recording/guardedNavigation', () => ({
  GuardedLink: ({ onClick, ...props }: React.ComponentProps<'a'>) => (
    <a {...props} onClick={(event) => { event.preventDefault(); onClick?.(event) }} />
  ),
}))

const mockUseProjectsData = vi.fn()
const mockUseTranscriptsData = vi.fn()

vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => mockUseProjectsData(),
  useTranscriptsData: () => mockUseTranscriptsData(),
}))

const projects = [
  makeProject({ id: 'client', name: 'Client Research' }),
  makeProject({ id: 'discovery', name: 'Discovery Calls', parent_id: 'client' }),
  makeProject({ id: 'interviews', name: 'User Interviews', parent_id: 'client' }),
  makeProject({ id: 'deep', name: 'Follow-ups', parent_id: 'interviews' }),
  makeProject({ id: 'podcast', name: 'Podcast Episodes' }),
  makeProject({ id: 'gone', name: 'Gone', deleting_at: '2026-09-14T12:00:00Z' }),
]
const transcripts = ['client', 'discovery', 'discovery', 'deep', 'podcast', null].map((project_id, n) =>
  makeTranscript({ id: `t${n}`, project_id })
)
const item: NavItem = {
  label: 'Projects',
  icon: FolderOpen,
  href: '/projects',
  at: (pathname) => (pathname === '/projects' ? 'page' : pathname === '/' ? null : 'beneath'),
}

type Options = {
  collapsed?: boolean
  projectData?: Partial<Omit<ReturnType<typeof projectProviderData>, 'projectError'>> & { projectError?: Error | null }
  transcriptData?: Partial<ReturnType<typeof transcriptProviderData>>
}

function setup(pathname: string, { collapsed = false, projectData, transcriptData }: Options = {}) {
  mockUseProjectsData.mockReturnValue({ ...projectProviderData(projects), ...projectData })
  mockUseTranscriptsData.mockReturnValue({ ...transcriptProviderData(transcripts), ...transcriptData })
  const ui = (path: string, isCollapsed: boolean) => (
    <TooltipProvider>
      <SidebarProjects item={item} pathname={path} isCollapsed={isCollapsed} labelClass="" />
    </TooltipProvider>
  )
  const { rerender } = render(ui(pathname, collapsed))
  return { user: userEvent.setup(), show: (path: string, isCollapsed = collapsed) => rerender(ui(path, isCollapsed)) }
}

/** A phone's width, where the sidebar is icons only. */
function onPhone() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === 'not all and (min-width: 48rem)', addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
}

const tree = () => screen.getByRole('list', { name: 'Project tree' })
const link = (name: RegExp) => within(tree()).getByRole('link', { name })
const names = () => within(tree()).getAllByRole('link').map((row) => row.getAttribute('title') ?? 'Unfiled')
const button = (name: string) => screen.getByRole('button', { name })

beforeEach(() => { localStorage.clear() })
afterEach(() => { vi.unstubAllGlobals() })

describe('the tree under Projects', () => {
  test('starts with Unfiled, and counts what is in the sub-projects too', () => {
    setup('/')

    expect(names()).toEqual(['Unfiled', 'Client Research', 'Podcast Episodes'])
    expect(link(/Unfiled/)).toHaveAttribute('href', '/unfiled')
    expect(link(/Unfiled/)).toHaveAccessibleName('Unfiled 1 transcript')
    expect(link(/Client Research/)).toHaveAccessibleName('Client Research 4 transcripts')
    expect(link(/Podcast/)).toHaveAttribute('href', '/projects/podcast')
  })

  test('opens the folders above the project being read, and marks only its row', () => {
    setup('/projects/interviews')

    expect(names()).toEqual(['Unfiled', 'Client Research', 'Discovery Calls', 'User Interviews', 'Podcast Episodes'])
    expect(link(/User Interviews/)).toHaveAttribute('aria-current', 'page')
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(1)
  })

  test('stops indenting before a name has no room left', () => {
    const chain = Array.from({ length: 12 }, (_, n) =>
      makeProject({ id: `p${n}`, name: `Level ${n}`, parent_id: n ? `p${n - 1}` : null }))
    setup('/projects/p11', { projectData: projectProviderData(chain) })
    const indent = (name: RegExp) => link(name).closest('li')!.style.paddingLeft
    expect(indent(/Level 4/)).toBe('64px')
    expect(indent(/Level 11/)).toBe(indent(/Level 5/))
  })

  test('marks Unfiled when it is the page', () => {
    setup('/unfiled')
    expect(link(/Unfiled/)).toHaveAttribute('aria-current', 'page')
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(1)
  })

  test('marks Projects itself once the row being read is folded away', async () => {
    const { user } = setup('/projects/interviews')
    await user.click(button('Collapse Client Research'))

    expect(names()).toEqual(['Unfiled', 'Client Research', 'Podcast Episodes'])
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('aria-current', 'true')

    await user.click(button('Expand Client Research'))
    expect(screen.getByRole('link', { name: 'Projects' })).not.toHaveAttribute('aria-current')
  })

  test('closes, and stays closed the next time', async () => {
    const { user } = setup('/projects/interviews')
    await user.click(button('Hide project list'))

    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(localStorage.getItem(SIDEBAR_PROJECTS_OPEN_KEY)).toBe('false')
    expect(button('Show project list')).toHaveAttribute('aria-expanded', 'false')
    // Nothing else says where the reader is now.
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('aria-current', 'true')
  })

  test('starts closed where it was left closed', async () => {
    localStorage.setItem(SIDEBAR_PROJECTS_OPEN_KEY, 'false')
    const { user } = setup('/')
    expect(screen.queryByRole('list')).not.toBeInTheDocument()

    await user.click(button('Show project list'))
    expect(tree()).toBeInTheDocument()
    expect(localStorage.getItem(SIDEBAR_PROJECTS_OPEN_KEY)).toBe('true')
  })

  test('shows no numbers until they are known', () => {
    setup('/', { transcriptData: { transcripts: [], transcriptsLoading: true } })
    expect(link(/Unfiled/)).toHaveAccessibleName('Unfiled')
    expect(link(/Client Research/)).toHaveAccessibleName('Client Research')
  })

  test('keeps Unfiled in reach when the projects could not be loaded, and tries again', async () => {
    const refetchProjects = vi.fn().mockResolvedValue(undefined)
    const { user } = setup('/', {
      projectData: { ...projectProviderData([]), projectError: new Error('offline'), refetchProjects },
    })
    expect(names()).toEqual(['Unfiled'])
    expect(tree()).toHaveTextContent('We couldn’t load your projects.')

    await user.click(button('Try again'))
    expect(refetchProjects).toHaveBeenCalledTimes(1)
  })
})

describe('its search', () => {
  test('opens from the magnifying glass, even with the list closed, ready to type in', async () => {
    localStorage.setItem(SIDEBAR_PROJECTS_OPEN_KEY, 'false')
    const { user } = setup('/')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

    await user.click(button('Search projects'))
    expect(screen.getByRole('textbox', { name: 'Search projects' })).toHaveFocus()

    await user.keyboard('follow')
    expect(names()).toEqual(['Client Research', 'User Interviews', 'Follow-ups'])

    await user.clear(screen.getByRole('textbox'))
    await user.keyboard('zzz')
    expect(screen.getByRole('status')).toHaveTextContent('No matching projects.')

    await user.click(button('Clear search'))
    expect(names()).toEqual(['Unfiled', 'Client Research', 'Podcast Episodes'])
    expect(screen.getByRole('textbox')).toHaveFocus()
  })

  test('Escape ends it and gives the focus back', async () => {
    const { user } = setup('/')
    await user.click(button('Search projects'))
    await user.keyboard('podcast{Escape}')

    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(names()).toEqual(['Unfiled', 'Client Research', 'Podcast Episodes'])
    expect(button('Search projects')).toHaveFocus()
  })
})

describe('where there is only room for the icon', () => {
  test.each([
    ['a collapsed sidebar', () => undefined, true],
    ['a phone', onPhone, false],
  ])('%s opens the tree from it, Unfiled included', async (_where, arrange, collapsed) => {
    arrange()
    const { user } = setup('/projects/interviews', { collapsed })
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
    expect(button('Projects')).toHaveAttribute('aria-current', 'true')

    await user.click(button('Projects'))
    const panel = screen.getByRole('dialog', { name: 'Projects' })
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(1)
    expect(names()).toEqual(['Unfiled', 'Client Research', 'Discovery Calls', 'User Interviews', 'Podcast Episodes'])
    expect(within(panel).getByRole('link', { name: 'All projects' })).toHaveAttribute('href', '/projects')

    await user.type(within(panel).getByRole('textbox', { name: 'Search projects' }), 'podcast')
    expect(names()).toEqual(['Podcast Episodes'])

    // Choosing a place closes it, and the next time starts afresh.
    await user.click(link(/Podcast/))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(button('Projects'))
    expect(screen.getByRole('textbox')).toHaveValue('')
  })

  test('a phone does not open its keyboard over the list', async () => {
    onPhone()
    const { user } = setup('/')
    await user.click(button('Projects'))
    expect(screen.getByRole('dialog')).toHaveFocus()
  })

  test('collapsing the sidebar leaves the search behind', async () => {
    const { user, show } = setup('/')
    await user.click(button('Search projects'))
    await user.keyboard('podcast')
    show('/', true)
    await user.click(button('Projects'))
    expect(screen.getByRole('textbox')).toHaveValue('')
    act(() => show('/', false))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})
