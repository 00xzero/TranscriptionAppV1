import { describe, expect, test } from 'vitest'
import { fitAppearanceColumns, fitPersonColumns } from '@/components/People/fit'

/** One width for the name, and one for each cell after it. */
const cells = (template: string) => template.replace('minmax(0, 1fr)', '1fr').split(' ').length

describe('the People table keeps what a narrow screen has room for', () => {
  test.each([
    [1200, 'organisation transcripts lastSeen'], [700, 'organisation transcripts lastSeen'],
    [600, 'transcripts lastSeen'], [400, 'lastSeen'], [290, ''],
  ])('%i pixels', (width, shown) => {
    const fit = fitPersonColumns(width)
    expect(fit.shown.join(' ')).toBe(shown)
    expect(cells(fit.template)).toBe(fit.shown.length + 1)
  })
})

describe('so do the transcripts in a person’s dialog', () => {
  test.each([[754, 'project date speaking'], [500, 'date'], [300, '']])('%i pixels', (width, shown) => {
    const fit = fitAppearanceColumns(width, { project: true, actions: true })
    expect(fit.shown.join(' ')).toBe(shown)
    expect(cells(fit.template)).toBe(fit.shown.length + 2)
  })

  test('without a project column where they are all in one, nor a cell for actions where there are none', () => {
    const fit = fitAppearanceColumns(754, { project: false, actions: false })
    expect(fit.shown.join(' ')).toBe('date speaking')
    expect(cells(fit.template)).toBe(3)
  })
})
