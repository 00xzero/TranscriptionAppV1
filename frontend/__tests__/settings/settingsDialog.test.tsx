import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef, useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SettingsDialog } from '@/components/Settings/SettingsDialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SECTIONS, SETTINGS, searchSettings, settingEntry, type SettingId } from '@/components/Settings/sections'
import { preferencesKey, updatePreferences } from '@/lib/settings/preferences'
import { mockShowName, resetTestAuth, setTestAuth, testUser } from '@/__tests__/helpers/auth'
import { makeProject, projectProviderData } from '@/__tests__/projects/fixtures'
import type { SignedInDevice } from '@/contracts/account'

vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
const CLIENTS = '3b0a5c3e-6f0b-4c55-9d0a-0f6f5a1f7b11'
const projects = projectProviderData([makeProject({ id: CLIENTS, name: 'Clients' })])
vi.mock('@/lib/projects/ProjectsProvider', () => ({ useProjectsData: () => projects }))
const resetLink = vi.fn()
vi.mock('@/app/auth/actions', () => ({ requestPasswordReset: (...args: unknown[]) => resetLink(...args) }))
const account = vi.hoisted(() => ({ fetchAccountAccess: vi.fn(), changeAccountName: vi.fn() }))
vi.mock('@/lib/account/client', () => account)
const device = (browser: string, signedInAt: string, current = false): SignedInDevice =>
  ({ browser, system: 'Mac', handheld: false, signedInAt, current })

let person = 0
let me = ''
const onSignOutEverywhere = vi.fn()

function Page({ ready = true }: { ready?: boolean }) {
  const [open, setOpen] = useState(true)
  const button = useRef<HTMLButtonElement>(null)
  setTestAuth({ userId: ready ? me : null, user: ready ? testUser({ email: 'me@example.test', name: 'Ada Byron' }) : null, ready })
  return (
    <TooltipProvider>
      <button ref={button} onClick={() => setOpen(true)}>Account menu</button>
      <SettingsDialog
        open={open} onOpenChange={setOpen} returnFocusTo={button}
        theme="light" supportsSystemTheme onSetTheme={vi.fn()} onSignOutEverywhere={onSignOutEverywhere} onDeleteAccount={vi.fn()}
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
    account.fetchAccountAccess.mockReset().mockResolvedValue({ connected: [], twoStep: false, devices: [device('Chrome', '2026-10-02T12:00:00.000Z', true)] })
    account.changeAccountName.mockReset()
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
    await userEvent.type(search, 'change email')
    expect(within(dialog()).getByRole('button', { name: /Change email/ })).toHaveTextContent('Coming soon')
    await userEvent.keyboard('{Enter}')
    expect(row('changeEmail')).toHaveFocus()
    expect(row('changeEmail')).toHaveAccessibleName('Change email address')
    expect(row('changeEmail')).toHaveAccessibleDescription(/^Coming soon You can't change your email here yet/)
    await userEvent.type(search, 'starting speed{Enter}')
    expect(row('startingSpeed')).toHaveFocus()
    expect(search).toHaveValue('')
    await userEvent.type(search, 'zebra')
    expect(within(dialog()).getByText('No settings found')).toBeVisible()
  })

  it('finds a setting by any of its words', () => {
    expect(searchSettings('LOG out')).toEqual(['signOutEverywhere'])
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

  it('keeps the way dates and times are written', async () => {
    render(<Page />)
    await openSection('Appearance')
    for (const [name, option] of [['Date format', 'DD/MM/YYYY'], ['Time format', '24-hour']]) {
      await userEvent.click(within(dialog()).getByRole('combobox', { name }))
      await userEvent.click(await screen.findByRole('option', { name: option }))
    }
    expect(stored()).toMatchObject({ dateFormat: 'day-first', timeFormat: '24-hour' })
  })

  it('says that recordings start with another engine when the default takes only uploads', async () => {
    localStorage.setItem(preferencesKey(me), JSON.stringify({ rememberLastOptions: false, defaultEngine: 'speechmatics' }))
    render(<Page />)
    await openSection('Transcription')
    expect(screen.getByText('Speechmatics is for uploads only. Recordings start with Deepgram Nova-3 instead.')).toBeInTheDocument()
  })

  it('greys out the default options while the last ones are remembered', async () => {
    render(<Page />)
    await openSection('Transcription')
    const field = (role: string, name: string) => within(dialog()).getByRole(role, { name })
    const defaults = () => [
      field('combobox', 'Default engine'), field('combobox', 'Default language'),
      field('switch', 'Detect speakers'), field('switch', 'Keep filler words'), field('switch', 'Mask profanity'),
    ]
    for (const control of defaults()) expect(control).toBeDisabled()
    expect(row('defaultEngine')).toHaveAccessibleDescription('Turn off Remember last options to change this.')
    // The project and the terms are never remembered, so they stay open to change.
    expect(field('button', 'Default project Unfiled')).toBeEnabled()

    await userEvent.click(field('switch', 'Remember last options'))
    for (const control of defaults()) expect(control).toBeEnabled()
    expect(row('defaultEngine')).not.toHaveAccessibleDescription()
    await userEvent.click(field('switch', 'Detect speakers'))
    await userEvent.click(field('switch', 'Mask profanity'))
    expect(stored()).toMatchObject({ rememberLastOptions: false, defaultDetectSpeakers: false, defaultMaskProfanity: true })

    await userEvent.click(field('switch', 'Remember last options'))
    for (const control of defaults()) expect(control).toBeDisabled()
    expect(stored()).toMatchObject({ rememberLastOptions: true, defaultDetectSpeakers: false })
  })

  it("offers no default the chosen engine can't follow", async () => {
    localStorage.setItem(preferencesKey(me), JSON.stringify({ rememberLastOptions: false, defaultEngine: 'soniox', defaultMaskProfanity: true }))
    render(<Page />)
    await openSection('Transcription')
    const profanity = within(dialog()).getByRole('switch', { name: 'Mask profanity' })
    expect(profanity).toBeDisabled()
    expect(profanity).not.toBeChecked()
    expect(row('maskProfanity')).toHaveTextContent('Not available with Soniox')
  })

  it('keeps a default model with its engine, in a language it follows', async () => {
    localStorage.setItem(preferencesKey(me), JSON.stringify({ rememberLastOptions: false, defaultLanguage: 'fr' }))
    render(<Page />)
    await openSection('Transcription')
    const choose = async (option: string) => {
      await userEvent.click(within(dialog()).getByRole('combobox', { name: 'Default engine' }))
      await userEvent.click(await screen.findByRole('option', { name: option }))
    }
    await choose('Deepgram Nova-3 Pharma')
    expect(stored()).toMatchObject({ defaultEngine: 'deepgram', defaultModel: 'nova-3-pharma', defaultLanguage: 'en' })
    expect(row('defaultLanguage')).toHaveTextContent('Nova-3 Pharma works only in English.')
    await choose('Soniox v6')
    expect(stored()).toMatchObject({ defaultEngine: 'soniox', defaultModel: null })
  })

  it('keeps a default project, and says Unfiled once it is gone', async () => {
    const { unmount } = render(<Page />)
    await openSection('Transcription')
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Default project Unfiled' }))
    await userEvent.click(await screen.findByText('Clients'))
    expect(stored().defaultProjectId).toBe(CLIENTS)
    expect(within(dialog()).getByRole('button', { name: 'Default project Clients' })).toBeVisible()
    unmount()
    updatePreferences(me, { defaultProjectId: '9d1f0c52-7f4e-4a3e-8a64-2f7c9f0f6d22' })
    render(<Page />)
    await openSection('Transcription')
    expect(within(dialog()).getByRole('button', { name: 'Default project Unfiled' })).toBeEnabled()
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
    for (const name of ['Request reset link', 'Change name', 'Sign out everywhere']) {
      expect(within(dialog()).getByRole('button', { name })).toBeDisabled()
    }
    expect(account.fetchAccountAccess).not.toHaveBeenCalled()
    await openSection('Editor')
    expect(within(dialog()).getByRole('switch')).toBeDisabled()
    await openSection('Transcription')
    expect(within(dialog()).getByRole('textbox')).toBeDisabled()
  })

  describe('the reset link', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
    const password = () => within(dialog()).getByRole('group', { name: 'Password' })
    const button = () => within(password()).getByRole('button')
    const SENT = "A link may arrive at me@example.test shortly. If it doesn't, send it again."

    it('goes to the signed-in email, is seen to be working, and promises nothing', async () => {
      render(<Page />)
      resetLink.mockResolvedValueOnce({ kind: 'notice', notice: 'reset_sent' })
      expect(button()).toHaveAccessibleName('Request reset link')
      fireEvent.click(button())
      expect(resetLink.mock.calls[0][1].get('email')).toBe('me@example.test')
      // The answer is already here.
      await pass(1400)
      expect(button()).toBeDisabled()
      expect(password()).toHaveAccessibleDescription(/^If you use an Olivetti password/)
      await pass(200)
      expect(password()).toHaveAccessibleDescription(SENT)
    })

    it('can be sent again after a minute, which closing Settings does not shorten', async () => {
      render(<Page />)
      resetLink.mockResolvedValue({ kind: 'notice', notice: 'reset_sent' })
      fireEvent.click(button())
      await pass(1500)
      expect(button()).toHaveAccessibleName('Send again in 60s')
      await pass(20_000)
      expect(button()).toHaveAccessibleName('Send again in 40s')
      expect(button()).toBeDisabled()

      fireEvent.click(within(dialog()).getByRole('button', { name: 'Close' }))
      await pass(10_000)
      expect(screen.queryByRole('dialog')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
      expect(button()).toHaveAccessibleName('Send again in 30s')
      expect(password()).toHaveAccessibleDescription(SENT)

      await pass(29_000)
      expect(button()).toBeDisabled()
      await pass(1_250)
      expect(button()).toHaveAccessibleName('Send again')
      fireEvent.click(button())
      await pass(1500)
      expect(resetLink).toHaveBeenCalledTimes(2)
      expect(button()).toHaveAccessibleName('Send again in 60s')
    })

    it('can be tried again at once when it could not be asked for', async () => {
      render(<Page />)
      resetLink.mockRejectedValueOnce(new Error('offline'))
      fireEvent.click(button())
      await pass(1500)
      expect(password()).toHaveAccessibleDescription("We couldn't request a link. Try again.")
      expect(button()).toHaveAccessibleName('Request reset link')
      expect(button()).toBeEnabled()
    })
  })

  it('changes the name, and shows it only once it is saved', async () => {
    render(<Page />)
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Change name' }))
    const naming = row('name')
    const field = within(naming).getByRole('textbox', { name: 'Name' })
    expect(field).toHaveValue('Ada Byron')
    expect(field).toHaveFocus()
    // Nothing opens on top of Settings.
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    await userEvent.clear(field)
    await userEvent.type(field, '  Ada Lovelace ')

    account.changeAccountName.mockRejectedValueOnce(new Error('offline'))
    await userEvent.click(within(naming).getByRole('button', { name: 'Save' }))
    expect(await within(naming).findByText("Couldn't change your name. Try again.")).toBeVisible()
    expect(mockShowName).not.toHaveBeenCalled()
    expect(field).toHaveValue('  Ada Lovelace ')
    expect(field).toHaveFocus()

    account.changeAccountName.mockResolvedValueOnce('Ada Lovelace')
    await userEvent.click(within(naming).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(within(naming).queryByRole('textbox')).toBeNull())
    expect(account.changeAccountName).toHaveBeenLastCalledWith('Ada Lovelace', me)
    expect(mockShowName).toHaveBeenCalledWith('Ada Lovelace')
    // Settings is still there, where the button was.
    expect(within(dialog()).getByRole('button', { name: 'Change name' })).toHaveFocus()
  })

  it('gives the focus back to Change name in Safari, which gives a clicked button none', async () => {
    render(<Page />)
    const change = within(dialog()).getByRole('button', { name: 'Change name' })
    act(() => dialog().focus())
    fireEvent.click(change)
    await userEvent.click(within(row('name')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(within(dialog()).getByRole('button', { name: 'Change name' })).toHaveFocus())
  })

  it('Escape closes what is open in a row first, and then Settings', async () => {
    render(<Page />)
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Change name' }))
    await userEvent.keyboard('Someone else{Escape}')
    expect(within(row('name')).queryByRole('textbox')).toBeNull()
    expect(row('name')).toHaveTextContent('Ada Byron')
    expect(account.changeAccountName).not.toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('says which accounts are connected, with nothing to press', async () => {
    account.fetchAccountAccess.mockResolvedValue({ connected: ['google'], devices: [] })
    render(<Page />)
    const provider = (name: string) => within(row('connectedAccounts')).getByText(name).closest('li')!
    // Not said to be unconnected before it is known.
    expect(within(row('connectedAccounts')).queryByText('Not connected')).toBeNull()
    await waitFor(() => expect(provider('Google')).toHaveTextContent('GoogleConnected'))
    expect(provider('Microsoft')).toHaveTextContent('MicrosoftNot connected')
    expect(row('connectedAccounts').querySelector('button, a, input, [role=switch]')).toBeNull()
  })

  it('lists the devices signed in, a few at first', async () => {
    account.fetchAccountAccess.mockResolvedValue({
      connected: [],
      devices: [
        device('Chrome', '2026-10-02T12:00:00.000Z', true),
        ...['Safari', 'Edge', 'Firefox', 'Opera', 'Samsung Internet', 'Chromium'].map((name) => device(name, '2026-09-01T12:00:00.000Z')),
      ],
    })
    render(<Page />)
    const devices = await within(dialog()).findByRole('list', { name: 'Devices signed in' })
    const names = () => within(devices).getAllByRole('listitem').map((item) => item.textContent)
    expect(names()).toHaveLength(5)
    expect(names()[0]).toMatch(/^Chrome on MacThis browserSigned in .*2026/)
    expect(within(devices).getAllByText('This browser')).toHaveLength(1)
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Show all 7' }))
    expect(names()).toHaveLength(7)
  })

  it('offers another try when the accounts and devices could not be read', async () => {
    account.fetchAccountAccess.mockRejectedValueOnce(new Error('down'))
    render(<Page />)
    expect(await within(dialog()).findByText(/Couldn't load your devices/)).toBeVisible()
    expect(row('connectedAccounts')).toHaveTextContent("Couldn't load these.")
    await userEvent.click(within(row('connectedAccounts')).getByRole('button', { name: 'Try again' }))
    expect(await within(dialog()).findByText('Chrome on Mac')).toBeVisible()
    expect(within(dialog()).queryByText(/Couldn't load/)).toBeNull()
  })

  it('signs out everywhere once, after it has closed', async () => {
    render(<Page />)
    onSignOutEverywhere.mockImplementation(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Sign out everywhere' }))
    await waitFor(() => expect(onSignOutEverywhere).toHaveBeenCalledTimes(1))
    // Opened again and closed as usual, it signs nobody out.
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('button', { name: 'Account menu' })).toHaveFocus()
    expect(onSignOutEverywhere).toHaveBeenCalledTimes(1)
  })
})
