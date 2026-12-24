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

const open = () => EditorPage({ params: Promise.resolve({ id: 'p1' }) })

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

it('sends an unfinished transcript back to the list', async () => {
  answer = { data: { status: 'processing' }, error: null }
  await expect(open()).rejects.toThrow('REDIRECT /transcripts')
})
