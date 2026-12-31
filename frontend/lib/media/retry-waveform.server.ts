/**
 * Ask again for a waveform that failed, never came or whose file is gone or damaged: when
 * a person presses Retry, or, `onOpen`, when they open the transcript. It reads
 * only the file we hold: no engine is called and no transcription runs.
 *
 * The write that claims it is what keeps clicks from piling up: only one can
 * move the row to `pending`, and the others are told where it stands. It counts
 * in `waveform_retries`, which gives its event an id of its own, so it takes the
 * place of one of retry-waveforms' three. Opening stops asking once those are
 * used up, or a file that can't be read would be tried on every visit; the
 * button never stops.
 *
 * One already `pending` is sent again under the id it had, which costs no
 * retry: Inngest drops it if the first was accepted. So a send whose answer was
 * lost leaves the row `pending`, for the next press or retry-waveforms.
 *
 * One that is `ready` is made again only when Storage says its file isn't there,
 * or hands over one the editor would refuse. Any other trouble reaching it is no
 * reason to.
 */

import 'server-only'

import type { WaveformStatus } from '@/contracts/db'
import { WaveformArtifactSchema } from '@/contracts/waveform'
import { sendInngestEvent } from '@/infra/inngest/client'
import { isMissingStorageObjectError, WAVEFORM_BUCKET } from '@/infra/supabase/storage-files'
import type { DbClient } from '@/infra/supabase/types'
import { buildWaveformObjectKey } from '@/lib/audio/compute-peaks'
import { WAVEFORM_RETRY_AFTER_MS, waveformRequestedEvent } from '@/lib/inngest/waveform-event'
import { ownedSourceKey } from '@/lib/media/source-row'

/**
 * One still `processing` this long after the row last changed has lost its run.
 * So may one still `pending`, but only a press of Retry spends a new try on it.
 */
export const WAVEFORM_STUCK_MS = 60 * 60_000

export type WaveformRetry =
    /** Where the waveform stands now, whether or not this request moved it. */
    | { outcome: 'status'; status: WaveformStatus }
    | { outcome: 'not_found' }
    /** Not finished, so preparation may still replace the file, or it has no file. */
    | { outcome: 'not_possible' }

/** Whether the file is missing or damaged. Throws when Storage can't hand it over, which says neither. */
async function isFileUnusable(admin: DbClient, objectKey: string): Promise<boolean> {
    const { data, error } = await admin.storage.from(WAVEFORM_BUCKET).download(objectKey)
    if (error) {
        if (isMissingStorageObjectError(error)) return true
        throw new Error(`Failed to read the waveform file ${objectKey}: ${error.message}`)
    }
    const text = await data.text()
    try {
        return !WaveformArtifactSchema.safeParse(JSON.parse(text)).success
    } catch {
        return true
    }
}

export async function retryWaveform(admin: DbClient, ids: { transcriptId: string; userId: string }, onOpen = false): Promise<WaveformRetry> {
    const { transcriptId, userId } = ids
    const read = async () => {
        const { data, error } = await admin
            .from('transcripts')
            .select('user_id, status, source_object_key, waveform_status, waveform_retries, updated_at')
            .eq('id', transcriptId)
            .eq('user_id', userId)
            .maybeSingle()
        if (error) throw new Error(`Failed to read transcript ${transcriptId}: ${error.message}`)
        return data && { ...data, waveform_status: data.waveform_status as WaveformStatus }
    }

    const row = await read()
    if (!row) return { outcome: 'not_found' }
    const { waveform_status: status, waveform_retries: retries } = row
    const stuck = (status === 'processing' || (status === 'pending' && !onOpen))
        && Date.parse(row.updated_at) < Date.now() - WAVEFORM_STUCK_MS
    if (status === 'processing' && !stuck) return { outcome: 'status', status }
    if (onOpen && status !== 'pending' && retries >= WAVEFORM_RETRY_AFTER_MS.length) return { outcome: 'status', status }

    const sourceObjectKey = ownedSourceKey(row, ids)
    if (row.status !== 'completed' || !sourceObjectKey) return { outcome: 'not_possible' }

    if (status === 'pending' && !stuck) {
        await sendInngestEvent(waveformRequestedEvent({ transcriptId, userId, sourceObjectKey, retry: retries }))
        return { outcome: 'status', status }
    }

    if (status === 'ready' && !(await isFileUnusable(admin, buildWaveformObjectKey(userId, transcriptId)))) {
        return { outcome: 'status', status }
    }

    const retry = retries + 1
    const claim = admin
        .from('transcripts')
        .update({ waveform_status: 'pending', waveform_retries: retry })
        .eq('id', transcriptId)
        .eq('source_object_key', sourceObjectKey)
        .eq('waveform_status', status)
        .eq('waveform_retries', retries)
    // A stuck one may have started moving again since it was read.
    const { data: claimed, error } = await (stuck ? claim.eq('updated_at', row.updated_at) : claim).select('id')
    if (error) throw new Error(`Failed to claim the waveform of ${transcriptId}: ${error.message}`)
    if (!claimed?.length) {
        const now = await read()
        return now ? { outcome: 'status', status: now.waveform_status } : { outcome: 'not_found' }
    }

    await sendInngestEvent(waveformRequestedEvent({ transcriptId, userId, sourceObjectKey, retry }))
    return { outcome: 'status', status: 'pending' }
}
