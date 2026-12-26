import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef, useState } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SettingsDialog } from '@/components/Settings/SettingsDialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SECTIONS, SETTINGS, searchSettings, settingEntry, type SettingId } from '@/components/Settings/sections'
import { preferencesKey } from '@/lib/settings/preferences'
import { resetTestAuth, setTestAuth, testUser } from '@/__tests__/helpers/auth'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
const resetLink = vi.fn()
vi.mock('@/app/auth/actions', () => ({ requestPasswordReset: (...args: unknown[]) => resetLink(...args) }))

let person = 0
let me = ''
const onSignOut = vi.fn()

function Page({ ready = true }: { ready?: boolean }) {
  const [open, setOpen] = useState(true)
  const button = useRef<HTMLButtonElement>(null)
  setTestAuth({ userId: ready ? me : null, user: ready ? testUser({ email: 'me@example.test' }) : null, ready })
  return (
    <TooltipProvider>
      <button ref={button} onClick={() => setOpen(true)}>Account menu</button>
      <SettingsDialog
        open={open} onOpenChange={setOpen} returnFocusTo={button}
        theme="light" supportsSystemTheme onSetTheme={vi.fn()} onSignOut={onSignOut}
      />
    </TooltipProvider>
  )
}

const dialog = () => screen.getByRole('dialog', { name: 'Settings' })
const openSection = (name: string) =>
  userEvent.click(within(within(dialog()).getByRole('navigation')).getByRole('button', { name }))
const stored = () => JSON.parse(localStorage.getItem(preferencesKey(me)) ?? 'null')
const row = (id: SettingId) => document.getElementById(`setting-${id}`)!

describe('Settings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    me = `settings-person-${++person}`
  })
  afterEach(() => {
    vi.restoreAllMocks()
    resetTestAuth()
  })

  it('shows every setting in its section, and a placeholder never has a control', async () => {
    render(<Page />)
    for (const section of SECTIONS) {
      await openSection(section.label)
      const here = (Object.keys(SETTINGS) as SettingId[]).filter((id) => SETTINGS[id].section === section.id)
      const shown = [...dialog().querySelectorAll('[id^="setting-"]:not([id$="-label"])')].map((node) => node.id)
      expect(shown.sort()).toEqual(here.map((id) => `setting-${id}`).sort())
      for (const id of here) {
        const placeholder = settingEntry(id).comingSoon === true
        expect(within(row(id)).queryAllByText('Coming soon'), id).toHaveLength(placeholder ? 1 : 0)
        if (placeholder) expect(row(id).querySelector('button, input, select, a, [role]'), id).toBeNull()
      }
    }
  })

  it('goes to what was searched for, working or not, from the keyboard', async () => {
    render(<Page />)
    const search = within(dialog()).getByRole('searchbox', { name: 'Search settings' })
    await userEvent.type(search, '2fa')
    expect(within(dialog()).getByRole('button', { name: /Two-step verification/ })).toHaveTextContent('Coming soon')
    await userEvent.keyboard('{Enter}')
    expect(row('twoStep')).toHaveFocus()
    expect(row('twoStep')).toHaveAccessibleName('Two-step verification')
    expect(row('twoStep')).toHaveAccessibleDescription(/^Coming soon Setup and status aren't available here yet/)
    await userEvent.type(search, 'starting speed{Enter}')
    expect(row('startingSpeed')).toHaveFocus()
    expect(search).toHaveValue('')
    await userEvent.type(search, 'zebra')
    expect(within(dialog()).getByText('No settings found')).toBeVisible()
  })

  it('finds a setting by any of its words', () => {
    expect(searchSettings('LOG out')).toEqual(['thisBrowser', 'otherSessions'])
    expect(searchSettings('   ')).toEqual([])
  })

  it('puts the setting with that name first', () => {
    expect(searchSettings('Font')).toEqual(['textFont', 'look', 'textSize'])
    expect(searchSettings(' text  size ')[0]).toBe('textSize')
    expect(searchSettings('delete')[0]).toBe('deleteAccount')
  })

  it("brings the open section's button into view after a search", async () => {
    render(<Page />)
    const seen = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    await userEvent.type(within(dialog()).getByRole('searchbox'), 'starting speed{Enter}')
    expect(seen.mock.contexts).toContain(within(dialog()).getByRole('button', { name: 'Editor' }))
    expect(row('startingSpeed')).toHaveFocus()
  })

  it('saves key terms, and says so', async () => {
    render(<Page />)
    await openSection('Transcription')
    await userEvent.type(within(dialog()).getByRole('textbox'), 'Acme, Priya{Enter}')
    expect(stored().keyTerms).toEqual(['Acme', 'Priya'])
    expect(within(dialog()).getByText('Saved')).toBeInTheDocument()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Remove term 1: Acme' }))
    expect(stored().keyTerms).toEqual(['Priya'])
  })

  it('never says Saved over a term that has not been added yet', async () => {
    render(<Page />)
    await openSection('Editor')
    await userEvent.click(within(dialog()).getByRole('switch'))
    expect(within(dialog()).getByText('Saved')).toBeInTheDocument()
    await openSection('Transcription')
    expect(within(dialog()).queryByText('Saved')).toBeNull()
    const field = within(dialog()).getByRole('textbox')
    await userEvent.type(field, 'Acme{Enter}')
    expect(within(dialog()).getByText('Saved')).toBeInTheDocument()
    await userEvent.type(field, 'Priya')
    expect(within(dialog()).queryByText('Saved')).toBeNull()
    expect(within(dialog()).getByText('Press Enter to add it.')).toBeVisible()
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Remove term 1: Acme' }))
    expect(stored().keyTerms).toEqual([])
    expect(field).toHaveValue('Priya')
    expect(within(dialog()).queryByText('Saved')).toBeNull()
  })

  it('keeps a term that was not added, and why, until the dialog closes', async () => {
    render(<Page />)
    await openSection('Transcription')
    const field = () => within(dialog()).getByRole('textbox')
    const tooLong = 'a'.repeat(300)
    await userEvent.click(field())
    await userEvent.paste(tooLong)
    await userEvent.keyboard('{Enter}')
    const why = dialog().querySelector('.text-ember-red')!.textContent!
    expect(why).not.toBe('')

    // Elsewhere, a change is still said to be saved.
    await openSection('Editor')
    await userEvent.click(within(dialog()).getByRole('switch'))
    expect(within(dialog()).getByText('Saved')).toBeInTheDocument()
    await openSection('Transcription')
    expect(field()).toHaveValue(tooLong)
    expect(within(dialog()).getByText(why)).toBeVisible()
    expect(within(dialog()).queryByText('Saved')).toBeNull()

    await userEvent.keyboard('{Escape}')
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
    await openSection('Transcription')
    expect(field()).toHaveValue('')
    expect(within(dialog()).queryByText(why)).toBeNull()
  })

  it('says when the browser refuses to save, and keeps the choice on the page', async () => {
    render(<Page />)
    await openSection('Editor')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    const follow = within(dialog()).getByRole('switch', { name: 'Follow the audio' })
    await userEvent.click(follow)
    expect(within(dialog()).getByRole('alert')).toHaveTextContent("Couldn't save this in your browser")
    // Outside the part that scrolls, or it could be said out of sight.
    expect(within(within(dialog()).getByRole('region', { name: 'Editor' })).queryByRole('alert')).toBeNull()
    expect(follow).not.toBeChecked()

    // It stays said, in a dialog opened again too, until something is stored.
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
    expect(within(dialog()).getByRole('alert')).toBeVisible()
    vi.restoreAllMocks()
    await openSection('Editor')
    await userEvent.click(within(dialog()).getByRole('switch'))
    expect(within(dialog()).queryByRole('alert')).toBeNull()
  })

  it('offers nothing to change until it knows whose settings these are', async () => {
    render(<Page ready={false} />)
    expect(within(dialog()).getByRole('button', { name: 'Request reset link' })).toBeDisabled()
    await openSection('Editor')
    expect(within(dialog()).getByRole('switch')).toBeDisabled()
    await openSection('Transcription')
    expect(within(dialog()).getByRole('textbox')).toBeDisabled()
  })

  it('asks for a reset link for the signed-in email, and promises nothing', async () => {
    render(<Page />)
    resetLink.mockResolvedValueOnce({ kind: 'notice', notice: 'reset_sent' })
    const button = within(dialog()).getByRole('button', { name: 'Request reset link' })
    await userEvent.click(button)
    expect(resetLink.mock.calls[0][1].get('email')).toBe('me@example.test')
    expect(await within(dialog()).findByText(/A link may arrive at me@example.test shortly/)).toBeVisible()

    resetLink.mockRejectedValueOnce(new Error('offline'))
    await userEvent.click(button)
    expect(await within(dialog()).findByText("We couldn't request a link. Try again.")).toBeVisible()
    expect(button).toBeEnabled()
  })

  it('signs out once, after it has closed', async () => {
    render(<Page />)
    onSignOut.mockImplementation(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(onSignOut).toHaveBeenCalledTimes(1))
    // Opened again and closed as usual, it signs nobody out.
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveFocus()
    expect(onSignOut).toHaveBeenCalledTimes(1)
  })
})
