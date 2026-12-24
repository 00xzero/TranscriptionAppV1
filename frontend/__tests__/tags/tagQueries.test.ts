/** @vitest-environment node */
import { beforeEach, expect, test, vi } from 'vitest'

// Marks the file as a module, so `mockRpc` does not collide with other test
// files that declare the same name.
export {}

const mockRpc = vi.fn()
vi.mock('@/infra/supabase/client', () => ({ createClient: () => ({ rpc: mockRpc }) }))

// vitest.setup.ts globally mocks this module, so reach past it for the real code.
const {
  addTranscriptTag, createTranscriptTag, deleteTag, fetchTagsSnapshot, mergeTags,
  removeTranscriptTag, renameTag, setTagColor, undoCreatedTag,
} = await vi.importActual<typeof import('@/lib/supabase/queries')>('@/lib/supabase/queries')

const id = (digit: string) => `${digit.repeat(8)}-${digit.repeat(4)}-4${digit.repeat(3)}-8${digit.repeat(3)}-${digit.repeat(12)}`
const tagId = id('1')
const otherId = id('2')
const transcriptId = id('3')
const userId = id('4')
const stamp = '2026-11-01T00:00:00+00:00'
const tag = { id: tagId, user_id: userId, name: 'Interview', color: '#4F638C', created_at: stamp, updated_at: stamp }

beforeEach(() => { mockRpc.mockReset() })

test('reads every tag and link in one request, past 1,000 of them, and validates them', async () => {
  const transcripts = Array.from({ length: 1500 }, (_, index) => `${index.toString().padStart(8, '0')}-0000-4000-8000-000000000000`)
  const unused = { ...tag, id: otherId, name: 'Unused' }
  mockRpc.mockResolvedValue({ data: [{ tag, transcript_ids: transcripts }, { tag: unused, transcript_ids: [] }], error: null })

  const { tags, links } = await fetchTagsSnapshot()
  expect(tags).toEqual([tag, unused])
  expect(links).toHaveLength(1500)
  expect(links[1499]).toEqual({ transcript_id: transcripts[1499], tag_id: tagId })
  expect(mockRpc.mock.calls).toEqual([['tags_snapshot']])

  mockRpc.mockResolvedValue({ data: [{ tag: { ...tag, color: 7 }, transcript_ids: [] }], error: null })
  await expect(fetchTagsSnapshot()).rejects.toThrow()
})

test('links and unlinks name the transcript and the tag', async () => {
  mockRpc.mockResolvedValue({ data: null, error: null })
  await addTranscriptTag(transcriptId, tagId)
  expect(mockRpc).toHaveBeenLastCalledWith('add_transcript_tag', { p_transcript_id: transcriptId, p_tag_id: tagId })
  await removeTranscriptTag(transcriptId, tagId)
  expect(mockRpc).toHaveBeenLastCalledWith('remove_transcript_tag', { p_transcript_id: transcriptId, p_tag_id: tagId })
})

test('create sends the chosen id, name and colour, and reads back the outcome', async () => {
  mockRpc.mockResolvedValue({ data: { tag, outcome: 'own' }, error: null })
  await expect(createTranscriptTag(transcriptId, tagId, 'Interview', '#4F638C')).resolves.toEqual({ tag, outcome: 'own' })
  expect(mockRpc).toHaveBeenLastCalledWith('create_transcript_tag', {
    p_transcript_id: transcriptId, p_tag_id: tagId, p_name: 'Interview', p_color: '#4F638C' })

  mockRpc.mockResolvedValue({ data: { tag, outcome: 'maybe' }, error: null })
  await expect(createTranscriptTag(transcriptId, tagId, 'Interview', '#4F638C')).rejects.toThrow()

  mockRpc.mockResolvedValue({ data: 'kept', error: null })
  await expect(undoCreatedTag(transcriptId, tagId)).resolves.toBe('kept')
  expect(mockRpc).toHaveBeenLastCalledWith('undo_created_tag', { p_transcript_id: transcriptId, p_tag_id: tagId })
})

test('tag-level writes send what they expect to replace', async () => {
  mockRpc.mockResolvedValue({ data: { ...tag, name: 'Calls' }, error: null })
  await renameTag(tagId, 'Interview', 'Calls')
  expect(mockRpc).toHaveBeenLastCalledWith('rename_tag', { p_tag_id: tagId, p_expected_name: 'Interview', p_name: 'Calls' })

  mockRpc.mockResolvedValue({ data: { ...tag, color: '#0D9488' }, error: null })
  await setTagColor(tagId, '#4F638C', '#0D9488')
  expect(mockRpc).toHaveBeenLastCalledWith('set_tag_color', {
    p_tag_id: tagId, p_expected_color: '#4F638C', p_color: '#0D9488' })

  mockRpc.mockResolvedValue({ data: false, error: null })
  await expect(deleteTag(tagId)).resolves.toBe(false)
  expect(mockRpc).toHaveBeenLastCalledWith('delete_tag', { p_tag_id: tagId })

  mockRpc.mockResolvedValue({ data: { tag, merged: true }, error: null })
  await expect(mergeTags(otherId, tagId)).resolves.toEqual({ tag, merged: true })
  expect(mockRpc).toHaveBeenLastCalledWith('merge_tags', { p_from: otherId, p_into: tagId })

  const refusal = { code: 'SP002', message: 'changed' }
  mockRpc.mockResolvedValue({ data: null, error: refusal })
  await expect(renameTag(tagId, 'Old', 'New')).rejects.toBe(refusal)
})
