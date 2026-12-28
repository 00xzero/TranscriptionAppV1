import { describe, expect, test } from 'vitest'
import { renderHook } from '@testing-library/react'
import { fitColumns, type TranscriptColumn } from '@/components/TranscriptTable/fit'
import { useColumnFit } from '@/components/TranscriptTable/useColumnFit'

const ALL = ['date', 'project', 'duration', 'tags'] as const

describe('fitColumns gives titles the room first', () => {
  test.each([
    [1200, 'date project duration tags', 2, false],
    [900, 'date project duration tags', 1, false],
    [718, 'date project duration', 1, false],
    [600, 'date project', 1, false],
    [462, 'date', 1, false],
    [296, '', 1, true],
  ])('%i pixels', (width, shown, tags, compact) => {
    const fit = fitColumns(width, ALL)
    expect(fit.shown.join(' ')).toBe(shown)
    expect(fit.tags).toBe(tags)
    expect(fit.compact).toBe(compact)
    // Every column is either a cell or written under the title.
    expect([...fit.shown, ...fit.lost].sort()).toEqual([...ALL].sort())
    // The title's own, one for each column, and the menu's.
    expect(fit.template.replace('minmax(0, 1fr)', '1fr').split(' ')).toHaveLength(fit.shown.length + 2)
  })

  test('a column that goes never comes back as the table narrows', () => {
    let before = ALL.length as number
    for (let width = 1600; width >= 200; width -= 2) {
      const { shown } = fitColumns(width, ALL)
      expect(shown.length, `${width} pixels`).toBeLessThanOrEqual(before)
      before = shown.length
    }
  })

  test('Date added gives way after Tags and before the rest', () => {
    const wanted = ['added', 'date', 'project', 'duration', 'tags'] as const
    expect(fitColumns(1300, wanted).shown).toEqual(wanted)
    expect(fitColumns(900, wanted).shown).toEqual(['added', 'date', 'project', 'duration'])
    expect(fitColumns(700, wanted).shown).toEqual(['date', 'project', 'duration'])
  })

  test('a column of tick boxes takes its room from the title, and is narrower on a phone', () => {
    expect(fitColumns(1200, ALL, true).template).toBe(`44px ${fitColumns(1200, ALL).template}`)
    expect(fitColumns(300, ALL, true).template).toBe('38px minmax(0, 1fr) 48px')
    // 216 pixels for the title beside the date alone: enough without the boxes, not with them.
    expect(fitColumns(400 + 40, ['date'], false).shown).toEqual(['date'])
    expect(fitColumns(376 + 40, ['date'], true).shown).toEqual(['date'])
  })

  test('keeps the order it is given', () => {
    expect(fitColumns(1200, ['tags', 'duration', 'date']).shown).toEqual(['tags', 'duration', 'date'])
  })

  test('without a Project column the others have its room', () => {
    expect(fitColumns(740, ['date', 'duration', 'tags']).shown).toEqual(['date', 'duration', 'tags'])
  })
})

test('the fit stays the same object while nothing a row shows changes, so no row is drawn again', () => {
  const { result, rerender } = renderHook(({ columns }: { columns: TranscriptColumn[] }) => useColumnFit(columns), {
    initialProps: { columns: ['date', 'tags', 'added'] },
  })
  const table = document.createElement('div')
  Object.defineProperty(table, 'clientWidth', { value: 400 })
  result.current.ref.current = table
  rerender({ columns: ['date', 'project', 'tags', 'added'] })
  const before = result.current.fit
  expect(before).toMatchObject({ shown: ['date'], lost: ['project', 'tags', 'added'] })
  // Neither has room, or is written under the title.
  rerender({ columns: ['date', 'project', 'added', 'tags'] })
  rerender({ columns: ['date', 'project', 'added'] })
  expect(result.current.fit).toBe(before)
  rerender({ columns: ['date', 'added'] })
  expect(result.current.fit).not.toBe(before)
})
