/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest'

const {
  findOrphanedObjects,
  listReferencedKeys,
  listStorageObjectsFromMetadata,
  parseCleanupOptions,
  runCleanup,
  // @ts-expect-error a plain script, with no types
} = await import('../scripts/cleanup-orphaned-media-core.js')

type StorageEntry = {
  id: string | null
  name: string
  updated_at?: string | null
  metadata?: { size?: number }
}

type TranscriptRow = {
  id: string
  source_object_key: string | null
  waveform_object_key: string | null
}

type JobRow = {
  id: string
  result_object_key: string | null
}

const BUCKETS = ['media', 'waveforms', 'transcription-results']

function pagedQuery(pages: unknown[][]) {
  let pageIndex = 0
  const range = vi.fn(async () => ({ data: pages[pageIndex++] ?? [], error: null }))
  const query: { order: Mock; gt: Mock } = {
    order: vi.fn(() => ({ range })),
    gt: vi.fn(),
  }
  query.gt.mockImplementation(() => query)
  return { select: vi.fn(() => query), range, order: query.order, gt: query.gt }
}

function buildCleanupClient({
  transcriptRows = [],
  transcriptPages,
  jobRows = [],
  storageEntries = {},
}: {
  transcriptRows?: TranscriptRow[]
  transcriptPages?: TranscriptRow[][]
  jobRows?: JobRow[]
  storageEntries?: Record<string, StorageEntry[]>
} = {}) {
  const transcripts = pagedQuery(transcriptPages ?? [transcriptRows])
  const jobs = pagedQuery([jobRows])
  const from = vi.fn((table: string) => {
    if (table === 'transcripts') return { select: transcripts.select }
    if (table === 'jobs') return { select: jobs.select }
    throw new Error(`Unexpected table: ${table}`)
  })
  const removeByBucket: Record<string, Mock> = Object.fromEntries(BUCKETS.map((bucket) => [
    bucket,
    vi.fn(async (paths: string[]) => ({
      data: paths.map((name) => ({ name })),
      error: null,
    })),
  ]))
  const listByBucket: Record<string, Mock> = Object.fromEntries(BUCKETS.map((bucket) => [
    bucket,
    vi.fn(async () => ({ data: storageEntries[bucket] ?? [], error: null })),
  ]))
  const storageFrom = vi.fn((bucket: string) => ({
    list: listByBucket[bucket],
    remove: removeByBucket[bucket],
  }))

  return {
    client: { from, storage: { from: storageFrom } },
    from,
    transcriptQuery: { range: transcripts.range, order: transcripts.order, gt: transcripts.gt },
    removeByBucket,
  }
}

function entry(name: string, updatedAt: string | null, size = 10): StorageEntry {
  return { id: `id-${name}`, name, updated_at: updatedAt, metadata: { size } }
}

describe('cleanup orphaned media', () => {
  const now = Date.parse('2026-09-14T12:00:00Z')

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('defaults to a 24-hour dry run and validates the age flag', () => {
    expect(parseCleanupOptions([])).toEqual({
      shouldDelete: false,
      verbose: false,
      metadataOnly: false,
      minAgeHours: 24,
    })
    expect(parseCleanupOptions(['--delete', '--min-age-hours', '0'])).toMatchObject({
      shouldDelete: true,
      minAgeHours: 0,
    })
    expect(() => parseCleanupOptions(['--min-age-hours', '-1'])).toThrow('non-negative')
    expect(() => parseCleanupOptions(['--min-age-hours'])).toThrow('non-negative')
    expect(() => parseCleanupOptions(['--min-age-hours', ''])).toThrow('non-negative')
    expect(() => parseCleanupOptions(['--min-age-hours', '   '])).toThrow('non-negative')
    expect(parseCleanupOptions(['--min-age-hours', ' 0 ']).minAgeHours).toBe(0)
    expect(parseCleanupOptions(['--min-age-hours', ' 2.5 ']).minAgeHours).toBe(2.5)
  })

  test('only considers unreferenced objects with a known age at or beyond the cutoff', () => {
    const cutoff = Date.parse('2026-09-13T12:00:00Z')
    const objects = [
      { path: 'referenced', updatedAt: '2026-09-01T00:00:00Z' },
      { path: 'old', updatedAt: '2026-09-13T12:00:00Z' },
      { path: 'young', updatedAt: '2026-09-14T11:00:00Z' },
      { path: 'unknown', updatedAt: null },
    ]

    expect(findOrphanedObjects(objects, new Set(['referenced']), cutoff)).toEqual([
      { path: 'old', updatedAt: '2026-09-13T12:00:00Z' },
    ])
  })

  test('scans transcript and job references and all three buckets without deleting by default', async () => {
    const h = buildCleanupClient({
      transcriptRows: [{
        id: 'transcript-1',
        source_object_key: 'media-ref',
        waveform_object_key: 'wave-ref',
      }],
      jobRows: [{ id: 'job-1', result_object_key: 'result-ref' }],
      storageEntries: {
        media: [
          entry('media-ref', '2026-09-01T00:00:00Z'),
          entry('media-old', '2026-09-01T00:00:00Z'),
          entry('media-young', '2026-09-14T11:00:00Z'),
        ],
        waveforms: [
          entry('wave-ref', '2026-09-01T00:00:00Z'),
          entry('wave-old', '2026-09-01T00:00:00Z'),
        ],
        'transcription-results': [
          entry('result-ref', '2026-09-01T00:00:00Z'),
          entry('result-old', '2026-09-01T00:00:00Z'),
        ],
      },
    })
    const logger = { log: vi.fn() }

    const result = await runCleanup(h.client, parseCleanupOptions([]), logger, 'local')

    expect(h.from).toHaveBeenCalledWith('transcripts')
    expect(h.from).toHaveBeenCalledWith('jobs')
    expect(result.map((item: { bucket: string; orphaned: Array<{ path: string }> }) => ({
      bucket: item.bucket,
      paths: item.orphaned.map((object) => object.path),
    }))).toEqual([
      { bucket: 'media', paths: ['media-old'] },
      { bucket: 'waveforms', paths: ['wave-old'] },
      { bucket: 'transcription-results', paths: ['result-old'] },
    ])
    for (const bucket of BUCKETS) {
      expect(h.removeByBucket[bucket]).not.toHaveBeenCalled()
    }
  })

  test('uses ordered keyset pagination so transcript references are not skipped', async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      id: `id-${String(index).padStart(4, '0')}`,
      source_object_key: index === 0 ? 'first-page-media' : null,
      waveform_object_key: null,
    }))
    const secondPage = [{
      id: 'id-1000',
      source_object_key: null,
      waveform_object_key: 'second-page-waveform',
    }]
    const h = buildCleanupClient({ transcriptPages: [firstPage, secondPage] })

    const referenced = await listReferencedKeys(h.client)

    expect(referenced.media).toEqual(new Set(['first-page-media']))
    expect(referenced.waveforms).toEqual(new Set(['second-page-waveform']))
    expect(h.transcriptQuery.order).toHaveBeenCalledTimes(2)
    expect(h.transcriptQuery.order).toHaveBeenCalledWith('id', { ascending: true })
    expect(h.transcriptQuery.gt).toHaveBeenCalledWith('id', 'id-0999')
    expect(h.transcriptQuery.range).toHaveBeenCalledTimes(2)
    expect(h.transcriptQuery.range).toHaveBeenCalledWith(0, 999)
  })

  test('uses deterministic ordering for metadata range pagination', async () => {
    const pages = [
      Array.from({ length: 1000 }, (_, index) => ({
        name: `object-${String(index).padStart(4, '0')}`,
        metadata: { size: 1 },
        updated_at: '2026-09-01T00:00:00Z',
      })),
      [{
        name: 'object-1000',
        metadata: { size: 1 },
        updated_at: '2026-09-01T00:00:00Z',
      }],
    ]
    let pageIndex = 0
    const range = vi.fn(async () => ({ data: pages[pageIndex++] ?? [], error: null }))
    const order = vi.fn(() => ({ range }))
    const eq = vi.fn(() => ({ order }))
    const select = vi.fn(() => ({ eq }))
    const from = vi.fn(() => ({ select }))
    const schema = vi.fn(() => ({ from }))

    const objects = await listStorageObjectsFromMetadata({ schema }, 'media')

    expect(objects).toHaveLength(1001)
    expect(order).toHaveBeenCalledTimes(2)
    expect(order).toHaveBeenCalledWith('name', { ascending: true })
    expect(range).toHaveBeenNthCalledWith(1, 0, 999)
    expect(range).toHaveBeenNthCalledWith(2, 1000, 1999)
  })

  test('deletes eligible objects from each bucket only in destructive mode', async () => {
    const h = buildCleanupClient({
      storageEntries: {
        media: [entry('media-old', '2026-09-01T00:00:00Z')],
        waveforms: [entry('wave-old', '2026-09-01T00:00:00Z')],
        'transcription-results': [entry('result-old', '2026-09-01T00:00:00Z')],
      },
    })

    await runCleanup(
      h.client,
      parseCleanupOptions(['--delete', '--min-age-hours', '0']),
      { log: vi.fn() },
      'local'
    )

    expect(h.removeByBucket.media).toHaveBeenCalledWith(['media-old'])
    expect(h.removeByBucket.waveforms).toHaveBeenCalledWith(['wave-old'])
    expect(h.removeByBucket['transcription-results']).toHaveBeenCalledWith(['result-old'])
  })
})
