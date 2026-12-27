import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import JSZip from 'jszip'
import ExportModal from '@/components/ExportModal'
import { downloadFile } from '@/lib/downloadFile'
import { deleteQueue } from '@/lib/transcripts/deleteQueue'
import type { ExportRequest } from '@/lib/transcripts/useTranscriptActions'

vi.mock('@/lib/downloadFile', () => ({ downloadFile: vi.fn() }))
// A delete that is never answered.
vi.mock('@/lib/transcripts/delete-client', () => ({ deleteTranscriptRequest: () => new Promise(() => {}) }))

type Target = ExportRequest['transcripts'][number]
const target = (title: string, status: Target['status'] = 'completed'): Target =>
  ({ id: title.toLowerCase(), title, project_id: null, status })
const ONE: ExportRequest = { transcripts: [target('Kickoff')] }

/** The server's answer for a file, with the format's ending. */
const file = (name: string, text = `text of ${name}`) =>
  new Response(text, { headers: { 'Content-Type': 'text/plain', 'Content-Disposition': `attachment; filename="${name}"` } })
const refused = (status: number) => new Response('{}', { status })

/** Answers by transcript id, held back until let go when `held`. */
let answers: Record<string, () => Response | Promise<Response>>
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  init?.signal?.throwIfAborted()
  const [, id, format] = url.match(/^\/api\/transcripts\/([^/]+)\/export\/(\w+)\?time_zone=/)!
  return (answers[id] ?? (() => file(`${id}.${format}`)))()
})
const asked = () => fetchMock.mock.calls.map(([url]) => url.match(/transcripts\/([^/]+)/)![1])
const downloads = () => vi.mocked(downloadFile).mock.calls.map(([each]) => each)
const read = (each: File) => new Promise<ArrayBuffer>((resolve) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result as ArrayBuffer)
  reader.readAsArrayBuffer(each)
})
async function unzip(each: File) {
  const zip = await JSZip.loadAsync(await read(each))
  return Object.fromEntries(await Promise.all(Object.values(zip.files).map(async (entry) => [entry.name, await entry.async('string')])))
}

function show(request: ExportRequest) {
  const user = userEvent.setup()
  const onClose = vi.fn(() => view.rerender(<ExportModal request={null} onClose={onClose} />))
  const view = render(<ExportModal request={request} onClose={onClose} />)
  return { user, onClose, reopen: (next: ExportRequest) => view.rerender(<ExportModal request={next} onClose={onClose} />) }
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  answers = {}
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => deleteQueue.close())

describe('one transcript', () => {
  test('is a plain file in the format chosen, and the dialog closes once it has said so', async () => {
    const { user, onClose } = show(ONE)
    expect(screen.getByRole('dialog', { name: 'Export Transcript' })).toHaveTextContent('“Kickoff”')
    await user.click(screen.getByRole('radio', { name: 'VTT' }))
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    await press('Export')

    await waitFor(() => expect(status).toHaveTextContent('Download started.'))
    expect(downloads().map(({ name }) => name)).toEqual(['kickoff.vtt'])
    expect(new TextDecoder().decode(await read(downloads()[0]))).toBe('text of kickoff.vtt')
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1), { timeout: 2500 })
  })

  test('says when it failed, and can be tried again in another format', async () => {
    answers.kickoff = () => refused(500)
    const { user } = show(ONE)
    await press('Export')
    expect(await screen.findByRole('alert')).toHaveTextContent('This transcript couldn’t be exported.')
    expect(downloads()).toEqual([])

    answers = {}
    await user.click(screen.getByRole('radio', { name: 'TXT' }))
    await press('Try again')
    await waitFor(() => expect(downloads().map(({ name }) => name)).toEqual(['kickoff.txt']))
  })

  test('that isn’t finished can’t be exported', () => {
    show({ transcripts: [target('Kickoff', 'processing')] })
    expect(screen.getByRole('listitem')).toHaveTextContent('KickoffTranscribing')
    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument()
  })

  test('opens afresh: the default format, and no old error', async () => {
    answers.kickoff = () => refused(500)
    const { user, reopen } = show(ONE)
    await user.click(screen.getByRole('radio', { name: 'TXT' }))
    await press('Export')
    await screen.findByRole('alert')
    await press('Close')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    reopen({ ...ONE })
    expect(screen.getByRole('radio', { name: 'Word (.docx)' })).toBeChecked()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('from the editor', () => {
  test('reads the transcript only once the edits are saved', async () => {
    let finishSaving: (saved: boolean) => void = () => {}
    show({ ...ONE, saveEdits: () => new Promise((resolve) => { finishSaving = resolve }) })
    await press('Export')
    expect(screen.getByRole('status')).toHaveTextContent('Preparing your export…')
    expect(fetchMock).not.toHaveBeenCalled()
    await act(async () => finishSaving(true))
    await waitFor(() => expect(downloads()).toHaveLength(1))
  })

  test('says when edits could not be saved, and exports without them only when asked', async () => {
    show({ ...ONE, saveEdits: async () => false })
    await press('Export')
    expect(await screen.findByRole('alert')).toHaveTextContent('Some of your edits may not be saved yet')
    expect(fetchMock).not.toHaveBeenCalled()
    await press('Export anyway')
    await waitFor(() => expect(downloads()).toHaveLength(1))
  })

  test('closed while it saves, nothing is exported', async () => {
    let finishSaving: (saved: boolean) => void = () => {}
    const { user } = show({ ...ONE, saveEdits: () => new Promise((resolve) => { finishSaving = resolve }) })
    await press('Export')
    await user.keyboard('{Escape}')
    await act(async () => finishSaving(true))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('many', () => {
  test('are one ZIP with a file each, and the same name twice is told apart', async () => {
    answers = {
      kickoff: () => file('Weekly_TXT_2026-07-01.txt', 'first'),
      review: () => file('weekly_TXT_2026-07-01.txt', 'second'),
      retro: () => file('Weekly_TXT_2026-07-01.txt', 'third'),
    }
    const onExported = vi.fn()
    const { user } = show({ transcripts: ['Kickoff', 'Review', 'Retro', 'Notes'].map((title) => target(title)), onExported })
    expect(screen.getByRole('dialog', { name: 'Export 4 transcripts' })).toHaveTextContent('One ZIP with 4 separate files.')
    await user.click(screen.getByRole('radio', { name: 'TXT' }))
    await press('Export')
    await waitFor(() => expect(downloads()).toHaveLength(1))
    expect(downloads()[0].name).toMatch(/^Transcripts_TXT_\d{4}-\d\d-\d\d\.zip$/)
    expect(await unzip(downloads()[0])).toEqual({
      'Weekly_TXT_2026-07-01.txt': 'first',
      'weekly_TXT_2026-07-01 (2).txt': 'second',
      'Weekly_TXT_2026-07-01 (3).txt': 'third',
      'notes.txt': 'text of notes.txt',
    })
    expect(onExported).toHaveBeenCalledExactlyOnceWith(new Set())
  })

  test('those that aren’t finished are named and never asked for; one left is a plain file', async () => {
    const { user } = show({ transcripts: [target('Kickoff'), target('Review', 'queued'), target('Retro', 'error'), target('Notes', 'created')] })
    const dialog = screen.getByRole('dialog', { name: '1 of 4 ready to export' })
    expect(dialog).toHaveTextContent('“Kickoff”')
    expect(within(dialog).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['ReviewQueued', 'RetroFailed', 'NotesNot started'])
    await user.click(screen.getByRole('radio', { name: 'Markdown (.md)' }))
    await press('Export')
    await waitFor(() => expect(downloads().map(({ name }) => name)).toEqual(['kickoff.md']))
    expect(asked()).toEqual(['kickoff'])
  })

  test('one failing doesn’t lose the others, and Try again asks only for it', async () => {
    answers = { review: () => refused(500), retro: () => file('Weekly.docx'), notes: () => Promise.reject(new TypeError('offline')) }
    const onExported = vi.fn()
    const { onClose } = show({ transcripts: ['Kickoff', 'Review', 'Retro', 'Notes'].map((title) => target(title)), onExported })
    await press('Export')
    expect(await screen.findByRole('alert')).toHaveTextContent('2 transcripts exported. 2 couldn’t be exported.')
    // Of the next download, not of the first.
    expect(screen.getByRole('dialog', { name: '2 of 4 exported' })).toHaveTextContent('One ZIP with 2 separate files.')
    expect(within(screen.getByRole('list', { name: 'Not exported' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Review', 'Notes'])
    expect(Object.keys(await unzip(downloads()[0]))).toEqual(['kickoff.docx', 'Weekly.docx'])
    expect(onExported).toHaveBeenLastCalledWith(new Set(['review', 'notes']))
    // What comes next belongs with what was downloaded.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()

    fetchMock.mockClear()
    // The same name as one in the first ZIP.
    answers = { review: () => file('Weekly.docx'), notes: () => refused(500) }
    await press('Try again')
    await waitFor(() => expect(downloads()).toHaveLength(2))
    expect(asked()).toEqual(['review', 'notes'])
    expect(downloads()[1].name).toBe('Weekly (2).docx')
    expect(onExported).toHaveBeenLastCalledWith(new Set(['notes']))
    expect(screen.getByRole('dialog', { name: '3 of 4 exported' })).toHaveTextContent('“Notes”')

    answers = {}
    await press('Try again')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Download started.'))
    await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: 2500 })
  })

  test('one the server says is gone or unfinished is skipped and named, and not tried again', async () => {
    answers = { review: () => refused(404), retro: () => refused(409) }
    const onExported = vi.fn()
    show({ transcripts: ['Kickoff', 'Review', 'Retro'].map((title) => target(title)), onExported })
    await press('Export')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 transcript exported. The rest were skipped'))
    expect(within(screen.getByRole('list', { name: 'Skipped' })).getAllByRole('listitem').map((item) => item.textContent))
      .toEqual(['ReviewNo longer exists', 'RetroNot finished'])
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(onExported).toHaveBeenCalledExactlyOnceWith(new Set())
  })

  test('one being deleted by the time its turn comes is skipped and named, on Try again too', async () => {
    const startDeleting = (id: string) => deleteQueue.add([{ id, title: id }], 'user-a')
    answers = { review: () => refused(500), retro: () => { startDeleting('notes'); return refused(500) } }
    const onExported = vi.fn()
    show({ transcripts: ['Kickoff', 'Review', 'Retro', 'Notes'].map((title) => target(title)), onExported })
    await press('Export')
    await screen.findByRole('alert')
    const skipped = () => within(screen.getByRole('list', { name: 'Skipped' })).getAllByRole('listitem').map((item) => item.textContent)
    expect(skipped()).toEqual(['NotesBeing deleted'])
    expect(asked()).toEqual(['kickoff', 'review', 'retro'])

    startDeleting('review')
    answers = {}
    fetchMock.mockClear()
    await press('Try again')
    await waitFor(() => expect(skipped()).toEqual(['NotesBeing deleted', 'ReviewBeing deleted']))
    expect(asked()).toEqual(['retro'])
    expect(onExported).toHaveBeenLastCalledWith(new Set())
  })

  test('asks for three at a time', async () => {
    const waiting: (() => void)[] = []
    const titles = ['a', 'b', 'c', 'd', 'e']
    answers = Object.fromEntries(titles.map((id) => [id, () => new Promise<Response>((resolve) => { waiting.push(() => resolve(file(`${id}.docx`))) })]))
    show({ transcripts: titles.map((title) => target(title)) })
    await press('Export')
    await waitFor(() => expect(asked()).toEqual(['a', 'b', 'c']))
    await act(async () => waiting[1]())
    await waitFor(() => expect(asked()).toEqual(['a', 'b', 'c', 'd']))
    expect(screen.getByRole('status')).toHaveTextContent('1 of 5')
  })

  test.each([
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['Cancel', () => press('Cancel')],
  ])('%s closes it during an export, and nothing arrives afterwards', async (_, stop) => {
    let answer: () => void = () => {}
    answers.kickoff = () => new Promise((resolve) => { answer = () => resolve(file('kickoff.docx')) })
    const onExported = vi.fn()
    const { onClose } = show({ transcripts: ['Kickoff', 'Review', 'Retro', 'Notes'].map((title) => target(title)), onExported })
    await press('Export')
    expect(screen.getByRole('status')).toHaveTextContent('Closing this cancels it.')
    await waitFor(() => expect(asked()).toHaveLength(4))
    const signal = fetchMock.mock.calls[0][1]!.signal!
    expect(signal.aborted).toBe(false)
    await stop()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(signal.aborted).toBe(true)
    await act(async () => answer())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(downloads()).toEqual([])
    expect(onExported).not.toHaveBeenCalled()
  })

  test('closed as the last answer comes, one that would have been skipped, it unticks nothing', async () => {
    let answer: () => void = () => {}
    // Answers whatever the request was told, as one already on its way does.
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve(refused(409)) }))
    const onExported = vi.fn()
    show({ ...ONE, onExported })
    await press('Export')
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await userEvent.keyboard('{Escape}')
    await act(async () => answer())
    expect(onExported).not.toHaveBeenCalled()
  })

  test('a press while it fades out starts nothing', async () => {
    // jsdom runs no animations, so the dialog is told that one is running.
    const styles = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = styles(element, pseudo)
      if (element.getAttribute('role') === 'dialog') Object.defineProperty(style, 'animationName', { configurable: true, get: () => element.getAttribute('data-state') })
      return style
    })
    show(ONE)
    const button = screen.getByRole('button', { name: 'Export' })
    await userEvent.keyboard('{Escape}')
    expect(button).toBeInTheDocument()
    fireEvent.click(button)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('signed out, it stops and says so', async () => {
    answers = Object.fromEntries(['kickoff', 'review', 'retro'].map((id) => [id, () => refused(401)]))
    const onExported = vi.fn()
    show({ transcripts: ['Kickoff', 'Review', 'Retro', 'Notes'].map((title) => target(title)), onExported })
    await press('Export')
    expect(await screen.findByRole('alert')).toHaveTextContent('Please sign in to export.')
    expect(asked()).not.toContain('notes')
    expect(onExported).not.toHaveBeenCalled()
  })
})

test('the keyboard stays on the button through a failed export, and Tab stays in the dialog', async () => {
  answers.kickoff = () => refused(500)
  const { user } = show(ONE)
  await waitFor(() => expect(screen.getByRole('radio', { name: 'Word (.docx)' })).toHaveFocus())
  await user.tab()
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
  await user.tab()
  await user.keyboard('{Enter}')
  await screen.findByRole('alert')
  expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus()
  await user.tab()
  expect(screen.getByRole('radio', { name: 'Word (.docx)' })).toHaveFocus()
})
