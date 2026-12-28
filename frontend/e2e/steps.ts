/** Things a person does that many tests start with. */
import { spawnSync } from 'node:child_process'
import ffprobe from '@ffprobe-installer/ffprobe'
import type { BrowserContext, Download, Page } from '@playwright/test'
import { wav } from './audio'
import { db, expect, type Account } from './fixtures'

/** The first words of the fake engine's result, and who said them. */
export const FIRST_LINE = 'Good morning, everyone. Thanks for joining so early.'

export async function openCapture(page: Page, tab: 'Upload Audio' | 'Record Audio' = 'Upload Audio') {
  await page.getByRole('button', { name: 'Open capture modal' }).click()
  const dialog = page.getByRole('dialog', { name: 'Capture' })
  // It opens on the tab last used.
  await dialog.getByRole('tab', { name: tab }).click()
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
export async function transcriptId(account: Account, title: string, status = 'completed', timeout = 30_000): Promise<string> {
  const owner = await account.id()
  let id = ''
  await expect.poll(async () => {
    const { data } = await db.from('transcripts').select('id, status').eq('user_id', owner).eq('title', title)
    id = data?.[0]?.id ?? ''
    return data?.[0]?.status
  }, { message: `"${title}" becomes ${status}`, timeout }).toBe(status)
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

export async function newProject(page: Page, name: string) {
  await page.goto('/projects')
  await page.getByRole('button', { name: 'New Project' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New Project' })
  await dialog.getByRole('textbox', { name: 'Project name' }).fill(name)
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()
}

/** A transcript in a table: the Library's, a project's, All Transcripts or Unfiled. */
export const transcriptRow = (page: Page, title: string) => page.getByRole('row').filter({ hasText: title })

/** Opens the box behind a row's Failed, which says why. */
export async function openFailure(page: Page, title: string) {
  await page.getByRole('button', { name: `Failed: ${title}. Why?` }).click()
  return page.getByRole('dialog', { name: 'Why it failed' })
}

/** From a list the transcript is in. */
export async function moveTranscript(page: Page, title: string, project: string) {
  await page.getByRole('button', { name: `More options for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Move to Project…' }).click()
  const dialog = page.getByRole('dialog', { name: `Move “${title}”` })
  await dialog.getByRole('treeitem', { name: project }).click()
  await dialog.getByRole('button', { name: 'Move', exact: true }).click()
  await expect(dialog).toBeHidden()
  // Or an Escape meant for a dialog opened a moment ago may close this instead.
  const said = page.getByText(`Moved “${title}” to ${project}`, { exact: true })
  await expect(said).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(said).toBeHidden()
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
    // A list that could not be read must never pass for an empty one.
    const list = async (folder: string) => {
      const { data, error } = await db.storage.from(bucket).list(folder)
      if (error) throw error
      return data
    }
    for (const folder of await list(owner)) {
      files.push(...(await list(`${owner}/${folder.name}`)).map((file) => `${bucket}/${folder.name}/${file.name}`))
    }
  }
  return files
}

/**
 * The sound kept for a transcript, read as a player reads it: its length, and
 * whether every piece comes after the one before it.
 */
export async function storedSound(account: Account, id: string): Promise<{ seconds: number; inOrder: boolean }> {
  const file = (await storedFiles(account)).find((name) => name.startsWith(`media/${id}/`))
  if (!file) throw new Error('no sound is stored')
  const { data, error } = await db.storage.from('media').download(`${await account.id()}/${file.slice('media/'.length)}`)
  if (error) throw error
  const read = spawnSync(ffprobe.path, [
    '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', '-i', 'pipe:0',
  ], { input: Buffer.from(await data.arrayBuffer()), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  if (read.status !== 0) throw new Error(`the stored sound can't be read: ${read.stderr}`)
  const times = read.stdout.split('\n').map((line) => parseFloat(line)).filter(Number.isFinite)
  return {
    seconds: (times.at(-1) ?? 0) - (times[0] ?? 0),
    inOrder: times.length > 1 && times.every((time, i) => i === 0 || time > times[i - 1]),
  }
}

/** Records with the browser's fake microphone, and waits until there is enough to transcribe. */
export async function startRecording(page: Page, title: string) {
  const dialog = await openCapture(page, 'Record Audio')
  await dialog.getByRole('textbox', { name: 'Title' }).fill(title)
  await dialog.getByRole('button', { name: 'Start Recording' }).click()
  await expect(page).toHaveURL(/\/recording\/new/)
  await expect(page.getByRole('button', { name: 'Stop & transcribe' })).toBeVisible()
}

export async function contentOf(file: Download): Promise<Buffer> {
  return Buffer.concat(await (await file.createReadStream()).toArray())
}

/** Lets a test read what the page copied. WebKit has no permission to write, and asks for none. */
export async function allowClipboard(context: BrowserContext) {
  const webkit = context.browser()?.browserType().name() === 'webkit'
  await context.grantPermissions(webkit ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write'])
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
  return { name: file.suggestedFilename(), content: await contentOf(file) }
}

/** The request that saves edited text, for a test that slows, loses or refuses it. */
export const SAVE_TEXT = '**/rest/v1/rpc/set_segment_texts_guarded'
