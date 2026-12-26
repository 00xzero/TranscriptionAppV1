import { beforeEach, describe, expect, test, vi } from 'vitest'
import React from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import UnfiledPage from '@/app/(app)/unfiled/page'
import { makeProject, makeTranscript, projectProviderData, rowTestIds, transcriptProviderData } from './fixtures'

vi.mock('@/lib/auth/AuthProvider', () => ({ useAuth: () => ({ userId: 'app-user-a' }) }))
const mockUseTranscriptsData = vi.fn()
vi.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => projectProviderData([makeProject()]),
  useTranscriptsData: () => mockUseTranscriptsData(),
}))

const show = (transcripts: ReturnType<typeof makeTranscript>[], state = {}) => {
  const data = { ...transcriptProviderData(transcripts), ...state }
  mockUseTranscriptsData.mockReturnValue(data)
  return { data, ...render(<UnfiledPage />) }
}

describe('UnfiledPage', () => {
  beforeEach(() => { mockUseTranscriptsData.mockReset() })

  test('lists only the transcripts in no project, the last changed first', () => {
    const { container } = show([
      makeTranscript({ id: 'older', updated_at: '2026-09-01T10:00:00Z' }),
      makeTranscript({ id: 'filed', project_id: 'project-a' }),
      makeTranscript({ id: 'newer', updated_at: '2026-09-01T11:00:00Z' }),
    ])

    expect(screen.getByRole('heading', { level: 1, name: 'Unfiled' })).toBeInTheDocument()
    expect(rowTestIds(container)).toEqual(['transcript-row-newer', 'transcript-row-older'])
    expect(screen.getByText('2 transcripts')).toBeInTheDocument()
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
