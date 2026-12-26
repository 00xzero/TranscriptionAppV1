import { expect, it, vi } from 'vitest'
import EditorPage from '@/app/(app)/editor/[id]/page'

let answer: { data: unknown; error: unknown }
vi.mock('@/infra/supabase/server', () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => answer }) }) }),
  }),
}))
vi.mock('@/app/(app)/editor/[id]/EditorScreen', () => ({ __esModule: true, default: () => null }))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND') },
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`) },
}))

const open = (search: { line?: string | string[]; t?: string } = {}) =>
  EditorPage({ params: Promise.resolve({ id: 'p1' }), searchParams: Promise.resolve(search) })

it.each([
  ['a transcript that is gone or not theirs', { data: null, error: null }],
  ['an address that is no transcript id', { data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid' } }],
])('answers %s with not found', async (_case, result) => {
  answer = result
  await expect(open()).rejects.toThrow('NOT_FOUND')
})

it('leaves a row that could not be read to the editor, which offers Retry', async () => {
  answer = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
  expect((await open()).props).toMatchObject({ transcriptId: 'p1', initialMetadata: null })
})

it('opens at the line its address names, and at the top for one it cannot read', async () => {
  answer = { data: { status: 'completed' }, error: null }
  expect((await open({ line: 'l1', t: '61000' })).props.openAt).toEqual({ lineId: 'l1', startMs: 61000 })
  expect((await open({ line: 'l1', t: 'soon' })).props.openAt).toEqual({ lineId: 'l1', startMs: null })
  expect((await open({ line: ['l1', 'l2'] })).props.openAt).toBeNull()
  expect((await open()).props.openAt).toBeNull()
})

it('sends an unfinished transcript back to the list', async () => {
  answer = { data: { status: 'processing' }, error: null }
  await expect(open()).rejects.toThrow('REDIRECT /transcripts')
})
