import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TooltipProvider } from '@/components/ui/tooltip'
import Sidebar from '@/components/Sidebar'
import { __resetForTesting, hasUnresolvedRecordingArtifact } from '@/lib/recording/session'
import { forceState, startMock } from '@/lib/recording/sessionDev'
import { RemotePresenceProvider, type RemotePresenceStatus } from '@/lib/recording/RemotePresenceContext'
import { mockSignOut, resetTestAuth, setTestAuth, testUser } from '@/__tests__/helpers/auth'
import { holdDeletes } from '@/__tests__/helpers/deletes'
import { deleteQueue } from '@/lib/transcripts/deleteQueue'
import { preferencesKey } from '@/lib/settings/preferences'

const pushMock = vi.fn()
const refreshMock = vi.fn()
const toastMock = vi.fn()
const signOutOthers = vi.hoisted(() => vi.fn())
const deleteAccount = vi.hoisted(() => vi.fn())
vi.mock('@/lib/account/client', () => ({
  signOutOtherDevices: signOutOthers,
  deleteAccount,
  fetchAccountAccess: async () => ({ connected: [], devices: [] }),
  changeAccountName: vi.fn(),
}))
vi.mock('@/app/auth/actions', () => ({ requestPasswordReset: vi.fn() }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  usePathname: () => '/transcripts',
}))

vi.mock('@/components/ui/toaster', () => ({
  toast: (opts: unknown) => toastMock(opts),
}))

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)

vi.mock('@/lib/projects/ProjectsProvider', async () => {
  const { projectProviderData, transcriptProviderData } = await import('@/__tests__/projects/fixtures')
  return { useProjectsData: () => projectProviderData([]), useTranscriptsData: () => transcriptProviderData([]) }
})

const dismiss = vi.fn()

// Sign out now lives inside the account dropdown, so we render, confirm the
// provider user is shown (its email appears in the account trigger), open the
// menu, and activate the "Sign out" menu item.
const page = (remote: RemotePresenceStatus) => (
  <RemotePresenceProvider value={remote}>
    <TooltipProvider>
      <Sidebar />
    </TooltipProvider>
  </RemotePresenceProvider>
)
let rerender: (ui: React.ReactElement) => void

async function openAccountMenu(remote: RemotePresenceStatus) {
  const user = userEvent.setup()
  ;({ rerender } = render(page(remote)))
  await screen.findByText('a@b.com')
  await user.click(screen.getByRole('button', { name: /account menu/i }))
  return user
}

async function renderAndClickSignOut(remote: RemotePresenceStatus = { kind: 'none' }) {
  const user = await openAccountMenu(remote)
  await user.click(await screen.findByRole('menuitem', { name: /sign out/i }))
}

async function renderAndSignOutEverywhere() {
  const user = await openAccountMenu({ kind: 'none' })
  await user.click(await screen.findByRole('menuitem', { name: 'Settings' }))
  await user.click(await screen.findByRole('button', { name: 'Sign out everywhere' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}

describe('sign-out auth-boundary guard', () => {
  beforeEach(() => {
    __resetForTesting()
    pushMock.mockReset()
    refreshMock.mockReset()
    resetTestAuth()
    setTestAuth({
      userId: 'u1',
      ready: true,
      user: testUser({ email: 'a@b.com' }),
    })
    toastMock.mockReset().mockReturnValue(dismiss)
    dismiss.mockReset()
    signOutOthers.mockReset().mockResolvedValue(undefined)
    deleteAccount.mockReset().mockResolvedValue(undefined)
  })

  test('predicate flags active, retryable, and recoverable artifacts', () => {
    expect(hasUnresolvedRecordingArtifact()).toBe(false)
    startMock()
    expect(hasUnresolvedRecordingArtifact()).toBe(true)
    forceState('recoverable')
    expect(hasUnresolvedRecordingArtifact()).toBe(true)
  })

  test('blocks sign-out while transcripts are being deleted', async () => {
    holdDeletes('t1')
    try {
      await renderAndClickSignOut()
      expect(mockSignOut).not.toHaveBeenCalled()
      expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Transcripts are still being deleted' }))
    } finally {
      act(() => deleteQueue.close())
    }
  })

  test('blocks sign-out and toasts while recording', async () => {
    startMock()
    await renderAndClickSignOut()

    expect(mockSignOut).not.toHaveBeenCalled()
    expect(toastMock).toHaveBeenCalledTimes(1)
    expect(pushMock).not.toHaveBeenCalledWith('/auth')
  })

  // The session is shared by every tab, so signing out here would stop another
  // tab's recording from uploading.
  test.each<RemotePresenceStatus>([
    { kind: 'active', sessionId: 's1', title: 'Board meeting', state: 'recording', startedAt: 1, lastResumeAt: null, pausedAccumulatedMs: 0 },
    { kind: 'active', sessionId: 's1', title: null, state: 'uploading', startedAt: 1, lastResumeAt: null, pausedAccumulatedMs: 0 },
    { kind: 'lock-only' },
  ])('blocks sign-out and toasts while another tab is recording ($kind)', async (remote) => {
    await renderAndClickSignOut(remote)

    expect(mockSignOut).not.toHaveBeenCalled()
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Finish your recording first',
      description: expect.stringContaining('another tab'),
    }))
  })

  test('a recording left to recover in another tab does not block sign-out', async () => {
    await renderAndClickSignOut({ kind: 'owner-lost', sessionId: 's1' })

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
  })

  test('a page whose account has changed signs nobody out', async () => {
    const user = await openAccountMenu({ kind: 'none' })
    setTestAuth({ userId: 'u1', ready: true, user: testUser({ email: 'a@b.com' }), accountChange: 'switched' })
    await user.click(await screen.findByRole('menuitem', { name: /sign out/i }))

    expect(mockSignOut).not.toHaveBeenCalled()
  })

  test('signs out normally when idle', async () => {
    await renderAndClickSignOut()

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
    expect(toastMock).not.toHaveBeenCalled()
    expect(signOutOthers).not.toHaveBeenCalled()
  })

  describe('everywhere', () => {
    test('signs the other devices out first, then this one', async () => {
      await renderAndSignOutEverywhere()
      await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
      expect(signOutOthers.mock.calls).toEqual([['u1']])
      expect(signOutOthers).toHaveBeenCalledBefore(mockSignOut)
    })

    test('ends nobody\'s session while recording', async () => {
      startMock()
      await renderAndSignOutEverywhere()
      await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Finish your recording first' })))
      expect(signOutOthers).not.toHaveBeenCalled()
      expect(mockSignOut).not.toHaveBeenCalled()
    })

    test('stays signed in here, and says so, when the others could not be signed out', async () => {
      signOutOthers.mockRejectedValue(new Error('down'))
      await renderAndSignOutEverywhere()
      await waitFor(() => expect(toastMock).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Couldn't sign out everywhere" })))
      expect(dismiss).toHaveBeenCalledTimes(1)
      expect(mockSignOut).not.toHaveBeenCalled()
    })

    test('keeps a recording that began while the others were being signed out', async () => {
      signOutOthers.mockImplementation(async () => act(() => startMock()))
      await renderAndSignOutEverywhere()
      await waitFor(() => expect(toastMock).toHaveBeenLastCalledWith(expect.objectContaining({
        title: 'Finish your recording first',
        description: expect.stringMatching(/^Your other devices are signed out\./),
      })))
      expect(mockSignOut).not.toHaveBeenCalled()
    })

    test('keeps a recording that began in another tab meanwhile', async () => {
      signOutOthers.mockImplementation(async () => act(() => rerender(page({ kind: 'lock-only' }))))
      await renderAndSignOutEverywhere()
      await waitFor(() => expect(dismiss).toHaveBeenCalledTimes(1))
      expect(mockSignOut).not.toHaveBeenCalled()
      expect(toastMock).toHaveBeenLastCalledWith(expect.objectContaining({
        title: 'Finish your recording first',
        description: expect.stringMatching(/^Your other devices are signed out\..*another tab/),
      }))
    })

    test('leaves whoever signed in meanwhile signed in', async () => {
      signOutOthers.mockImplementation(async () => {
        setTestAuth({ userId: 'u1', ready: true, user: testUser({ email: 'a@b.com' }), accountChange: 'switched' })
      })
      await renderAndSignOutEverywhere()
      await waitFor(() => expect(dismiss).toHaveBeenCalledTimes(1))
      expect(mockSignOut).not.toHaveBeenCalled()
    })
  })

  describe('deleting the account', () => {
    async function openDelete(remote: RemotePresenceStatus = { kind: 'none' }) {
      const user = await openAccountMenu(remote)
      await user.click(await screen.findByRole('menuitem', { name: 'Settings' }))
      await user.click(await screen.findByRole('button', { name: 'Delete account' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      return user
    }
    const confirm = () => screen.getByRole('button', { name: 'Delete account' })

    test('waits for the account\'s own email, then deletes it, forgets its settings and signs out', async () => {
      localStorage.setItem(preferencesKey('u1'), '{}')
      localStorage.setItem(preferencesKey('u2'), '{}')
      const user = await openDelete()
      expect(screen.getByRole('alertdialog')).toHaveTextContent('0 transcripts and 0 projects')
      expect(confirm()).toBeDisabled()
      await user.type(screen.getByRole('textbox'), 'a@b.co')
      expect(confirm()).toBeDisabled()
      await user.clear(screen.getByRole('textbox'))
      await user.type(screen.getByRole('textbox'), ' A@B.com')
      await user.click(confirm())

      await waitFor(() => expect(mockSignOut).toHaveBeenCalledWith({ gone: 'deleted' }))
      expect(deleteAccount.mock.calls).toEqual([['a@b.com', 'u1']])
      expect(localStorage.getItem(preferencesKey('u1'))).toBeNull()
      expect(localStorage.getItem(preferencesKey('u2'))).toBe('{}')
    })

    test('says when it could not be confirmed, and stays signed in', async () => {
      localStorage.setItem(preferencesKey('u1'), '{}')
      deleteAccount.mockRejectedValue(new Error('Not confirmed.'))
      const user = await openDelete()
      await user.type(screen.getByRole('textbox'), 'a@b.com')
      await user.click(confirm())
      expect(await screen.findByRole('alert')).toHaveTextContent('Not confirmed.')
      expect(mockSignOut).not.toHaveBeenCalled()
      expect(localStorage.getItem(preferencesKey('u1'))).toBe('{}')
    })

    test('is not offered while another tab is recording', async () => {
      await openDelete({ kind: 'lock-only' })
      await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Finish your recording first', description: expect.stringContaining('before deleting your account'),
      })))
      expect(screen.queryByRole('alertdialog')).toBeNull()
    })

    test('deletes nothing when a recording began in another tab since it asked', async () => {
      const user = await openDelete()
      await user.type(screen.getByRole('textbox'), 'a@b.com')
      rerender(page({ kind: 'lock-only' }))
      await user.click(confirm())
      await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: 'Finish your recording first' })))
      expect(deleteAccount).not.toHaveBeenCalled()
    })

    test('leaves whoever signed in during the delete signed in', async () => {
      deleteAccount.mockImplementation(async () => {
        setTestAuth({ userId: 'u1', ready: true, user: testUser({ email: 'a@b.com' }), accountChange: 'switched' })
      })
      const user = await openDelete()
      await user.type(screen.getByRole('textbox'), 'a@b.com')
      await user.click(confirm())
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      expect(mockSignOut).not.toHaveBeenCalled()
    })
  })
})
