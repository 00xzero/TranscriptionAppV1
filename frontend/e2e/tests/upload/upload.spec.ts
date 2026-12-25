import { db, expect, test } from '../../fixtures'
import { chooseFile, FIRST_LINE, storedFiles, transcriptId, upload } from '../../steps'

test('an uploaded file becomes a transcript to read', async ({ page, account }) => {
  await upload(page, 'Site visit')

  // The list says when it is ready, without a reload.
  const id = await transcriptId(account, 'Site visit')
  const row = page.getByRole('link', { name: /Site visit/ })
  // Until the list has heard, the row leads to the list of transcripts instead.
  await expect(row).toHaveAttribute('href', `/editor/${id}`)
  await row.click()
  await expect(page).toHaveURL(`/editor/${id}`)
  await expect(page.getByRole('heading', { name: 'Site visit' })).toBeVisible()
  await expect(page.getByText(FIRST_LINE)).toBeVisible()

  const jobs = await account.engineJobs()
  expect(jobs).toHaveLength(1)
  expect(jobs[0].audioBytes).toBeGreaterThan(1000)
  // The audio, its waveform and the engine's own result.
  await expect.poll(() => storedFiles(account)).toHaveLength(3)
  const { data } = await db.from('transcripts').select('capture_source, meeting_date').eq('id', id).single()
  expect(data).toEqual({ capture_source: 'file', meeting_date: null })
})

test('pressing start twice makes one transcript', async ({ page, account }) => {
  const dialog = await chooseFile(page, 'Pressed twice')
  await dialog.getByRole('button', { name: 'Begin Transcription' }).dblclick()
  await transcriptId(account, 'Pressed twice')

  const { data } = await db.from('transcripts').select('id').eq('user_id', await account.id())
  expect(data).toHaveLength(1)
  expect(await account.engineJobs()).toHaveLength(1)
})
