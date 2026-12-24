import { expect, test } from 'vitest'
import { keepUnchanged } from '@/core/keep-unchanged'

type Row = { id: string; title: string; project: string | null }
const row = (id: string, title = id, project: string | null = null): Row => ({ id, title, project })
const keep = (previous: Row[], next: Row[]) => keepUnchanged(previous, next, (entry) => entry.id)

test('an equal read is the list already held', () => {
  const held = [row('a'), row('b')]
  expect(keep(held, [row('a'), row('b')])).toBe(held)
  const none: Row[] = []
  expect(keep(none, [])).toBe(none)
})

test('a changed row is new, and the others stay the same objects', () => {
  const held = [row('a'), row('b'), row('c')]
  const next = keep(held, [row('a'), row('b', 'renamed'), row('c')])
  expect(next).not.toBe(held)
  expect(next[0]).toBe(held[0])
  expect(next[1]).toEqual(row('b', 'renamed'))
  expect(next[2]).toBe(held[2])
})

test('rows are found again after others come, go or change places', () => {
  const held = [row('a'), row('b'), row('c')]
  const added = keep(held, [row('new'), row('a'), row('b'), row('c')])
  expect(added.slice(1).every((entry, index) => entry === held[index])).toBe(true)
  const removed = keep(held, [row('a'), row('c')])
  expect(removed).toHaveLength(2)
  expect(removed[1]).toBe(held[2])
  const moved = keep(held, [row('c'), row('a'), row('b')])
  expect(moved).not.toBe(held)
  expect(moved).toEqual([held[2], held[0], held[1]])
  expect(moved[0]).toBe(held[2])
})

test('a value going to null, or a field appearing, is a change', () => {
  const held = [row('a', 'a', 'p1')]
  expect(keep(held, [row('a')])[0]).toEqual(row('a'))
  const wider = { ...row('a', 'a', 'p1'), extra: 1 }
  expect(keep(held, [wider])[0]).toBe(wider)
})
