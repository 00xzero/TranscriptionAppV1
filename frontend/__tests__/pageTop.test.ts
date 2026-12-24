import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8')

// jsdom has no layout, so this pins what Next's scroll to a new page relies on:
// the padding on both <html>, which it reads, and the element that scrolls.
it('scrolls a new page to where its content starts, clear of the header', () => {
  expect(read('app/globals.css')).toMatch(
    /html,\s*\.app-scroll-root \{\s*scroll-padding-top: var\(--page-top\);\s*\}/
  )
})

it.each([
  'app/(app)/projects/layout.tsx',
  'app/(app)/people/layout.tsx',
  'app/(app)/transcripts/page.tsx',
  'components/LibraryView.tsx',
])('starts the content of %s there', (path) => {
  expect(read(path)).toContain('pt-(--page-top)')
})
