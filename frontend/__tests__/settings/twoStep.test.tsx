import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TwoStepRow } from '@/components/Settings/TwoStep'
import { Toaster } from '@/components/ui/toaster'
import { resetTestAuth, setTestAuth, testUser } from '@/__tests__/helpers/auth'
import type { AccountAccess } from '@/contracts/account'
import { useAccountAccess } from '@/lib/account/useAccountAccess'
import { confirmTwoStep, fetchAccountAccess, startTwoStep, turnOffTwoStep, TwoStepError } from '@/lib/account/client'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
vi.mock('@/lib/account/client', async (original) => ({
  ...(await original<typeof import('@/lib/account/client')>()),
  fetchAccountAccess: vi.fn(), startTwoStep: vi.fn(), confirmTwoStep: vi.fn(), turnOffTwoStep: vi.fn(),
}))
const read = fetchAccountAccess as Mock, start = startTwoStep as Mock, confirm = confirmTwoStep as Mock, off = turnOffTwoStep as Mock

const SETUP = { setup: 'sealed', qrCode: 'data:image/png;base64,QQ==', key: 'ABCDEFGHJKLMNPQR' }
const access = (twoStep: boolean): AccountAccess => ({ connected: [], twoStep, devices: [] })
function Page() {
  const { access, failed, load, showTwoStep, readAfresh } = useAccountAccess(true)
  return <><TwoStepRow access={access} failed={failed} onRetry={load} onChanged={showTwoStep} onUnsure={readAfresh} /><Toaster /></>
}
const boxes = () => screen.getAllByRole('textbox')
const dialog = () => screen.getByRole('dialog')
const press = (name: string) => userEvent.click(within(dialog()).getByRole('button', { name }))
const enter = async (code = '123456') => {
  await userEvent.click(boxes()[0])
  await userEvent.keyboard(code)
}
async function open(twoStep: boolean) {
  read.mockResolvedValue(access(twoStep))
  render(<Page />)
  const button = screen.getByRole('button')
  await waitFor(() => expect(button).toBeEnabled())
  await userEvent.click(button)
  return button
}

let animate: Mock
beforeEach(() => {
  for (const call of [read, start, confirm, off]) call.mockReset()
  start.mockResolvedValue(SETUP)
  setTestAuth({ userId: 'us-1', user: testUser({ email: 'me@example.test', name: 'Ada' }), ready: true })
  HTMLElement.prototype.animate = animate = vi.fn()
})
afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  resetTestAuth()
})

describe('turning it on', () => {
  it('shows the QR code and the key, and is on once the sixth digit is right', async () => {
    const button = await open(false)
    expect(await screen.findByRole('img', { name: /QR code/ })).toHaveAttribute('src', SETUP.qrCode)
    expect(dialog()).toHaveTextContent('ABCD EFGH JKLM NPQR')
    expect(dialog()).toHaveTextContent('There are no backup codes.')
    await waitFor(() => expect(boxes()[0]).toHaveFocus())

    confirm.mockResolvedValue(true)
    await userEvent.keyboard('123456')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(confirm).toHaveBeenCalledExactlyOnceWith('sealed', '123456', 'us-1')
    expect(screen.getByText('On')).toBeInTheDocument()
    expect(button).toHaveAccessibleName('Turn off two-step verification')
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('a wrong code shakes the boxes and empties them, again and again', async () => {
    await open(false)
    await screen.findByRole('img', { name: /QR code/ })
    confirm.mockRejectedValue(new TwoStepError('WRONG_CODE'))
    for (const tries of [1, 2]) {
      await enter()
      await waitFor(() => expect(animate).toHaveBeenCalledTimes(tries))
      expect(screen.getByRole('alert')).toHaveTextContent("That code didn't work. Wait for a new one in your app, then try again.")
      expect(boxes()[0]).toHaveFocus()
      for (const box of boxes()) {
        expect(box).toHaveValue('')
        expect(box).toHaveAttribute('aria-invalid', 'true')
      }
    }
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('a code being checked can’t be sent twice, and the window stays', async () => {
    await open(false)
    await screen.findByRole('img', { name: /QR code/ })
    let answer!: (on: boolean) => void
    confirm.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    await enter()
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Turn on' })).toBeDisabled())
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    expect(dialog()).toBeInTheDocument()
    await act(async () => answer(true))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('with no answer it may be on, so it says so and looks again', async () => {
    await open(false)
    await screen.findByRole('img', { name: /QR code/ })
    confirm.mockRejectedValue(new Error('offline'))
    read.mockResolvedValue(access(true))
    await enter()
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't confirm that it's on. Enter a new code to try again.")
    expect(animate).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledTimes(2)
    await press('Cancel')
    expect(await screen.findByText('On')).toBeInTheDocument()
  })

  it('turned on in another tab meanwhile: it closes, says so and shows it', async () => {
    start.mockRejectedValue(new TwoStepError('ALREADY_ON'))
    read.mockResolvedValueOnce(access(false))
    render(<Page />)
    await waitFor(() => expect(screen.getByRole('button')).toBeEnabled())
    read.mockResolvedValue(access(true))
    await userEvent.click(screen.getByRole('button'))
    expect(await screen.findByText('Two-step verification was already turned on')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByText('On')).toBeInTheDocument()
  })

  it('no QR code can be asked for again, and one that comes after closing is not kept', async () => {
    start.mockRejectedValueOnce(new Error('offline'))
    await open(false)
    await userEvent.click(await within(dialog()).findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('img', { name: /QR code/ })).toBeInTheDocument()
    await press('Cancel')

    let late!: (setup: typeof SETUP) => void
    start.mockReturnValueOnce(new Promise((resolve) => { late = resolve }))
    await userEvent.click(screen.getByRole('button'))
    await press('Cancel')
    start.mockReturnValueOnce(new Promise(() => {}))
    await userEvent.click(screen.getByRole('button'))
    await act(async () => late({ ...SETUP, setup: 'old' }))
    expect(screen.queryByRole('img', { name: /QR code/ })).not.toBeInTheDocument()
  })

  it('on a touch screen no box takes the cursor, or the keyboard would cover the QR code', async () => {
    const real = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: query.includes('coarse') })) as typeof window.matchMedia
    await open(false)
    await screen.findByRole('img', { name: /QR code/ })
    expect(dialog()).toHaveFocus()
    window.matchMedia = real
  })
})

describe('turning it off', () => {
  it('waits for the press, then is off', async () => {
    const button = await open(true)
    expect(boxes()[0]).toHaveFocus()
    off.mockResolvedValue(false)
    await userEvent.keyboard('123456')
    expect(off).not.toHaveBeenCalled()
    await press('Turn off')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(off).toHaveBeenCalledExactlyOnceWith('123456', 'us-1')
    expect(screen.queryByText('On')).not.toBeInTheDocument()
    expect(button).toHaveAccessibleName('Turn on two-step verification')
  })

  it('a code that isn’t complete is never sent', async () => {
    await open(true)
    await enter('123')
    await press('Turn off')
    expect(await screen.findByRole('alert')).toHaveTextContent("That code didn't work.")
    expect(off).not.toHaveBeenCalled()
  })

  it('with no answer, and no way to look again, it claims nothing', async () => {
    off.mockRejectedValue(new Error('offline'))
    await open(true)
    read.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(access(false))
    await enter()
    await press('Turn off')
    await screen.findByRole('alert')
    await press('Cancel')
    expect(screen.queryByText('On')).not.toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Turn on two-step verification' })).toBeEnabled()
  })

  it('a slow read from before a second lost answer never shows the old one', async () => {
    off.mockRejectedValue(new Error('offline'))
    await open(true)
    let slow!: (access: AccountAccess) => void
    read.mockReturnValueOnce(new Promise((resolve) => { slow = resolve })).mockRejectedValueOnce(new Error('offline'))
    for (const tries of [1, 2]) {
      await enter()
      await press('Turn off')
      await waitFor(() => expect(off).toHaveBeenCalledTimes(tries))
      await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Turn off' })).toBeEnabled())
    }
    await press('Cancel')
    await act(async () => slow(access(true)))
    expect(screen.queryByText('On')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('a read begun before the change never puts the old answer back', async () => {
    let slow!: (access: AccountAccess) => void
    off.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(false)
    await open(true)
    read.mockReturnValue(new Promise((resolve) => { slow = resolve }))
    await enter()
    await press('Turn off')
    await screen.findByRole('alert')
    await enter()
    await press('Turn off')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await act(async () => slow(access(true)))
    expect(screen.queryByText('On')).not.toBeInTheDocument()
  })
})

it('says it could not be read, with another try', async () => {
  read.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(access(true))
  render(<Page />)
  await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('On')).toBeInTheDocument()
})
