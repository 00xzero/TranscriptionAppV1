import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import JSZip from 'jszip'
import { db, expect, test } from '../../fixtures'
import { openNewTranscript, SAVE_TEXT, storedText, typeInFirstParagraph } from '../../steps'

test.use({ timezoneId: 'Pacific/Auckland' })

/** Opens the export dialog and downloads the transcript as `format`. */
async function download(page: Page, format: string) {
  await page.getByRole('button', { name: 'Export' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export Transcript' })
  await dialog.getByRole('radio', { name: format }).click()
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export' }).click()
  const file = await downloading
  await expect(dialog).toBeHidden()
  return { name: file.suggestedFilename(), content: await readFile(await file.path()) }
}

test('every format opens, holds every word, and is dated where the person is', async ({ page, account }) => {
  const id = await openNewTranscript(page, account)
  // Late in the evening in UTC, already the next day in Auckland.
  await db.from('transcripts').update({ created_at: '2026-06-30T23:15:00Z' }).eq('id', id)
  const said = await storedText(id)

  const word = await download(page, 'Word (.docx)')
  expect(word.name).toBe('Weekly_planning_DOCX_2026-07-01.docx')
  const xml = await (await JSZip.loadAsync(word.content)).file('word/document.xml')!.async('string')
  // Read as a real document: it parses, and its paragraphs hold the words.
  const paragraphs = await page.evaluate((source) => {
    const parsed = new DOMParser().parseFromString(source, 'application/xml')
    if (parsed.querySelector('parsererror')) throw new Error('not well-formed')
    return [...parsed.getElementsByTagName('w:p')].map((paragraph) => paragraph.textContent)
  }, xml)
  expect(paragraphs).toEqual(expect.arrayContaining(['Weekly planning', 'Speaker 1', ...said]))
  expect(paragraphs[1]).toMatch(/^July 1, 2026 at 11:15\sAM/)

  for (const [format, ending, title] of [['TXT', 'txt', 'Weekly planning'], ['Markdown (.md)', 'md', '# Weekly planning']]) {
    const { name, content } = await download(page, format)
    expect(name).toBe(`Weekly_planning_${ending.toUpperCase()}_2026-07-01.${ending}`)
    const lines = content.toString('utf8').split('\n')
    expect(lines[0]).toBe(title)
    expect(lines[1]).toContain('July 1, 2026')
    for (const text of said) expect(lines.filter((line) => line.endsWith(text))).toHaveLength(1)
  }

  // The browser itself reads the captions.
  const { content } = await download(page, 'VTT')
  const cues = await page.evaluate(async (source) => {
    const video = document.createElement('video')
    const track = document.createElement('track')
    track.src = URL.createObjectURL(new Blob([source], { type: 'text/vtt' }))
    video.append(track)
    track.track.mode = 'showing'
    await new Promise((resolve, reject) => { track.onload = resolve; track.onerror = reject })
    return [...track.track.cues!].map((cue) => (cue as VTTCue).getCueAsHTML().textContent)
  }, content.toString('utf8'))
  expect(cues).toEqual(said)
})

test('with a save failing, the export says so and can go ahead without it', { tag: '@nightly' }, async ({ page, account }) => {
  const id = await openNewTranscript(page, account)
  const said = await storedText(id)
  await page.route(SAVE_TEXT, (route) => route.fulfill({ status: 400, json: { code: '22023', message: 'refused by the test' } }))
  await typeInFirstParagraph(page, 'Never saved.')

  await page.getByRole('button', { name: 'Export' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export Transcript' })
  await dialog.getByRole('radio', { name: 'TXT' }).click()
  await dialog.getByRole('button', { name: 'Export' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Some of your edits may not be saved yet')

  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export anyway' }).click()
  const text = await readFile(await (await downloading).path(), 'utf8')
  expect(text).toContain(said[0])
  expect(text).not.toContain('Never saved.')
})
