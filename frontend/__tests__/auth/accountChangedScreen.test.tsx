import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { useEffect } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import AccountChangedScreen, { CurrentAccountOnly } from '@/components/AccountChangedScreen'
import { setLeaveGuard } from '@/lib/editor/leaveGuard'
import { copyText } from '@/lib/editor/unsavedToasts'
import { __resetToastsForTesting, retainedToastTexts, toast, Toaster } from '@/components/ui/toaster'
import { mockSignOut, resetTestAuth, setTestAuth } from '@/__tests__/helpers/auth'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/lib/editor/unsavedToasts', () => ({ copyText: vi.fn(async () => true) }))

let mockRecordingState = 'idle'
let mockDurable = true
let mockMemoryFile: File | null = null
const mockStopAndFinalize = vi.fn(async () => undefined)
vi.mock('@/lib/recording/RecordingSessionContext', () => ({
  useRecordingSession: () => ({ state: mockRecordingState, durable: mockDurable }),
  useRecordingActions: () => ({ stopAndFinalize: mockStopAndFinalize }),
}))
vi.mock('@/lib/recording/session', async () => ({
  ...(await vi.importActual('@/lib/recording/session')),
  getFinalizedRecordingFile: () => mockMemoryFile,
}))

/** What the account cookie says (account-marker.ts); null removes it. */
function markAccount(value: string | null) {
  document.cookie = value === null ? 'olivetti-account=; max-age=0; path=/' : `olivetti-account=${value}; path=/`
}

const COOKIE_FOR = { switched: 'app-user-b', 'signed-out': 'none', 'sign-in-again': null } as const

/** The page settled on A, then stopped for `accountChange`, with the cookie saying so. */
function freezeAs(accountChange: 'switched' | 'signed-out' | 'sign-in-again' | null) {
  setTestAuth({ userId: 'app-user-a', ready: true, accountChange })
  markAccount(accountChange ? COOKIE_FOR[accountChange] : 'app-user-a')
}

function resetRecording() {
  mockRecordingState = 'idle'
  mockDurable = true
  mockMemoryFile = null
}

describe('AccountChangedScreen', () => {
  let removeGuard: (() => void) | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    resetTestAuth()
    resetRecording()
  })
  afterEach(() => {
    removeGuard?.()
    removeGuard = null
    __resetToastsForTesting()
  })

  test('shows nothing while the page still belongs to the session', () => {
    freezeAs(null)
    render(<AccountChangedScreen />)

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  test('a switch covers the page and asks for a reload', () => {
    freezeAs('switched')
    render(<AccountChangedScreen />)

    expect(screen.getByRole('alertdialog')).toHaveTextContent("You've signed in to another account")
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy unsaved text' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stop recording' })).not.toBeInTheDocument()
  })

  test('snapshots a conflict toast even after the editor and its leave guard are gone', () => {
    toast({ title: 'Your edit wasn’t saved', recovery: { texts: ['Full draft'], previews: ['Preview'] } })
    freezeAs('switched')
    render(<AccountChangedScreen />)

    fireEvent.click(screen.getByRole('button', { name: 'Copy unsaved text' }))
    expect(copyText).toHaveBeenCalledWith(['Full draft'])
  })

  test('a conflict toast keeps its text after time, copy, and Escape until Close', () => {
    vi.useFakeTimers()
    try {
      const copy = vi.fn()
      render(<Toaster />)
      act(() => toast({
        title: '4 edits weren’t saved',
        recovery: { texts: ['one', 'two', 'three', 'four'], previews: ['one', 'two', 'three'] },
        action: { label: 'Copy text', onClick: copy },
      }))
      expect(screen.getByText('and 1 more')).toBeInTheDocument()
      act(() => vi.advanceTimersByTime(30000))
      const button = screen.getByRole('button', { name: 'Copy text' })
      fireEvent.click(button)
      expect(copy).toHaveBeenCalledTimes(1)
      fireEvent.keyDown(button, { key: 'Escape' })
      expect(retainedToastTexts()).toEqual(['one', 'two', 'three', 'four'])
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      expect(retainedToastTexts()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  test('signed out offers Sign in', () => {
    freezeAs('signed-out')
    render(<AccountChangedScreen />)

    expect(screen.getByRole('alertdialog')).toHaveTextContent("You're signed out")
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })

  test('a session that ended without its cookie changing offers Sign in, then follows a later sign-in', () => {
    vi.useFakeTimers()
    try {
      freezeAs('signed-out')
      markAccount('app-user-a')
      render(<AccountChangedScreen />)
      act(() => vi.advanceTimersByTime(3000))
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()

      markAccount('app-user-b')
      act(() => vi.advanceTimersByTime(1000))
      expect(screen.getByRole('alertdialog')).toHaveTextContent("You've signed in to another account")
      expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()

      // Back to the first account: that is a sign-in seen here, not the ended session.
      markAccount('app-user-a')
      act(() => vi.advanceTimersByTime(1000))
      expect(screen.getByRole('alertdialog')).toHaveTextContent('This tab needs a reload')
      expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  test('a page that never learned its account still offers the unsaved text and Sign in', () => {
    removeGuard = setLeaveGuard({ pending: () => true, leave: vi.fn(), unsavedTexts: () => ['Draft text'] })
    setTestAuth({ userId: null, ready: false, accountChange: 'signed-out' })
    render(<AccountChangedScreen />)

    fireEvent.click(screen.getByRole('button', { name: 'Copy unsaved text' }))
    expect(copyText).toHaveBeenCalledWith(['Draft text'])
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })

  test('a session from before the account cookie signs out first, then signs in', () => {
    freezeAs('sign-in-again')
    render(<AccountChangedScreen />)

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  describe('a sign-in with no account here', () => {
    /** The cookie still names the account that is gone. */
    const cover = () => {
      setTestAuth({ userId: null, ready: false, accountChange: 'no-account' })
      markAccount('app-user-gone')
      render(<AccountChangedScreen />)
    }
    const button = () => screen.getByRole('button', { name: 'Sign in again' })

    test('says so, and signs out first: the sign-in page would send them straight back', () => {
      cover()
      expect(screen.getByRole('alertdialog')).toHaveTextContent("We couldn't find your account")
      fireEvent.click(button())
      // Not by way of WorkOS, whose page is blank for someone it has deleted.
      expect(mockSignOut.mock.calls).toEqual([[{ gone: 'missing' }]])
    })

    test('does not sign out an account another tab has signed in since', () => {
      // jsdom can't reload; the point is what does not happen.
      const navigation = vi.spyOn(console, 'error').mockImplementation(() => {})
      cover()
      markAccount('app-user-new')
      fireEvent.click(button())
      expect(mockSignOut).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
      navigation.mockRestore()
    })

    test('offers Sign in once another tab has signed out', () => {
      vi.useFakeTimers()
      try {
        cover()
        markAccount('none')
        act(() => vi.advanceTimersByTime(1000))
        expect(screen.getByRole('alertdialog')).toHaveTextContent("You're signed out")
        expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })
  })

  test('follows another tab signing in after the page stopped: it offers Reload, never a sign-out', () => {
    vi.useFakeTimers()
    try {
      freezeAs('signed-out')
      render(<AccountChangedScreen />)
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()

      // B signs in elsewhere.
      markAccount('app-user-b')
      act(() => vi.advanceTimersByTime(1000))

      expect(screen.getByRole('alertdialog')).toHaveTextContent("You've signed in to another account")
      expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  test('a stale Sign in clicked after B signed in reads the cookie first and does not sign B out', () => {
    // jsdom can't reload; the point is what does not happen.
    const navigation = vi.spyOn(console, 'error').mockImplementation(() => {})
    freezeAs('sign-in-again')
    render(<AccountChangedScreen />)

    // B signs in between the last check and the click.
    markAccount('app-user-b')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(mockSignOut).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    navigation.mockRestore()
  })

  test('keeps warning before leaving while it holds the editor’s unsaved text', () => {
    removeGuard = setLeaveGuard({ pending: () => true, leave: vi.fn(), unsavedTexts: () => ['Draft text'] })
    freezeAs('switched')
    render(<AccountChangedScreen />)
    // The editor itself is gone by now.
    removeGuard()
    removeGuard = null

    const leaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leaving)

    expect(leaving.defaultPrevented).toBe(true)
  })

  test('does not warn before leaving with nothing unsaved', () => {
    freezeAs('switched')
    render(<AccountChangedScreen />)

    const leaving = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(leaving)

    expect(leaving.defaultPrevented).toBe(false)
  })

  test('a device that can’t keep recordings offers the stopped recording as a file', () => {
    mockRecordingState = 'error'
    mockDurable = false
    mockMemoryFile = new File(['audio'], 'recording.webm', { type: 'audio/webm' })
    const createObjectURL = vi.fn(() => 'blob:recording')
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    freezeAs('switched')
    render(<AccountChangedScreen />)

    expect(screen.getByRole('alertdialog')).toHaveTextContent('couldn’t keep your recording on this device')
    fireEvent.click(screen.getByRole('button', { name: 'Download recording' }))

    expect(createObjectURL).toHaveBeenCalledWith(mockMemoryFile)
    expect(click).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Downloaded' })).toBeInTheDocument()
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    click.mockRestore()
  })

  test('a stale stopped-account download button never exports a lost File or reads backup', () => {
    mockRecordingState = 'error'
    mockDurable = false
    mockMemoryFile = new File(['audio'], 'recording.webm')
    const createObjectURL = vi.fn()
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    freezeAs('switched')
    render(<AccountChangedScreen />)
    const button = screen.getByRole('button', { name: 'Download recording' })
    mockMemoryFile = null
    fireEvent.click(button)
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('can no longer be read')
    expect(screen.queryByRole('button', { name: 'Downloaded' })).not.toBeInTheDocument()
  })

  test('a live recording on such a device says to stop it, then download it', () => {
    mockRecordingState = 'recording'
    mockDurable = false
    freezeAs('switched')
    render(<AccountChangedScreen />)

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Stop it, then download it')
    expect(screen.getByRole('button', { name: 'Stop recording' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Download recording' })).not.toBeInTheDocument()
  })

  test('a device that keeps recordings offers no download', () => {
    mockRecordingState = 'error'
    mockMemoryFile = new File(['audio'], 'recording.webm')
    freezeAs('switched')
    render(<AccountChangedScreen />)

    expect(screen.queryByRole('button', { name: 'Download recording' })).not.toBeInTheDocument()
  })

  test('stays up after Escape and after every button', async () => {
    mockRecordingState = 'recording'
    removeGuard = setLeaveGuard({ pending: () => true, leave: vi.fn(), unsavedTexts: () => ['Draft text'] })
    freezeAs('signed-out')
    render(<AccountChangedScreen />)

    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy unsaved text' }))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }))
    })

    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  test('copies the editor’s unsaved text', async () => {
    removeGuard = setLeaveGuard({ pending: () => true, leave: vi.fn(), unsavedTexts: () => ['First draft', 'Second draft'] })
    freezeAs('switched')
    render(<AccountChangedScreen />)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy unsaved text' }))
    })

    expect(copyText).toHaveBeenCalledWith(['First draft', 'Second draft'])
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()
  })

  test.each(['recording', 'paused'])('a %s recording can be stopped and kept on the device', async (state) => {
    mockRecordingState = state
    freezeAs('switched')
    render(<AccountChangedScreen />)

    expect(screen.getByRole('alertdialog')).toHaveTextContent('Stop it to keep it on this device')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }))
    })

    expect(mockStopAndFinalize).toHaveBeenCalledTimes(1)
  })

})

describe('CurrentAccountOnly', () => {
  /** An editor with unsaved text: installs its leave guard while mounted. */
  function EditorWithDraft() {
    useEffect(() => setLeaveGuard({ pending: () => true, leave: vi.fn(), unsavedTexts: () => ['Typed before the switch'] }), [])
    return <p>Old account’s transcript</p>
  }

  function App() {
    return (
      <>
        <CurrentAccountOnly>
          <EditorWithDraft />
        </CurrentAccountOnly>
        <AccountChangedScreen />
      </>
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    resetTestAuth()
    resetRecording()
  })

  test('removes the app once the account changes, keeping the editor’s unsaved text to copy', () => {
    freezeAs(null)
    const { rerender } = render(<App />)
    expect(screen.getByText('Old account’s transcript')).toBeInTheDocument()

    freezeAs('switched')
    rerender(<App />)

    // The old account's content is gone from the page, not only covered.
    expect(screen.queryByText('Old account’s transcript')).not.toBeInTheDocument()
    // The draft was read before the editor unmounted.
    expect(screen.getByRole('button', { name: 'Copy unsaved text' })).toBeInTheDocument()
  })
})
