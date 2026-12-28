import { expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { fetchPeopleDirectory } from '@/lib/supabase/queries'
import { usePeopleDirectory, useReloadingQuery } from '@/lib/people/usePeopleData'

const person = (id: string, name: string) => ({
  id, name, user_id: 'u1', organisation_id: null, organisation_name: null, preferred_color: '#4F638C', hidden: false,
  created_at: '', updated_at: '', transcript_count: 0, last_meeting_date: null, last_undated_at: null,
})

test('an unchanged directory reload keeps the data, and one renamed person is the only new row', async () => {
  const names = { a: 'Ada', b: 'Blair' }
  vi.mocked(fetchPeopleDirectory).mockImplementation(async () => ({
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
  const load = vi.fn(async () => ({ total: 1 }))
  const { result } = renderHook(() => useReloadingQuery(load))
  await waitFor(() => expect(result.current.loading).toBe(false))
  const first = result.current.data
  await act(async () => { await result.current.reload() })
  expect(result.current.data).toEqual(first)
  expect(result.current.data).not.toBe(first)
})

test('a read that never answers fails after 30 seconds, and a later one still loads', async () => {
  vi.useFakeTimers()
  try {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const load = vi.fn<() => Promise<number>>().mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(1)
    const { result } = renderHook(() => useReloadingQuery(load))
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(result.current.error).toBeTruthy()
    await act(async () => { expect(await result.current.reload()).toBe(true) })
    expect(result.current.data).toBe(1)
  } finally {
    vi.useRealTimers()
  }
})
