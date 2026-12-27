import { expect, test } from 'vitest'
import { fitProjectColumns } from '@/components/ProjectTable/fit'

test.each([
  [1200, 'transcripts projects latest'],
  [620, 'transcripts projects latest'],
  [464, 'transcripts'],
  [296, ''],
])('%i pixels: names keep their room first', (width, columns) => {
  const { shown, template } = fitProjectColumns(width)
  expect(shown.join(' ')).toBe(columns)
  // The name's own, one for each column, and the menu's.
  expect(template.replace('minmax(0, 1fr)', '1fr').split(' ')).toHaveLength(shown.length + 2)
  const taken = [...template.matchAll(/(\d+)px/g)].reduce((sum, [, pixels]) => sum + Number(pixels), 0)
  expect(width - taken).toBeGreaterThanOrEqual(200)
})
