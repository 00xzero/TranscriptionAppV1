import JSZip from 'jszip'
import { db, expect, test } from '../../fixtures'
import { contentOf, download, openNewTranscript, SAVE_TEXT, storedText, typeInFirstParagraph } from '../../steps'

test.use({ timezoneId: 'Pacific/Auckland' })

test('every format opens, holds every word, and is dated where the person is', async ({ page, account }) => {
  const id = await openNewTranscript(page, account)
  // Late in the evening in UTC, already the next day in Auckland.
  await db.from('transcripts').update({ created_at: '2026-06-30T23:15:00Z' }).eq('id', id)
  const said = await storedText(id)
  await page.reload()
  await expect(page.getByText('JUL 1, 2026')).toBeVisible()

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

test.describe('west of UTC', () => {
  test.use({ timezoneId: 'America/Los_Angeles' })

  test('a meeting date set in the editor is that same day after a reload and in the exported file', async ({ page, account }) => {
    const id = await openNewTranscript(page, account)
    await page.getByRole('button', { name: /^Meeting date/ }).click()
    // A day last year is always in the past, whatever day the test runs.
    const year = Number(new Date().toLocaleDateString('en-US', { year: 'numeric', timeZone: 'America/Los_Angeles' })) - 1
    await page.getByRole('button', { name: 'months' }).click()
    await page.getByRole('button', { name: 'Previous year' }).click()
    await page.getByRole('button', { name: /^May / }).click()
    await page.getByRole('button', { name: /, May 6, / }).click()
    const shown = page.getByRole('button', { name: `Meeting date, May 6, ${year}. Change` })
    await expect(shown).toBeVisible()
    const { data } = await db.from('transcripts').select('meeting_date').eq('id', id).single()
    expect(data?.meeting_date).toBe(`${year}-05-06`)

    await page.reload()
    await expect(shown).toBeVisible()
    const { name, content } = await download(page, 'TXT')
    expect(name).toBe(`Weekly_planning_TXT_${year}-05-06.txt`)
    expect(content.toString('utf8').split('\n')[1]).toContain(`May 6, ${year}`)
  })
})

test('with a save failing, the export says so and can go ahead without it', { tag: '@full' }, async ({ page, account }) => {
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
  const text = (await contentOf(await downloading)).toString('utf8')
  expect(text).toContain(said[0])
  expect(text).not.toContain('Never saved.')
})
