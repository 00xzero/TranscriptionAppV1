import { beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEventLib from '@testing-library/user-event'
import Sidebar from '../components/Sidebar'
import { SIDEBAR_COLLAPSED_KEY } from '../lib/constants'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTranscript, projectProviderData, transcriptProviderData } from './projects/fixtures'

import {
  mockSignOut,
  resetTestAuth,
  setTestAuth,
  testUser,
} from '@/__tests__/helpers/auth'

const usePathnameMock = vi.fn()
const routerPushMock = vi.fn()
const toastMock = vi.fn()

vi.mock('next/navigation', () => ({
  usePathname: () => usePathnameMock(),
  useRouter: () => ({ push: routerPushMock, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}))

vi.mock('../lib/recording/session', async () => ({
  ...(await vi.importActual('../lib/recording/session')),
  hasUnresolvedRecordingArtifact: () => false,
}))

vi.mock('@/components/ui/toaster', () => ({
  toast: (...args: unknown[]) => toastMock(...args),
}))

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)

const transcripts = ['one', 'two'].map((id) => makeTranscript({ id }))
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => projectProviderData([]),
  useTranscriptsData: () => transcriptProviderData(transcripts),
}))

describe('Sidebar', () => {
  const user = userEventLib.setup()

  beforeEach(() => {
    vi.clearAllMocks()
    resetTestAuth()
    setTestAuth({ userId: null, ready: true })
    usePathnameMock.mockReturnValue('/')
    localStorage.clear()
  })

  const renderSidebar = async () => {
    const utils = render(<Sidebar />)
    // Wait past the hydration shell, which renders aria-hidden.
    await screen.findByRole('navigation')
    return utils
  }

  it('starts expanded when no preference is stored', async () => {
    await renderSidebar()
    expect(screen.getByRole('navigation')).toHaveAttribute('data-state', 'expanded')
  })

  it('initializes collapsed from a persisted preference', async () => {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, 'true')
    await renderSidebar()
    expect(screen.getByRole('navigation')).toHaveAttribute('data-state', 'collapsed')
    expect(screen.getByLabelText('Expand Sidebar')).toBeInTheDocument()
  })

  it('collapsing persists the preference', async () => {
    await renderSidebar()
    await user.click(screen.getByLabelText('Collapse Sidebar'))

    await waitFor(() => {
      expect(screen.getByRole('navigation')).toHaveAttribute('data-state', 'collapsed')
    })
    expect(localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('true')
    expect(screen.getByLabelText('Expand Sidebar')).toBeInTheDocument()
  })

  it('expanding restores the preference', async () => {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, 'true')
    await renderSidebar()
    await user.click(screen.getByLabelText('Expand Sidebar'))

    await waitFor(() => {
      expect(screen.getByRole('navigation')).toHaveAttribute('data-state', 'expanded')
    })
    expect(localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('false')
    expect(screen.getByLabelText('Collapse Sidebar')).toBeInTheDocument()
  })

  it('lists Library, All Transcripts, People and Projects, in that order, as links', async () => {
    await renderSidebar()

    const list = screen.getByRole('link', { name: 'Library' }).parentElement!
    // Links, so Next prefetches the pages behind them. Projects brings its tree, with Unfiled on top.
    expect(within(list).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/', '/transcripts', '/people', '/projects', '/unfiled',
    ])
    expect(screen.getByRole('link', { name: 'All Transcripts, 2' })).toHaveTextContent('All Transcripts2')
  })

  it.each([
    ['/', 'Library', 'page'],
    ['/transcripts', 'All Transcripts, 2', 'page'],
    ['/projects', 'Projects', 'page'],
    // Not in the tree yet, or no longer: the tree has no row to mark.
    ['/projects/project-a', 'Projects', 'true'],
    ['/people/person-a', 'People', 'true'],
  ])('at %s says the reader is in %s', async (path, label, current) => {
    usePathnameMock.mockReturnValue(path)
    await renderSidebar()

    expect(screen.getByRole('link', { name: label })).toHaveAttribute('aria-current', current)
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(1)
  })

  it('is prerendered with the right row marked and nothing to click', () => {
    usePathnameMock.mockReturnValue('/projects/project-a')
    const shell = document.createElement('div')
    shell.innerHTML = renderToString(<Sidebar />)

    expect(shell.querySelector('nav')).toHaveAttribute('aria-hidden', 'true')
    expect(shell.querySelectorAll('a, button')).toHaveLength(0)
    const marked = [...shell.querySelectorAll('nav .shadow-xs')].map((row) => row.textContent)
    expect(marked).toEqual(['Projects'])
  })

  it('does not mark a route that merely starts with "people" active', async () => {
    usePathnameMock.mockReturnValue('/peoplesoft')
    await renderSidebar()
    expect(screen.getByRole('link', { name: 'People' })).not.toHaveAttribute('aria-current')
  })

  it('shows the provider user in the account menu', async () => {
    setTestAuth({
      userId: 'user-a',
      ready: true,
      user: testUser({ email: 'ada@example.com', name: 'Ada Lovelace' }),
    })
    await renderSidebar()

    const trigger = screen.getByRole('button', { name: 'Account menu' })
    expect(within(trigger).getByText('Ada Lovelace')).toBeInTheDocument()
    expect(within(trigger).getByText('AL')).toBeInTheDocument()
  })

  it.each([['😀🎉🌱', '😀🎉'], ['A😀B', 'A😀'], ['😀 Vale', '😀V'], ['👨‍👩‍👧 Vale', '👨‍👩‍👧V'], ['👍🏽🇬🇧❤️', '👍🏽🇬🇧'], ['Ada King Lovelace', 'AL'], ['Ada', 'AD']])(
    'shows %s as %s in the avatar', async (name, initials) => {
      setTestAuth({ userId: 'user-a', ready: true, user: testUser({ name }) })
      await renderSidebar()
      expect(within(screen.getByRole('button', { name: /account menu/i })).getByText(initials)).toBeInTheDocument()
    })

  it('keeps the account menu usable when identity is cached but unverified', async () => {
    setTestAuth({ userId: 'user-a', ready: false, user: null })
    await renderSidebar()

    const trigger = screen.getByRole('button', { name: 'Account menu' })
    expect(within(trigger).getByText('Account')).toBeInTheDocument()

    await user.click(trigger)
    expect(await screen.findByText('Sign out')).toBeInTheDocument()
  })

  // The recording guard and the happy-path sign-out are covered in
  // __tests__/recording/signOutGuard.test.tsx.
  it('hands sign-out to the provider and adds nothing after it, since the page leaves', async () => {
    mockSignOut.mockReturnValueOnce(new Promise(() => undefined))
    setTestAuth({ userId: 'user-a', ready: true, user: testUser() })
    await renderSidebar()

    await user.click(screen.getByRole('button', { name: 'Account menu' }))
    await user.click(await screen.findByText('Sign out'))

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
    expect(toastMock).not.toHaveBeenCalled()
    expect(routerPushMock).not.toHaveBeenCalled()
  })
})
