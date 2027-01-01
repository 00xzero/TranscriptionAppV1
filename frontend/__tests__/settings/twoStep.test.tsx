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
const row = () => screen.getByRole('group', { name: 'Two-step verification' })
const panel = () => screen.getByRole('region', { name: /^Turn (on|off) two-step verification$/ })
const closed = () => waitFor(() => expect(screen.queryByRole('region', { name: /two-step/ })).not.toBeInTheDocument(), { timeout: 4000 })
const press = (name: string) => userEvent.click(within(row()).getByRole('button', { name }))
const title = (name: string) => screen.findByRole('heading', { name })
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
/** As far as the boxes for the first code. */
async function openCode() {
  const button = await open(false)
  await press('Next')
  await screen.findByRole('img', { name: /QR code/ })
  await press('Next')
  await waitFor(() => expect(boxes()[0]).toHaveFocus())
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
  it('goes from an app, to the QR code, to the first code, and back', async () => {
    const button = await open(false)
    expect(button).toHaveTextContent('Cancel')
    expect(await title('Get an authenticator app on your phone')).toHaveFocus()
    expect(panel()).toHaveTextContent('Step 1 of 3')
    expect(panel()).toHaveTextContent('There are no backup codes.')
    const stores = within(panel()).getAllByRole('link')
    expect(stores.map((link) => link.getAttribute('aria-label'))).toEqual([
      'Google Authenticator for iPhone, opens in a new tab', 'Google Authenticator for Android, opens in a new tab',
      'Microsoft Authenticator for iPhone, opens in a new tab', 'Microsoft Authenticator for Android, opens in a new tab',
    ])
    for (const link of stores) expect(link).toHaveAttribute('target', '_blank')

    await press('Next')
    expect(await title('Scan this with the app')).toHaveFocus()
    expect(screen.getByRole('img', { name: /QR code/ })).toHaveAttribute('src', SETUP.qrCode)
    expect(panel()).toHaveTextContent('ABCD EFGH JKLM NPQR')
    await press('Next')
    await waitFor(() => expect(boxes()[0]).toHaveFocus())
    expect(panel()).toHaveTextContent('Step 3 of 3')
    await press('Back')
    expect(await title('Scan this with the app')).toHaveFocus()
    await press('Back')
    expect(await title('Get an authenticator app on your phone')).toHaveFocus()
    // The same QR code all along.
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('is on once the sixth digit is right, says so with a tick, and closes', async () => {
    const button = await openCode()
    confirm.mockResolvedValue(true)
    await userEvent.keyboard('123456')
    await waitFor(() => expect(within(row()).getByText('Two-step verification is on', { selector: '[role=status]' })).toBeInTheDocument())
    // The code stays in its boxes while they are green, and nothing can be pressed.
    expect(boxes().map((box) => (box as HTMLInputElement).value).join('')).toBe('123456')
    expect(button).toBeDisabled()
    // Then the tick, in the boxes' place.
    expect(await within(row()).findByText('Two-step verification is on', { selector: 'p' })).toBeVisible()
    expect(screen.getByTestId('done-tick')).toBeVisible()
    await closed()
    expect(confirm).toHaveBeenCalledExactlyOnceWith('sealed', '123456', 'us-1')
    expect(screen.getByText('On')).toBeInTheDocument()
    expect(button).toHaveAccessibleName('Turn off two-step verification')
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('leaves the cursor where someone has gone meanwhile', async () => {
    await openCode()
    confirm.mockResolvedValue(true)
    const elsewhere = document.body.appendChild(document.createElement('input'))
    await userEvent.keyboard('123456')
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    elsewhere.focus()
    await closed()
    expect(elsewhere).toHaveFocus()
    elsewhere.remove()
  })

  it('the second click of a double-click on Next does nothing', async () => {
    await open(false)
    await userEvent.dblClick(within(panel()).getByRole('button', { name: 'Next' }))
    expect(panel()).toHaveTextContent('Step 2 of 3')
  })

  it('a wrong code doesn’t take the cursor from someone typing elsewhere', async () => {
    await openCode()
    let refuse!: (error: Error) => void
    confirm.mockReturnValue(new Promise((_, reject) => { refuse = reject }))
    const elsewhere = document.body.appendChild(document.createElement('input'))
    await userEvent.keyboard('123456')
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    elsewhere.focus()
    await act(async () => refuse(new TwoStepError('WRONG_CODE')))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(elsewhere).toHaveFocus()
    elsewhere.remove()
  })

  it('another tab finished first: the entry just added is the one to delete', async () => {
    await openCode()
    confirm.mockRejectedValue(new TwoStepError('ALREADY_ON'))
    read.mockResolvedValue(access(true))
    await userEvent.keyboard('123456')
    expect(await screen.findByText(/delete that new entry/)).toBeInTheDocument()
    await closed()
    expect(await screen.findByText('On')).toBeInTheDocument()
  })

  it('what was wrong with a code is gone after going back', async () => {
    await openCode()
    confirm.mockRejectedValue(new TwoStepError('WRONG_CODE'))
    await userEvent.keyboard('123456')
    await screen.findByRole('alert')
    await press('Back')
    await press('Next')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(animate).toHaveBeenCalledTimes(1)
  })

  it('a wrong code shakes the boxes and empties them, again and again', async () => {
    await openCode()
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

  it('a code being checked can’t be sent twice, and the row stays open', async () => {
    await openCode()
    let answer!: (on: boolean) => void
    confirm.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    await enter()
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Turn on' })).toBeDisabled())
    for (const name of ['Cancel', 'Back']) expect(within(row()).getByRole('button', { name })).toBeDisabled()
    act(() => row().focus())
    await userEvent.keyboard('{Escape}')
    expect(panel()).toBeInTheDocument()
    await act(async () => answer(true))
    await closed()
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('with no answer it may be on, so it says so and looks again', async () => {
    await openCode()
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
    // No new QR code was given, so the entry in their app may be the one that works.
    expect(screen.getByText(/^Keep Olivetti in your authenticator app/)).toBeInTheDocument()
    expect(screen.queryByText(/delete that new entry/)).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /two-step/ })).not.toBeInTheDocument()
    expect(await screen.findByText('On')).toBeInTheDocument()
  })

  it('no QR code can be asked for again, and one that comes after closing is not kept', async () => {
    start.mockRejectedValueOnce(new Error('offline'))
    await open(false)
    await press('Next')
    await userEvent.click(await within(panel()).findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('img', { name: /QR code/ })).toBeInTheDocument()
    await press('Cancel')

    let late!: (setup: typeof SETUP) => void
    start.mockReturnValueOnce(new Promise((resolve) => { late = resolve }))
    await userEvent.click(screen.getByRole('button'))
    await press('Cancel')
    start.mockReturnValueOnce(new Promise(() => {}))
    await userEvent.click(screen.getByRole('button'))
    await press('Next')
    await act(async () => late({ ...SETUP, setup: 'old' }))
    expect(screen.queryByRole('img', { name: /QR code/ })).not.toBeInTheDocument()
  })
})

describe('turning it off', () => {
  it('waits for the press, then is off', async () => {
    const button = await open(true)
    expect(panel()).not.toHaveTextContent('Step')
    expect(boxes()[0]).toHaveFocus()
    off.mockResolvedValue(false)
    await userEvent.keyboard('123456')
    expect(off).not.toHaveBeenCalled()
    await press('Turn off')
    await closed()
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
      await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Turn off' })).toBeEnabled())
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
    await closed()
    // Shown at once, without waiting for that read.
    expect(screen.getByRole('button', { name: 'Turn on two-step verification' })).toBeEnabled()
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
