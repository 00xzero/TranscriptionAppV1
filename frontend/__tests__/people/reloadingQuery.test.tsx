import { act, renderHook, waitFor } from '@testing-library/react'
import { fetchPeopleDirectory } from '@/lib/supabase/queries'
import { usePeopleDirectory, useReloadingQuery } from '@/lib/people/usePeopleData'

const person = (id: string, name: string) => ({
  id, name, user_id: 'u1', organisation_id: null, organisation_name: null, preferred_color: '#4F638C', hidden: false,
  created_at: '', updated_at: '', transcript_count: 0, last_seen_at: null,
})

test('an unchanged directory reload keeps the data, and one renamed person is the only new row', async () => {
  const names = { a: 'Ada', b: 'Blair' }
  jest.mocked(fetchPeopleDirectory).mockImplementation(async () => ({
    people: [person('a', names.a), person('b', names.b)], organisations: [],
  }))
  const { result } = renderHook(() => usePeopleDirectory())
  await waitFor(() => expect(result.current.loading).toBe(false))
  const held = result.current.data!

  await act(async () => { await result.current.reload() })
  expect(result.current.data).toBe(held)

  names.b = 'Robin'
  await act(async () => { await result.current.reload() })
  expect(result.current.data!.people[0]).toBe(held.people[0])
  expect(result.current.data!.people[1].name).toBe('Robin')
  expect(result.current.data!.organisations).toBe(held.organisations)
})

// The project people dialog acts on each load, so an equal one must still arrive.
test('any other reloading query gets new data from every load', async () => {
  const load = jest.fn(async () => ({ total: 1 }))
  const { result } = renderHook(() => useReloadingQuery(load))
  await waitFor(() => expect(result.current.loading).toBe(false))
  const first = result.current.data
  await act(async () => { await result.current.reload() })
  expect(result.current.data).toEqual(first)
  expect(result.current.data).not.toBe(first)
})
