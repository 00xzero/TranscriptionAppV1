import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest'
import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PeopleLayout from '@/app/(app)/people/layout'
import PeoplePage from '@/app/(app)/people/page'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { DirectoryOrganisation, DirectoryPerson, PeopleDirectory } from '@/contracts/db'
import {
  createPerson,
  deleteOrganisation,
  fetchPeopleDirectory,
  renameOrganisation,
} from '@/lib/supabase/queries'
import { makeTranscript, projectProviderData, transcriptProviderData } from '../projects/fixtures'

const mockPush = vi.fn()
let mockSearch = ''
vi.mock('next/navigation', () => ({
  usePathname: () => '/people',
  useRouter: () => ({ push: mockPush, replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mockSearch),
}))

const mockUseTranscriptsData = vi.fn()
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useTranscriptsData: () => mockUseTranscriptsData(),
  useProjectsData: () => projectProviderData([]),
}))

const mockToast = vi.fn()
vi.mock('@/components/ui/toaster', () => ({ toast: (...args: unknown[]) => mockToast(...args) }))

const TRANSCRIPT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const person = (overrides: Partial<DirectoryPerson> & { id: string; name: string }): DirectoryPerson => ({
  user_id: 'u1', organisation_id: null, organisation_name: null, preferred_color: '#4F638C', hidden: false,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', transcript_count: 0, last_meeting_date: null, last_undated_at: null,
  ...overrides,
})
const organisation = (id: string, name: string, personCount: number): DirectoryOrganisation => ({
  id, user_id: 'u1', name, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', person_count: personCount,
})

const alex = person({ id: 'alex', name: 'Alex Morgan', organisation_id: 'acme', organisation_name: 'ACME',
  transcript_count: 2, last_meeting_date: null, last_undated_at: '2026-09-10T00:00:00Z' })
const blair = person({ id: 'blair', name: 'Blair', transcript_count: 1, last_meeting_date: null, last_undated_at: '2026-09-20T00:00:00Z' })
const casey = person({ id: 'casey', name: 'Casey', hidden: true, transcript_count: 1, last_meeting_date: null, last_undated_at: '2026-09-15T00:00:00Z' })
const directory: PeopleDirectory = {
  people: [alex, blair, casey],
  organisations: [organisation('acme', 'ACME', 1)],
}

const rowNames = () => screen.getAllByTestId(/^person-row-/).map((row) => row.getAttribute('data-testid'))

const page = () => <TooltipProvider><PeopleLayout><PeoplePage /></PeopleLayout></TooltipProvider>

type User = ReturnType<typeof userEvent.setup>

async function renderPage(data: PeopleDirectory = directory) {
  vi.mocked(fetchPeopleDirectory).mockResolvedValue(data)
  const user = userEvent.setup()
  render(page())
  await waitForDirectory()
  return user
}

/** The skeleton shows the heading too, so wait for the skeleton to go. */
const waitForDirectory = () => waitFor(() => expect(screen.queryByTestId('people-list-skeleton')).not.toBeInTheDocument())

beforeEach(() => {
  vi.clearAllMocks()
  mockSearch = ''
  mockUseTranscriptsData.mockReturnValue(transcriptProviderData([
    makeTranscript({ id: TRANSCRIPT_ID, title: 'Q3 steering' }),
  ]))
})

const headings = () => screen.getAllByRole('columnheader').map((cell) => cell.textContent)
/** Opens the filter's menu; the page behind it is hidden until it closes. */
const openFilter = async (user: User) => { await user.click(screen.getByRole('button', { name: /^Filter/ })) }
const openOrganisations = async (user: User) => {
  await openFilter(user)
  await user.click(await screen.findByRole('menuitem', { name: /^Organisation/ }))
}
const openManage = async (user: User) => {
  await openOrganisations(user)
  await user.click(screen.getByRole('menuitem', { name: 'Manage organisations…' }))
  return screen.findByRole('dialog', { name: 'Manage organisations' })
}

test('lists people by name, with their organisation, count and when they were last seen', async () => {
  await renderPage()

  // Casey is hidden, so not listed by default.
  expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair'])
  expect(headings()).toEqual(['Name', 'Organisation', 'Transcripts', 'Last seen'])
  const alexRow = screen.getByTestId('person-row-alex')
  expect(within(alexRow).getByRole('link', { name: 'Alex Morgan' })).toHaveAttribute('href', '/people/alex')
  expect(within(alexRow).getAllByRole('cell').slice(1).map((cell) => cell.textContent)).toEqual(['ACME', '2', expect.stringMatching(/^Sep \d+, 2026$/)])
  expect(screen.getByRole('status')).toHaveTextContent('2 people')
})

test('last seen is the day of the meeting, unavailable when it is not known, and empty for someone in none', async () => {
  await renderPage({ ...directory, people: [
    person({ id: 'met', name: 'Met', transcript_count: 1, last_meeting_date: '2026-03-01' }),
    person({ id: 'new', name: 'New' }),
    person({ id: 'unknown', name: 'Unknown', transcript_count: 2 }),
  ] })
  const lastSeen = (id: string) => within(screen.getByTestId(`person-row-${id}`)).getAllByRole('cell').at(-1)
  expect(lastSeen('met')).toHaveTextContent('Mar 1, 2026')
  expect(lastSeen('new')).toHaveTextContent('–None')
  expect(lastSeen('unknown')).toHaveTextContent('Unavailable')
})

test('on a phone what has no column is written under the name, and Last seen still sorts', async () => {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
  onTestFinished(() => width.mockRestore())
  const user = await renderPage({ ...directory, people: [alex, blair, person({ id: 'new', name: 'New' })] })

  expect(screen.getAllByRole('columnheader')).toHaveLength(1)
  const row = screen.getByTestId('person-row-alex')
  expect(within(row).getAllByRole('cell')).toHaveLength(1)
  for (const text of ['ACME', '2 transcripts', /^Sep \d+, 2026$/]) expect(within(row).getByText(text)).toBeInTheDocument()
  expect(screen.getByTestId('person-row-new')).toHaveTextContent('Not in any transcript yet')

  await user.click(screen.getByRole('button', { name: /^Last seen/ }))
  expect(rowNames()).toEqual(['person-row-blair', 'person-row-alex', 'person-row-new'])
})

test('every heading sorts, and a second press turns it round', async () => {
  const user = await renderPage()
  const press = (name: string) => user.click(screen.getByRole('button', { name }))
  const sorted = (name: string) => screen.getByRole('columnheader', { name }).getAttribute('aria-sort')
  expect(sorted('Name')).toBe('ascending')

  await press('Last seen')
  expect(rowNames()).toEqual(['person-row-blair', 'person-row-alex'])
  expect(sorted('Last seen')).toBe('descending')
  await press('Last seen')
  expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair'])
  await press('Transcripts')
  expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair'])
  await press('Transcripts')
  expect(rowNames()).toEqual(['person-row-blair', 'person-row-alex'])
  await press('Organisation')
  expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair'])
  await press('Name')
  await press('Name')
  expect(rowNames()).toEqual(['person-row-blair', 'person-row-alex'])
})

test('search matches name or organisation, ignoring case and outer spaces', async () => {
  const user = await renderPage()

  await user.type(screen.getByRole('textbox', { name: 'Search people or organisations' }), '  acme ')
  expect(rowNames()).toEqual(['person-row-alex'])

  await user.clear(screen.getByRole('textbox', { name: 'Search people or organisations' }))
  await user.type(screen.getByRole('textbox', { name: 'Search people or organisations' }), 'BLA')
  expect(rowNames()).toEqual(['person-row-blair'])
})

test('hidden people appear, marked, once asked for in the filter', async () => {
  const user = await renderPage()
  await user.type(screen.getByRole('textbox', { name: 'Search people or organisations' }), 'casey')
  expect(screen.getByText(/1 hidden person matches: turn on Show hidden people/)).toBeInTheDocument()

  await openFilter(user)
  await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Show hidden people 1' }))
  await user.keyboard('{Escape}')
  expect(rowNames()).toEqual(['person-row-casey'])
  expect(within(screen.getByTestId('person-row-casey')).getByText('Hidden')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Filter, 1 on' })).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('1 of 3 people')

  await user.click(screen.getByRole('button', { name: 'Remove “Hidden people shown”' }))
  expect(screen.queryByTestId('person-row-casey')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus()
})

test('Show hidden people is offered only when someone is hidden', async () => {
  const user = await renderPage({ ...directory, people: [alex, blair] })
  await openFilter(user)
  expect(await screen.findByRole('menuitem', { name: /^Organisation/ })).toBeInTheDocument()
  expect(screen.queryByRole('menuitemcheckbox')).not.toBeInTheDocument()
})

test('with no organisations and no one hidden there is nothing to filter by', async () => {
  await renderPage({ people: [alex, blair], organisations: [] })
  expect(screen.queryByRole('button', { name: /^Filter/ })).not.toBeInTheDocument()
})

test('a choice goes with its control: with the last hidden person, and with the last organisation', async () => {
  const user = await renderPage()
  const reload = async (data: PeopleDirectory) => {
    vi.mocked(fetchPeopleDirectory).mockResolvedValue(data)
    await act(async () => { window.dispatchEvent(new Event('focus')) })
  }
  await openOrganisations(user)
  await user.click(screen.getByRole('menuitemcheckbox', { name: 'No organisation 1' }))
  await user.click(screen.getByRole('menuitem', { name: 'Back from Organisation' }))
  await user.click(screen.getByRole('menuitemcheckbox', { name: 'Show hidden people 1' }))
  await user.keyboard('{Escape}')
  expect(rowNames()).toEqual(['person-row-blair', 'person-row-casey'])

  await reload({ people: [alex, blair, { ...casey, hidden: false }], organisations: [] })
  expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair', 'person-row-casey'])
  // Nor does it come back with them.
  await reload(directory)
  expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair'])
})

test('Clear search and filters brings everyone back', async () => {
  const user = await renderPage()
  await openOrganisations(user)
  await user.click(screen.getByRole('menuitemcheckbox', { name: 'ACME 1' }))
  await user.keyboard('{Escape}')
  await user.type(screen.getByRole('textbox', { name: 'Search people or organisations' }), 'nobody')
  expect(screen.getByText(/No people match/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Clear search and filters' }))
  expect(screen.getByRole('textbox', { name: 'Search people or organisations' })).toHaveValue('')
  expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair'])
  expect(screen.queryByRole('group', { name: 'Filters on' })).not.toBeInTheDocument()
})

describe('the organisation filter', () => {
  test('offers each organisation and No organisation, with the people each would list', async () => {
    const user = await renderPage()
    await openOrganisations(user)
    // Casey is hidden, so not counted until they are shown.
    expect(screen.getAllByRole('menuitemcheckbox').map((option) => option.textContent)).toEqual(['ACME1', 'No organisation1'])

    await user.click(screen.getByRole('menuitemcheckbox', { name: 'No organisation 1' }))
    expect(rowNames()).toEqual(['person-row-blair'])
    await user.click(screen.getByRole('menuitem', { name: 'Back from Organisation' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Show hidden people 1' }))
    expect(rowNames()).toEqual(['person-row-blair', 'person-row-casey'])
    await user.click(screen.getByRole('menuitem', { name: /^Organisation/ }))
    expect(screen.getByRole('menuitemcheckbox', { name: 'No organisation 2' })).toBeChecked()
  })

  test('several show anyone in any of them', async () => {
    const dana = person({ id: 'dana', name: 'Dana', organisation_id: 'globex', organisation_name: 'Globex' })
    const user = await renderPage({
      people: [alex, blair, casey, dana], organisations: [organisation('acme', 'ACME', 1), organisation('globex', 'Globex', 1)],
    })
    await openOrganisations(user)
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'ACME 1' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Globex 1' }))
    expect(rowNames()).toEqual(['person-row-alex', 'person-row-dana'])
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Organisation: ACME or Globex. Change' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair', 'person-row-dana'])
  })
})

describe('Manage organisations', () => {
  const renameTo = async (user: User, name: string) => {
    await user.click(screen.getByRole('button', { name: 'Rename ACME' }))
    const field = screen.getByRole('textbox', { name: 'New name for ACME' })
    expect(field).toHaveFocus()
    await user.clear(field)
    await user.type(field, `${name}{Enter}`)
  }

  test('lists each with everyone in it, and gives focus back to the filter', async () => {
    const user = await renderPage()
    const dialog = await openManage(user)
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['ACME1 person'])
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus())
  })

  test('Escape leaves the name being typed, not the dialog, and Cancel leaves an organisation alone', async () => {
    const user = await renderPage()
    await openManage(user)
    await user.click(screen.getByRole('button', { name: 'Rename ACME' }))
    await user.keyboard('X{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename ACME' })).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Delete ACME' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete ACME' })).toHaveFocus())
    expect(renameOrganisation).not.toHaveBeenCalled()
    expect(deleteOrganisation).not.toHaveBeenCalled()
  })

  test('a new name shows on its people, even if the read after it fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(renameOrganisation).mockResolvedValue(organisation('acme', 'ACME Ltd', 1))
    const user = await renderPage()
    vi.mocked(fetchPeopleDirectory).mockRejectedValue(new Error('offline'))
    await openManage(user)
    await renameTo(user, ' ACME Ltd ')

    expect(renameOrganisation).toHaveBeenCalledWith('acme', 'ACME', 'ACME Ltd')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename ACME Ltd' })).toHaveFocus())
    expect(screen.getByTestId('person-row-alex')).toHaveTextContent('ACME Ltd')
  })

  test('while a name is typed on a phone the dialog ends above the keyboard, with the field in view', async () => {
    const view = Object.assign(new EventTarget(), { height: window.innerHeight, scale: 1 })
    vi.stubGlobal('visualViewport', view)
    const intoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {})
    onTestFinished(() => { vi.unstubAllGlobals(); intoView.mockRestore() })
    const user = await renderPage()
    const dialog = await openManage(user)
    await user.click(screen.getByRole('button', { name: 'Rename ACME' }))
    intoView.mockClear()

    view.height = window.innerHeight - 300
    act(() => { view.dispatchEvent(new Event('resize')) })
    // With room for the bar an iPhone floats above it.
    expect(dialog.style.getPropertyValue('--keyboard')).toBe('356px')
    expect(intoView.mock.contexts[0]).toContainElement(screen.getByRole('textbox', { name: 'New name for ACME' }))

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(dialog.style.getPropertyValue('--keyboard')).toBe('')
  })

  test('a name another has is refused where it was typed', async () => {
    vi.mocked(renameOrganisation).mockRejectedValue({ code: '23505' })
    const user = await renderPage()
    await openManage(user)
    await renameTo(user, 'Globex')
    expect(await screen.findByRole('alert')).toHaveTextContent('Another organisation already has that name.')
    expect(screen.getByRole('textbox', { name: 'New name for ACME' })).toHaveValue('Globex')
  })

  test('a name changed in another tab first is read again, not written over', async () => {
    vi.mocked(renameOrganisation).mockRejectedValue({ code: 'SP002' })
    const user = await renderPage()
    await openManage(user)
    vi.mocked(fetchPeopleDirectory).mockResolvedValue({
      people: [{ ...alex, organisation_name: 'ACME Group' }, blair, casey], organisations: [organisation('acme', 'ACME Group', 1)],
    })
    await renameTo(user, 'ACME Ltd')
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith({ title: 'Changed in another tab — refreshed', variant: 'error' }))
    expect(await screen.findByRole('button', { name: 'Rename ACME Group' })).toBeInTheDocument()
  })

  test('deleting one takes it off its people and out of the filter, and deletes nobody', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(deleteOrganisation).mockResolvedValue(undefined)
    const user = await renderPage()
    await openOrganisations(user)
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'ACME 1' }))
    await user.click(screen.getByRole('menuitem', { name: 'Manage organisations…' }))
    // Only the delete itself can bring the list up to date.
    vi.mocked(fetchPeopleDirectory).mockRejectedValue(new Error('offline'))
    await user.click(await screen.findByRole('button', { name: 'Delete ACME' }))

    const question = screen.getByRole('alertdialog', { name: 'Delete ACME?' })
    expect(question).toHaveTextContent('1 person will have no organisation. No person is deleted.')
    await user.click(within(question).getByRole('button', { name: 'Delete organisation' }))

    await waitFor(() => expect(mockToast).toHaveBeenCalledWith({ title: 'Deleted ACME' }))
    expect(deleteOrganisation).toHaveBeenCalledWith('acme')
    expect(await screen.findByText(/^No organisations\./)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair'])
    expect(screen.queryByText('ACME')).not.toBeInTheDocument()
  })
})

describe('adding a person', () => {
  test('keeps the created person in the directory if the follow-up read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const created = { ...blair, id: 'new-person', name: 'Dana' }
    vi.mocked(createPerson).mockResolvedValue(created)
    const user = await renderPage()
    vi.mocked(fetchPeopleDirectory).mockRejectedValueOnce(new Error('offline'))
    await user.click(screen.getByRole('button', { name: 'New person' }))
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Dana')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/people/new-person'))
    expect(screen.getByTestId('person-row-new-person')).toHaveTextContent('Dana')
    expect(within(screen.getByTestId('person-row-new-person')).getAllByRole('cell')[2]).toHaveTextContent('0')
  })
  test('an empty directory explains both ways to add someone', async () => {
    await renderPage({ people: [], organisations: [] })
    expect(screen.getByText(/Name a speaker in any transcript, or add someone here and match their voice later/))
      .toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New person' })).toBeInTheDocument()
  })

  test('a namesake is created knowingly, with Create another', async () => {
    vi.mocked(createPerson).mockResolvedValue({ ...blair, id: 'blair-2' })
    mockSearch = `from=${TRANSCRIPT_ID}`
    const user = await renderPage()

    await user.click(screen.getByRole('button', { name: 'New person' }))
    const field = screen.getByRole('textbox', { name: 'Name' })
    await user.type(field, 'Blai')
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument()
    await user.type(field, 'r ')
    expect(screen.getByText('Already in your directory:')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create another “Blair”' }))

    await waitFor(() => expect(createPerson).toHaveBeenCalledWith('Blair', expect.any(String)))
    // Straight to their page, keeping the way back to the editor.
    expect(mockPush).toHaveBeenCalledWith(`/people/blair-2?from=${TRANSCRIPT_ID}`)
  })

  test('a name sent again after a lost answer keeps its id, and only until the dialog closes', async () => {
    vi.mocked(createPerson).mockRejectedValue(new TypeError('Failed to fetch'))
    const user = await renderPage()
    const send = async (name: string) => {
      const sent = vi.mocked(createPerson).mock.calls.length
      const field = screen.getByRole('textbox', { name: 'Name' })
      await user.clear(field)
      await user.type(field, name)
      await user.click(screen.getByRole('button', { name: 'Create' }))
      await waitFor(() => expect(createPerson).toHaveBeenCalledTimes(sent + 1))
      await screen.findByRole('alert')
      return vi.mocked(createPerson).mock.lastCall![1]
    }

    await user.click(screen.getByRole('button', { name: 'New person' }))
    const dana = await send('Dana')
    expect(await send(' Dana ')).toBe(dana)
    expect(await send('Dan')).not.toBe(dana)
    expect(await send('Dana')).toBe(dana)

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'New person' }))
    expect(await send('Dana')).not.toBe(dana)
  })

  test.each([
    ['from the list', directory], ['from the empty page', { people: [], organisations: [] }],
  ])('closing without adding gives focus back to the button, %s', async (_where, data) => {
    const user = await renderPage(data)
    const button = screen.getByRole('button', { name: 'New person' })
    await user.click(button)
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(button).toHaveFocus())
    await user.click(button)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(button).toHaveFocus())
  })

  test('closing gives New person the focus in Safari too, where a click never did', async () => {
    const user = await renderPage()
    // Unlike user.click, this leaves the focus where it was: nowhere.
    fireEvent.click(screen.getByRole('button', { name: 'New person' }))
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'New person' })).toHaveFocus())
  })

  test('a blank name is not sent', async () => {
    const user = await renderPage()
    await user.click(screen.getByRole('button', { name: 'New person' }))
    await user.type(screen.getByRole('textbox', { name: 'Name' }), '   ')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name.')
    expect(createPerson).not.toHaveBeenCalled()
  })
})

test('arriving from the editor offers the way back and keeps it on every link', async () => {
  mockSearch = `from=${TRANSCRIPT_ID}`
  await renderPage()

  expect(screen.getByRole('link', { name: 'Back to “Q3 steering”' })).toHaveAttribute('href', `/editor/${TRANSCRIPT_ID}`)
  expect(screen.getByRole('link', { name: 'Blair' })).toHaveAttribute('href', `/people/blair?from=${TRANSCRIPT_ID}`)
})

test('a from that is not a transcript id is ignored', async () => {
  mockSearch = 'from=javascript:alert(1)'
  await renderPage()
  expect(screen.queryByRole('link', { name: /Back to/ })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Blair' })).toHaveAttribute('href', '/people/blair')
})

test('a failed load offers to try again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(fetchPeopleDirectory).mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(directory)
  const user = userEvent.setup()
  render(page())

  await user.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByTestId('person-row-alex')).toBeInTheDocument()
})

test('while loading, shows the heading and placeholder rows in the loaded layout', async () => {
  let finish!: (value: PeopleDirectory) => void
  vi.mocked(fetchPeopleDirectory).mockReturnValue(new Promise((resolve) => { finish = resolve }))
  render(page())

  expect(screen.getByTestId('people-list-skeleton')).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'People', level: 1 })).toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Search people or organisations' })).not.toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Loading people…'))

  await act(async () => finish(directory))
  expect(screen.getByRole('textbox', { name: 'Search people or organisations' })).toBeInTheDocument()
  expect(rowNames()).toEqual(['person-row-alex', 'person-row-blair'])
})
