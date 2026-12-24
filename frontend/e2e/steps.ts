/** Things a person does that many tests start with. */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { wav } from './audio'
import { db, expect, type Account } from './fixtures'

/** The first words of the fake engine's result, and who said them. */
export const FIRST_LINE = 'Good morning, everyone. Thanks for joining so early.'

export async function openCapture(page: Page, tab: 'Upload Audio' | 'Record Audio' = 'Upload Audio') {
  await page.getByRole('button', { name: 'Open capture modal' }).click()
  const dialog = page.getByRole('dialog', { name: 'Capture' })
  if (tab === 'Record Audio') await dialog.getByRole('tab', { name: tab }).click()
  return dialog
}

export async function chooseFile(page: Page, title: string, file = wav(3)) {
  const dialog = await openCapture(page)
  await dialog.getByLabel('Select an audio or video file for transcription').setInputFiles(file)
  await dialog.getByRole('textbox', { name: 'Title' }).fill(title)
  return dialog
}

/** `engine` is its name in the capture dialog; Deepgram when left out. */
export async function upload(page: Page, title: string, file = wav(3), engine?: string) {
  const dialog = await chooseFile(page, title, file)
  if (engine) {
    await dialog.getByRole('button', { name: /^Advanced/ }).click()
    await dialog.getByLabel('Engine').click()
    await page.getByRole('option', { name: engine }).click()
  }
  await dialog.getByRole('button', { name: 'Begin Transcription' }).click()
  await expect(dialog).toBeHidden()
}

/** The account's transcript with this title, once it has reached `status`. */
export async function transcriptId(account: Account, title: string, status = 'completed'): Promise<string> {
  const owner = await account.id()
  let id = ''
  await expect.poll(async () => {
    const { data } = await db.from('transcripts').select('id, status').eq('user_id', owner).eq('title', title)
    id = data?.[0]?.id ?? ''
    return data?.[0]?.status
  }, { message: `"${title}" becomes ${status}`, timeout: 30_000 }).toBe(status)
  return id
}

/** A finished transcript, open in the editor. */
export async function openNewTranscript(page: Page, account: Account, title = 'Weekly planning'): Promise<string> {
  await upload(page, title)
  const id = await transcriptId(account, title)
  await openTranscript(page, id)
  return id
}

export async function openTranscript(page: Page, id: string) {
  await page.goto(`/editor/${id}`)
  await expect(page.getByText(FIRST_LINE)).toBeVisible()
}

/** Replaces the first paragraph's text by typing, and leaves it still being edited. */
export async function typeInFirstParagraph(page: Page, text: string) {
  const field = page.getByRole('textbox', { name: /^Transcript text for .* at 00:00:00$/ })
  if (!(await field.isVisible())) await page.getByRole('button', { name: /^Edit transcript text for/ }).first().click()
  await field.fill(text)
}

/** What is stored for the first paragraph. */
export async function storedFirstParagraph(id: string): Promise<string | undefined> {
  const { data } = await db.from('segments').select('text').eq('transcript_id', id).order('start_ms').limit(1)
  return data?.[0]?.text
}

/** Everything said, one string for each paragraph, as stored. */
export async function storedText(id: string): Promise<string[]> {
  const { data } = await db.from('segments').select('text').eq('transcript_id', id).order('start_ms')
  return (data ?? []).map((row) => row.text)
}

/** Every file kept for this account, in all three buckets. */
export async function storedFiles(account: Account): Promise<string[]> {
  const owner = await account.id()
  const files: string[] = []
  for (const bucket of ['media', 'waveforms', 'transcription-results']) {
    const { data: folders } = await db.storage.from(bucket).list(owner)
    for (const folder of folders ?? []) {
      const { data } = await db.storage.from(bucket).list(`${owner}/${folder.name}`)
      files.push(...(data ?? []).map((file) => `${bucket}/${folder.name}/${file.name}`))
    }
  }
  return files
}

/** Records with the browser's fake microphone, and waits until there is enough to transcribe. */
export async function startRecording(page: Page, title: string) {
  const dialog = await openCapture(page, 'Record Audio')
  await dialog.getByRole('textbox', { name: 'Title' }).fill(title)
  await dialog.getByRole('button', { name: 'Start Recording' }).click()
  await expect(page).toHaveURL(/\/recording\/new/)
  await expect(page.getByRole('button', { name: 'Stop & transcribe' })).toBeVisible()
}

/** Opens the export dialog and downloads the transcript as `format`. */
export async function download(page: Page, format: string) {
  await page.getByRole('button', { name: 'Export' }).click()
  const dialog = page.getByRole('dialog', { name: 'Export Transcript' })
  await dialog.getByRole('radio', { name: format }).click()
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export' }).click()
  const file = await downloading
  await expect(dialog).toBeHidden()
  return { name: file.suggestedFilename(), content: await readFile(await file.path()) }
}

/** The request that saves edited text, for a test that slows, loses or refuses it. */
export const SAVE_TEXT = '**/rest/v1/rpc/set_segment_texts_guarded'
