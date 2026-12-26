import { beforeEach, describe, expect, type Mock, test, vi } from 'vitest'
const mockFrom = vi.fn()
const mockGetCurrentUserId = vi.fn()
const mockRpc = vi.fn()

vi.mock('@/lib/auth/current-user-id', () => ({
  getCurrentUserId: () => mockGetCurrentUserId(),
}))

vi.mock('@/infra/supabase/client', () => ({
  createClient: () => ({
    from: mockFrom,
    rpc: mockRpc,
  }),
}))

const {
  createProject,
  fetchProjectBranchTranscriptCount,
  fetchProjects,
  fetchTranscriptSummaries,
  moveTranscripts,
  moveTranscriptToProject,
  returnTranscriptsToProject,
  renameProject,
} = await vi.importActual<typeof import('@/lib/supabase/queries')>('@/lib/supabase/queries')

import { TranscriptSummarySchema } from '@/contracts/db'
import { makeTranscript } from './fixtures'

const summaryId = (index: number) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`

function paginatedBuilder(pages: Array<Array<{ id: string } & Record<string, unknown>>>) {
  const builder: {
    select: Mock
    order: Mock
    abortSignal: Mock
    range: Mock
  } = {
    select: vi.fn(),
    order: vi.fn(),
    abortSignal: vi.fn(),
    range: vi.fn(),
  }
  builder.select.mockReturnValue(builder)
  builder.order.mockReturnValue(builder)
  builder.abortSignal.mockReturnValue(builder)
  pages.forEach((page) => builder.range.mockResolvedValueOnce({ data: page, error: null }))
  return builder
}

describe('project list queries', () => {
  const { signal } = new AbortController()

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetCurrentUserId.mockResolvedValue('user-a')
  })

  test('fetchProjects paginates, de-duplicates overlaps, and uses deterministic ordering', async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({ id: `project-${index}` }))
    const builder = paginatedBuilder([
      firstPage,
      [{ id: 'project-999' }, { id: 'project-1000' }],
    ])
    mockFrom.mockReturnValue(builder)

    const projects = await fetchProjects(signal)

    expect(mockFrom).toHaveBeenCalledWith('projects')
    expect(builder.order).toHaveBeenNthCalledWith(1, 'name', { ascending: true })
    expect(builder.order).toHaveBeenNthCalledWith(2, 'id', { ascending: true })
    expect(builder.order).toHaveBeenNthCalledWith(3, 'name', { ascending: true })
    expect(builder.order).toHaveBeenNthCalledWith(4, 'id', { ascending: true })
    expect(builder.range.mock.calls).toEqual([[0, 999], [1000, 1999]])
    expect(builder.abortSignal.mock.calls).toEqual([[signal], [signal]])
    expect(projects).toHaveLength(1001)
  })

  test('fetchTranscriptSummaries paginates while preserving newest-first ordering', async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) =>
      makeTranscript({ id: summaryId(index) })
    )
    const builder = paginatedBuilder([firstPage, []])
    mockFrom.mockReturnValue(builder)

    const transcripts = await fetchTranscriptSummaries(signal)

    expect(mockFrom).toHaveBeenCalledWith('transcripts')
    expect(builder.order).toHaveBeenNthCalledWith(1, 'created_at', { ascending: false })
    expect(builder.order).toHaveBeenNthCalledWith(2, 'id', { ascending: true })
    expect(builder.range.mock.calls).toEqual([[0, 999], [1000, 1999]])
    expect(builder.abortSignal.mock.calls).toEqual([[signal], [signal]])
    expect(transcripts).toHaveLength(1000)
  })

  test('fetchTranscriptSummaries selects exactly the summary columns', async () => {
    const builder = paginatedBuilder([[]])
    mockFrom.mockReturnValue(builder)

    await fetchTranscriptSummaries(signal)

    expect(builder.select).toHaveBeenCalledTimes(1)
    const columns = String(builder.select.mock.calls[0][0]).split(', ').sort()
    expect(columns).toEqual(Object.keys(TranscriptSummarySchema.shape).sort())
  })

  test('fetchTranscriptSummaries reduces full rows to the summary fields', async () => {
    const builder = paginatedBuilder([[makeTranscript({ id: summaryId(1) })]])
    mockFrom.mockReturnValue(builder)

    const [summary] = await fetchTranscriptSummaries(signal)

    expect(Object.keys(summary).sort()).toEqual(Object.keys(TranscriptSummarySchema.shape).sort())
  })

  test('fetchTranscriptSummaries rejects a malformed row', async () => {
    const builder = paginatedBuilder([[
      makeTranscript({ id: summaryId(1) }),
      { ...makeTranscript({ id: summaryId(2) }), status: 'archived' },
    ]])
    mockFrom.mockReturnValue(builder)

    await expect(fetchTranscriptSummaries(signal)).rejects.toThrow()
  })

  test('creates and renames projects and returns the selected rows', async () => {
    const created = { id: 'project-new', user_id: 'user-a', parent_id: null, name: 'New' }
    const createBuilder: Record<string, Mock> = {}
    createBuilder.insert = vi.fn(() => createBuilder)
    createBuilder.select = vi.fn(() => createBuilder)
    createBuilder.single = vi.fn().mockResolvedValue({ data: created, error: null })
    mockFrom.mockReturnValueOnce(createBuilder)

    await expect(createProject({ name: 'New', parent_id: null })).resolves.toBe(created)
    expect(createBuilder.insert).toHaveBeenCalledWith({
      name: 'New',
      parent_id: null,
      user_id: 'user-a',
    })

    const renamed = { ...created, name: 'Renamed' }
    const renameBuilder: Record<string, Mock> = {}
    renameBuilder.update = vi.fn(() => renameBuilder)
    renameBuilder.eq = vi.fn(() => renameBuilder)
    renameBuilder.select = vi.fn(() => renameBuilder)
    renameBuilder.single = vi.fn().mockResolvedValue({ data: renamed, error: null })
    mockFrom.mockReturnValueOnce(renameBuilder)

    await expect(renameProject('project-new', 'Renamed')).resolves.toBe(renamed)
    expect(renameBuilder.update).toHaveBeenCalledWith({ name: 'Renamed' })
    expect(renameBuilder.eq).toHaveBeenCalledWith('id', 'project-new')
  })

  test('moves one transcript, and many in one request whose ids are not in its address', async () => {
    const moveBuilder: Record<string, Mock> = {}
    moveBuilder.update = vi.fn(() => moveBuilder)
    moveBuilder.eq = vi.fn(() => moveBuilder)
    moveBuilder.select = vi.fn(() => moveBuilder)
    moveBuilder.single = vi.fn().mockResolvedValue({
      data: { id: 'transcript-a' },
      error: null,
    })
    mockFrom.mockReturnValueOnce(moveBuilder)

    await expect(moveTranscriptToProject('transcript-a', null)).resolves.toBe('transcript-a')
    expect(moveBuilder.update).toHaveBeenCalledWith({ project_id: null })
    expect(moveBuilder.eq).toHaveBeenCalledWith('id', 'transcript-a')
    expect(moveBuilder.select).toHaveBeenCalledWith('id')

    const ids = Array.from({ length: 500 }, (_, index) => summaryId(index))
    const answer = { moved: ids.map((id) => ({ id, from_project_id: null })), already_there: [], missing: [] }
    mockRpc.mockResolvedValueOnce({ data: answer, error: null })

    await expect(moveTranscripts([...ids, ids[0]], 'project-a')).resolves.toEqual(answer)
    expect(mockRpc.mock.calls).toEqual([
      ['move_transcripts', { p_ids: ids, p_project_id: 'project-a' }],
    ])
  })

  test('rejects a missing move, and throws what refuses a move of many', async () => {
    const moveBuilder: Record<string, Mock> = {}
    moveBuilder.update = vi.fn(() => moveBuilder)
    moveBuilder.eq = vi.fn(() => moveBuilder)
    moveBuilder.select = vi.fn(() => moveBuilder)
    moveBuilder.single = vi.fn().mockResolvedValue({ data: null, error: null })
    mockFrom.mockReturnValueOnce(moveBuilder)

    await expect(
      moveTranscriptToProject('missing-transcript', 'project-a')
    ).rejects.toThrow('no longer available')

    const refusal = { code: 'PJ002', message: 'project is being deleted' }
    mockRpc.mockResolvedValueOnce({ data: null, error: refusal })
    await expect(moveTranscripts([summaryId(1)], 'project-a')).rejects.toBe(refusal)
  })

  test('undoes a move by naming where it moved to and where each came from', async () => {
    const [back, moved, gone] = [summaryId(1), summaryId(2), summaryId(3)]
    const answer = { returned: [back], elsewhere: [moved], missing: [gone] }
    mockRpc.mockResolvedValueOnce({ data: answer, error: null })
    await expect(returnTranscriptsToProject([back, moved, gone, back], 'project-a', null)).resolves.toEqual(answer)
    expect(mockRpc).toHaveBeenLastCalledWith('return_transcripts_to_project', {
      p_ids: [back, moved, gone], p_from: 'project-a', p_to: null,
    })
  })

  test('reads the recursive branch count RPC result', async () => {
    mockRpc.mockResolvedValueOnce({ data: 42, error: null })

    await expect(fetchProjectBranchTranscriptCount('project-a')).resolves.toBe(42)
    expect(mockRpc).toHaveBeenCalledWith('project_branch_transcript_count', {
      p_id: 'project-a',
    })
  })
})
