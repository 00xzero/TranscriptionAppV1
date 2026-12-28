import { afterEach, beforeEach, describe, expect, it, type MockedFunction, type MockInstance, vi } from 'vitest'
import { fetchExportData } from '../../lib/supabase/export-data'
import { paginateAllRows } from '../../lib/supabase/queries'
import { getCurrentUser } from '@/lib/auth/current-user.server'

vi.mock('../../lib/supabase/queries', () => ({
  paginateAllRows: vi.fn(),
}))

vi.mock('@/lib/auth/current-user.server', () => ({
  getCurrentUser: vi.fn(),
}))

const mockPaginateAllRows = paginateAllRows as MockedFunction<typeof paginateAllRows>
const mockGetCurrentUser = getCurrentUser as MockedFunction<typeof getCurrentUser>

const makeTranscriptQuery = vi.fn((transcript: unknown, error: unknown = null) => ({
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn().mockResolvedValue({ data: transcript, error }),
}))

const speakersSelect = vi.fn()
const makeSpeakersQuery = vi.fn((speakers: unknown[] | null, error: unknown = null) => ({
  select: speakersSelect.mockReturnThis(),
  eq: vi.fn().mockResolvedValue({ data: speakers, error }),
}))

describe('fetchExportData', () => {
  let consoleErrorSpy: MockInstance

  beforeEach(() => {
    vi.clearAllMocks()
    mockGetCurrentUser.mockResolvedValue({ id: 'user-1', email: '' })
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    consoleErrorSpy.mockRestore()
  })

  it('reads linked people and organisations in the speakers query', async () => {
    mockPaginateAllRows.mockResolvedValueOnce([
      { id: 'seg1', speaker_id: 'sp1', start_ms: 0, end_ms: 1000, text: 'First' },
      { id: 'seg2', speaker_id: 'sp2', start_ms: 1000, end_ms: 2000, text: 'Second' },
    ] as any)
    const alex = { id: 'p1', name: 'Alex', organisation: { name: 'Example Org' } }
    const from = vi.fn((table: string) => {
      if (table === 'transcripts') return makeTranscriptQuery({ id: 't1', title: 'Review', status: 'completed' })
      if (table === 'speakers') return makeSpeakersQuery([
        { id: 'sp1', ordinal: 0, custom_label: null, person_id: 'p1', person: alex },
        { id: 'sp2', ordinal: 1, custom_label: null, person_id: 'p1', person: alex },
      ])
      throw new Error(table)
    })
    const result = await fetchExportData({ from } as any, 't1')
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.speakers.participants).toEqual(['Alex — Example Org'])
    expect(result.data.speakers.identityKeys.get('sp1')).toBe(result.data.speakers.identityKeys.get('sp2'))
    expect(result.data.speakers.labels.get('sp2')).toBe('Alex')
  })

  it('reads from segments, preserves order, and resolves speaker labels', async () => {
    const transcript = {
      id: 'p1',
      title: 'Transcript',
      status: 'completed',
      created_at: '2024-01-01T00:00:00Z',
      duration_seconds: 42,
    }
    const segments = [
      { id: 's1', speaker_id: 'sp2', start_ms: 1000, end_ms: 2000, text: 'Second' },
      { id: 's2', speaker_id: 'sp1', start_ms: 3000, end_ms: 4000, text: 'Third' },
      { id: 's3', speaker_id: 'sp3', start_ms: 5000, end_ms: 6000, text: 'Fourth' },
      { id: 's4', speaker_id: null, start_ms: 7000, end_ms: 8000, text: 'Fifth' },
    ]
    // sp3 shares sp1's label and appears later, so it is the one numbered.
    const speakers = [
      { id: 'sp1', ordinal: 0, custom_label: 'Alice', person_id: null, person: null },
      { id: 'sp2', ordinal: 1, custom_label: null, person_id: null, person: null },
      { id: 'sp3', ordinal: 2, custom_label: 'Alice', person_id: null, person: null },
    ]

    mockPaginateAllRows.mockResolvedValueOnce(segments as any)

    const from = vi.fn((table: string) => {
      if (table === 'transcripts') return makeTranscriptQuery(transcript)
      if (table === 'speakers') return makeSpeakersQuery(speakers)
      throw new Error(`Unexpected table ${table}`)
    })

    const supabase = {
      from,
    }

    const result = await fetchExportData(supabase as any, 'p1')

    expect(result.success).toBe(true)
    if (!result.success) {
      throw new Error('Expected success result')
    }

    expect(from).toHaveBeenCalledWith('transcripts')
    expect(from).toHaveBeenCalledWith('speakers')
    expect(from).not.toHaveBeenCalledWith('chunks')
    expect(mockPaginateAllRows).toHaveBeenCalledWith(supabase, 'segments', 'p1', 'start_ms')

    expect(speakersSelect).toHaveBeenCalledWith(expect.stringContaining('person:people!speakers_person_owner_fk('))
    expect(result.data.exportSegments).toEqual([
      { speaker_id: 'sp2', start_ms: 1000, end_ms: 2000, text: 'Second' },
      { speaker_id: 'sp1', start_ms: 3000, end_ms: 4000, text: 'Third' },
      { speaker_id: 'sp3', start_ms: 5000, end_ms: 6000, text: 'Fourth' },
      { speaker_id: null, start_ms: 7000, end_ms: 8000, text: 'Fifth' },
    ])
    expect(Object.fromEntries(result.data.speakers.labels)).toEqual({
      sp1: 'Alice',
      sp2: 'Speaker 1',
      sp3: 'Alice (2)',
    })
  })

  it('returns unauthorized when no one is signed in', async () => {
    mockGetCurrentUser.mockResolvedValueOnce(null)
    const from = vi.fn()
    const supabase = { from }

    const result = await fetchExportData(supabase as any, 'p1')

    expect(result).toEqual({
      success: false,
      error: { error: 'Unauthorized', status: 401 },
    })
    expect(mockGetCurrentUser).toHaveBeenCalledWith(supabase)
    expect(from).not.toHaveBeenCalled()
    expect(mockPaginateAllRows).not.toHaveBeenCalled()
    expect(makeTranscriptQuery).not.toHaveBeenCalled()
    expect(makeSpeakersQuery).not.toHaveBeenCalled()
  })

  it('returns not found when the transcript query returns no rows', async () => {
    const from = vi.fn((table: string) => {
      if (table === 'transcripts') return makeTranscriptQuery(null)
      throw new Error(`Unexpected table ${table}`)
    })

    const supabase = {
      from,
    }

    const result = await fetchExportData(supabase as any, 'p1')

    expect(result).toEqual({
      success: false,
      error: { error: 'Transcript not found', status: 404 },
    })
    expect(from).toHaveBeenCalledTimes(1)
    expect(from).toHaveBeenCalledWith('transcripts')
    expect(mockPaginateAllRows).not.toHaveBeenCalled()
    expect(makeTranscriptQuery).toHaveBeenCalledWith(null)
    expect(makeSpeakersQuery).not.toHaveBeenCalled()
  })

  it.each(['created', 'queued', 'processing', 'error'])('refuses one that is %s before reading its text', async (status) => {
    const from = vi.fn(() => makeTranscriptQuery({ id: 'p1', title: 'Transcript', status }))
    expect(await fetchExportData({ from } as any, 'p1')).toEqual({
      success: false,
      error: { error: 'Transcript is not finished', status: 409 },
    })
    expect(from).toHaveBeenCalledExactlyOnceWith('transcripts')
    expect(mockPaginateAllRows).not.toHaveBeenCalled()
  })

  it('never says that one it failed to read is gone', async () => {
    const from = vi.fn(() => makeTranscriptQuery(null, { message: 'connection lost' }))
    expect(await fetchExportData({ from } as any, 'p1')).toMatchObject({ success: false, error: { status: 500 } })
  })

  it('gives nothing when it was deleted while its text was being read', async () => {
    mockPaginateAllRows.mockResolvedValueOnce([])
    let reads = 0
    const from = vi.fn((table: string) => table === 'speakers'
      ? makeSpeakersQuery([])
      : makeTranscriptQuery(reads++ === 0 ? { id: 'p1', title: 'Transcript', status: 'completed' } : null))
    expect(await fetchExportData({ from } as any, 'p1')).toEqual({
      success: false,
      error: { error: 'Transcript not found', status: 404 },
    })
  })

  it('returns a transcript fetch error when segment pagination rejects', async () => {
    const transcript = {
      id: 'p1',
      title: 'Transcript',
      status: 'completed',
      created_at: '2024-01-01T00:00:00Z',
      duration_seconds: 42,
    }

    mockPaginateAllRows.mockRejectedValueOnce(new Error('segments failed'))

    const from = vi.fn((table: string) => {
      if (table === 'transcripts') return makeTranscriptQuery(transcript)
      throw new Error(`Unexpected table ${table}`)
    })

    const supabase = {
      from,
    }

    const result = await fetchExportData(supabase as any, 'p1')

    expect(result).toEqual({
      success: false,
      error: { error: 'Failed to fetch transcript data', status: 500 },
    })
    expect(from).toHaveBeenCalledTimes(1)
    expect(from).toHaveBeenCalledWith('transcripts')
    expect(from).not.toHaveBeenCalledWith('speakers')
    expect(mockPaginateAllRows).toHaveBeenCalledWith(supabase, 'segments', 'p1', 'start_ms')
    expect(makeTranscriptQuery).toHaveBeenCalledWith(transcript)
    expect(makeSpeakersQuery).not.toHaveBeenCalled()
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Error fetching segments:',
      expect.any(Error)
    )
  })

  it('returns a speaker fetch error when the speakers query fails', async () => {
    const transcript = {
      id: 'p1',
      title: 'Transcript',
      status: 'completed',
      created_at: '2024-01-01T00:00:00Z',
      duration_seconds: 42,
    }
    const speakersError = { message: 'speakers failed' }

    mockPaginateAllRows.mockResolvedValueOnce([])

    const from = vi.fn((table: string) => {
      if (table === 'transcripts') return makeTranscriptQuery(transcript)
      if (table === 'speakers') return makeSpeakersQuery(null, speakersError)
      throw new Error(`Unexpected table ${table}`)
    })

    const supabase = {
      from,
    }

    const result = await fetchExportData(supabase as any, 'p1')

    expect(result).toEqual({
      success: false,
      error: { error: 'Failed to fetch speaker data', status: 500 },
    })
    expect(from).toHaveBeenCalledTimes(2)
    expect(from).toHaveBeenCalledWith('transcripts')
    expect(from).toHaveBeenCalledWith('speakers')
    expect(mockPaginateAllRows).toHaveBeenCalledWith(supabase, 'segments', 'p1', 'start_ms')
    expect(makeTranscriptQuery).toHaveBeenCalledWith(transcript)
    expect(makeSpeakersQuery).toHaveBeenCalledWith(null, speakersError)
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      'Error fetching speakers:',
      speakersError
    )
  })
})
