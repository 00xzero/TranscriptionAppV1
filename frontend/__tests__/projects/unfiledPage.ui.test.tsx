import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import UnfiledPage from '@/app/(app)/unfiled/page'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeProject, makeTranscript, NOTHING_STARTING, projectProviderData, rowTestIds, transcriptProviderData } from './fixtures'

vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ userId: 'app-user-a' }) }))
const mockUseTranscriptsData = vi.fn()
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => projectProviderData([makeProject()]),
  useTranscriptsData: () => mockUseTranscriptsData(),
  useTranscriptStarts: () => NOTHING_STARTING,
}))

const show = (transcripts: ReturnType<typeof makeTranscript>[], state = {}) => {
  const data = { ...transcriptProviderData(transcripts), ...state }
  mockUseTranscriptsData.mockReturnValue(data)
  return { data, ...render(<UnfiledPage />, { wrapper: TooltipProvider }) }
}

describe('UnfiledPage', () => {
  beforeEach(() => { mockUseTranscriptsData.mockReset() })

  test('lists only the transcripts in no project, the newest first', () => {
    const { container } = show([
      makeTranscript({ id: 'older', created_at: '2026-09-01T10:00:00Z', updated_at: '2026-09-02T10:00:00Z' }),
      makeTranscript({ id: 'filed', project_id: 'project-a' }),
      makeTranscript({ id: 'newer', created_at: '2026-09-01T11:00:00Z' }),
    ])

    expect(screen.getByRole('heading', { level: 1, name: 'Unfiled' })).toBeInTheDocument()
    expect(rowTestIds(container)).toEqual(['transcript-row-newer', 'transcript-row-older'])
    expect(screen.getByText('2 transcripts')).toBeInTheDocument()
    // They would all say Unfiled.
    expect(screen.queryByRole('columnheader', { name: 'Project' })).not.toBeInTheDocument()
  })

  test('says everything is filed when nothing is waiting', () => {
    show([makeTranscript({ project_id: 'project-a' })])
    expect(screen.getByRole('heading', { level: 1, name: 'Unfiled' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Everything’s filed' })).toBeInTheDocument()
  })

  test('says it is loading, not empty, until the list has been read', async () => {
    show([], { transcriptsLoading: true })
    expect(await screen.findByText('Loading transcripts…')).toBeInTheDocument()
    expect(screen.queryByText('Everything’s filed')).not.toBeInTheDocument()
  })

  test('a first read that fails offers another try, never the empty state', async () => {
    const { data } = show([], { transcriptError: new Error('offline') })
    expect(screen.queryByText('Everything’s filed')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(data.refetchTranscripts).toHaveBeenCalledTimes(1)
  })

  test('keeps its rows when a later read fails', () => {
    show([makeTranscript({ title: 'Loose note' })], { transcriptError: new Error('offline') })
    expect(screen.getByText('Loose note')).toBeInTheDocument()
  })

  test('a delete of the only one that fails says so, though its row went at once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { data, rerender } = show([makeTranscript({ title: 'Loose note' })])
    let fail!: (error: Error) => void
    data.deleteTranscript.mockReturnValue(new Promise((_, reject) => { fail = reject }))
    await userEvent.click(screen.getByRole('button', { name: 'More options for Loose note' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    mockUseTranscriptsData.mockReturnValue({ ...data, transcripts: [] })
    rerender(<UnfiledPage />)
    await act(async () => fail(new Error('offline')))
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to delete transcript')
    vi.mocked(console.error).mockRestore()
  })

  test('what is ticked can still be reached once all of it has been filed elsewhere', async () => {
    const loose = makeTranscript({ title: 'Loose note' })
    const { data, rerender } = show([loose])
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Loose note' }))
    mockUseTranscriptsData.mockReturnValue({ ...data, transcripts: [{ ...loose, project_id: 'project-a' }] })
    rerender(<UnfiledPage />)
    expect(screen.getByRole('region', { name: 'Selected transcripts' })).toHaveTextContent('1 not shown')
    await userEvent.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(screen.getByText('Everything’s filed')).toBeInTheDocument()
  })

  test.each([
    ['Move to Project…', 'dialog', 'Move “Loose note”'],
    ['Delete', 'alertdialog', 'Delete "Loose note"?'],
  ])('%s opens its dialog for the chosen row', async (item, role, name) => {
    show([makeTranscript({ title: 'Loose note' })])
    await userEvent.click(screen.getByRole('button', { name: 'More options for Loose note' }))
    await userEvent.click(screen.getByRole('menuitem', { name: item }))
    expect(screen.getByRole(role, { name })).toBeInTheDocument()
  })
})
