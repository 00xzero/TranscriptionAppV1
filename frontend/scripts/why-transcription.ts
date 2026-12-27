/**
 * Why a transcription never came back: our job beside what its engine says.
 * Reads only, and never shows a title, a file name or any of the transcript.
 *
 *   npx tsx --env-file=.env.local scripts/why-transcription.ts <id>          # a transcript, job or engine request
 *   npx tsx --env-file=.env.local scripts/why-transcription.ts --days=7      # every job not completed, and every
 *                                                                            # Deepgram callback that never got through
 *
 * `.env.local` looks at the database the app on this machine uses (often the
 * hosted one), `../infra/.env.docker` at the local stack's. Deepgram's side
 * needs DEEPGRAM_LOGS_API_KEY, a key with `usage:read`.
 */

import { createAdminClient } from '@/infra/supabase/admin'
import { TranscriptionEngineSchema, type TranscriptionEngine } from '@/contracts/transcription-options'
import { isReusedRequest } from '@/core/transcription/attempt'
import { diagnose, withoutAddresses, type EngineReport } from '@/core/transcription/diagnosis'
import { fetchAssemblyAITranscript } from '@/infra/assemblyai'
import { fetchElevenLabsTranscript } from '@/infra/elevenlabs'
import { findLoggedRequest, listLoggedRequests, type LoggedRequest } from '@/infra/deepgram/request-log'
import { EngineJobMissingError } from '@/infra/engine-errors'
import { fetchSonioxTranscription } from '@/infra/soniox'
import { fetchSpeechmaticsJob } from '@/infra/speechmatics'
import { getTranscriptionResultPath, isMissingStorageObjectError, RESULTS_BUCKET } from '@/infra/supabase/storage-files'

const DEFAULT_DAYS = 7
const LOG_DAYS = 90
const MAX_ROWS = 50
const DAY_MS = 24 * 60 * 60 * 1000
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

const JOB_COLUMNS = 'id, transcript_id, status, created_at, started_at, finished_at, engine_request_id, engine_failure_id, result_object_key, error_message, error_detail, transcripts!inner(user_id, engine, status)'

const args = process.argv.slice(2)
const daysArg = args.find((arg) => arg.startsWith('--days='))
const days = daysArg ? Number(daysArg.slice('--days='.length)) : DEFAULT_DAYS
const id = args.find((arg) => !arg.startsWith('--'))
if (!Number.isFinite(days) || days <= 0 || (id !== undefined && !/^[\w-]+$/.test(id))) {
    console.error('Usage: why-transcription.ts <transcript, job or engine request id> | --days=<number>')
    process.exit(1)
}

const supabase = createAdminClient()
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)
const daysAgo = (count: number) => new Date(Date.now() - count * DAY_MS)

async function readJobs() {
    const query = supabase.from('jobs').select(JOB_COLUMNS).order('created_at', { ascending: false }).limit(MAX_ROWS)
    const { data, error } = await (id === undefined
        ? query.neq('status', 'completed').gte('created_at', daysAgo(days).toISOString())
        : UUID.test(id)
            ? query.or(`id.eq.${id},transcript_id.eq.${id},engine_request_id.eq.${id},engine_failure_id.eq.${id}`)
            : query.or(`engine_request_id.eq.${id},engine_failure_id.eq.${id}`))
    if (error) throw new Error(`Could not read the jobs: ${error.message}`)
    return data
}
type JobRow = Awaited<ReturnType<typeof readJobs>>[number]

/** Whether the job's result file is there; null when Storage could not say. */
async function isStored(job: JobRow): Promise<boolean | null> {
    const { error } = await supabase.storage
        .from(RESULTS_BUCKET)
        .info(getTranscriptionResultPath(job.transcripts.user_id, job.transcript_id, job.id))
    if (!error) return true
    return isMissingStorageObjectError(error) ? false : null
}

async function askEngine(engine: TranscriptionEngine, job: JobRow): Promise<EngineReport> {
    const requestId = job.engine_request_id
    if (requestId && isReusedRequest(requestId)) return { kind: 'unasked', why: 'it runs on an earlier result' }
    try {
        if (engine === 'deepgram') {
            // Deepgram's log names our job, so it answers even when we never saved the request.
            const logged = requestId
                ? await findLoggedRequest(requestId)
                : (await listLoggedRequests(new Date(job.created_at))).find((request) => request.jobId === job.id)
            return logged?.report ?? { kind: 'unknown' }
        }
        if (!requestId) return { kind: 'unasked', why: 'we have no request id' }
        if (engine === 'elevenlabs') {
            await fetchElevenLabsTranscript(requestId)
            return { kind: 'known', status: 'completed', error: null, callback: { attempts: null, code: null, delivered: null } }
        }
        if (engine === 'speechmatics') {
            const { status, errors, callbackErrors } = await fetchSpeechmaticsJob(requestId)
            if (status === 'deleted' || status === 'expired') return { kind: 'unknown' }
            return {
                kind: 'known',
                status: status === 'done' ? 'completed' : status === 'rejected' ? 'error' : 'running',
                error: errors.join('; ') || null,
                // It lists the tries that went wrong, with our answer among the words.
                callback: { attempts: null, code: Number(callbackErrors.at(-1)?.match(/status: (\d{3})/)?.[1]) || null, delivered: null },
            }
        }
        const { status, error, code } = engine === 'soniox'
            ? await fetchSonioxTranscription(requestId).then(({ transcription: t }) => ({ status: t.status, error: t.error_message, code: t.webhook_status_code }))
            : await fetchAssemblyAITranscript(requestId).then(({ transcript: t }) => ({ status: t.status, error: t.error, code: t.webhook_status_code }))
        return {
            kind: 'known',
            status: status === 'completed' || status === 'error' ? status : 'running',
            error: error ?? null,
            callback: { attempts: null, code: code ?? null, delivered: null },
        }
    } catch (error) {
        if (error instanceof EngineJobMissingError) {
            return engine === 'elevenlabs'
                ? { kind: 'unasked', why: 'ElevenLabs answers the same for one still running, failed or deleted' }
                : { kind: 'unknown' }
        }
        return { kind: 'unasked', why: messageOf(error) }
    }
}

function describe(report: EngineReport): string {
    if (report.kind === 'unknown') return 'has no record of it'
    if (report.kind === 'unasked') return `not asked: ${report.why}`
    const { attempts, code, delivered } = report.callback
    const callback = [
        delivered === null ? null : delivered ? 'delivered' : 'not delivered',
        attempts === null ? null : `${attempts} tried`,
        `our last answer ${code ?? 'not recorded'}`,
    ].filter(Boolean).join(', ')
    return `${report.status}${report.error ? ` (${report.error})` : ''}; callback: ${callback}`
}

async function showSavedTrouble(ids: { transcriptId: string | null; jobId: string | null; requestId: string | null; failureId?: string | null }) {
    const filters = [
        ids.jobId && `job_id.eq.${ids.jobId},event_data->>jobId.eq.${ids.jobId}`,
        ...[ids.requestId, ids.failureId].map((given) => given && /^[\w-]+$/.test(given) && `event_data->>requestId.eq.${given}`),
        // Trouble that names the transcript alone may be any of its jobs'.
        ids.transcriptId && `and(event_data->>transcriptId.eq.${ids.transcriptId},event_data->>jobId.is.null)`,
    ].filter(Boolean).join(',')
    if (!filters) return
    const { data, error } = await supabase
        .from('failed_events')
        .select('event_name, failed_at, error_message')
        .or(filters)
        .order('failed_at', { ascending: true })
        .limit(MAX_ROWS)
    if (error) console.log(`  saved trouble: could not be read (${error.message})`)
    for (const event of data ?? []) {
        console.log(`  saved trouble: ${event.failed_at}  ${event.event_name}: ${withoutAddresses(event.error_message)}`)
    }
}

async function showJob(job: JobRow) {
    const engine = TranscriptionEngineSchema.parse(job.transcripts.engine)
    const [report, stored, history] = await Promise.all([
        askEngine(engine, job),
        isStored(job),
        supabase.from('job_events').select('from_status, to_status, created_at').eq('job_id', job.id).order('created_at'),
    ])
    const conclusion = diagnose({
        engine,
        status: job.status,
        requestId: job.engine_request_id,
        linked: job.result_object_key !== null,
        stored,
        cause: job.error_detail,
    }, report)

    console.log(`\n${job.created_at}  ${engine}  job ${job.status}, transcript ${job.transcripts.status}`)
    console.log(`  transcript ${job.transcript_id}  job ${job.id}`)
    console.log(`  request ${job.engine_request_id ?? '(none saved)'}${job.engine_failure_id ? `  (named ${job.engine_failure_id} if it fails)` : ''}`)
    console.log(`  started ${job.started_at ?? '-'}  finished ${job.finished_at ?? '-'}`)
    console.log(`  result: ${job.result_object_key ? 'linked' : 'not linked'}, file ${stored === null ? 'could not be checked' : stored ? 'stored' : 'not stored'}`)
    for (const step of history.data ?? []) console.log(`  history: ${step.created_at}  ${step.from_status ?? '-'} to ${step.to_status}`)
    if (history.error) console.log(`  history: could not be read (${history.error.message})`)
    if (job.error_message) console.log(`  told:  ${job.error_message}`)
    if (job.error_detail) console.log(`  cause: ${withoutAddresses(job.error_detail)}`)
    await showSavedTrouble({ transcriptId: job.transcript_id, jobId: job.id, requestId: job.engine_request_id, failureId: job.engine_failure_id })
    console.log(`  ${engine}: ${withoutAddresses(describe(report))}`)
    console.log(`  => ${withoutAddresses(conclusion)}`)
}

/** A request only Deepgram knows: its transcript was deleted, or is in another database. */
async function showLogged(request: LoggedRequest) {
    console.log(`\n${request.created}  deepgram  no job in this database`)
    console.log(`  transcript ${request.transcriptId ?? '(not named)'}  job ${request.jobId ?? '(not named)'}`)
    console.log(`  request ${request.requestId}`)
    await showSavedTrouble(request)
    console.log(`  deepgram: ${describe(request.report)}`)
    console.log(`  => Its transcript was deleted, or belongs to another database (local or hosted). ${
        request.report.kind === 'known' && request.report.callback.delivered
            ? 'Its callback was delivered.'
            : diagnose({ engine: 'deepgram', status: 'processing', requestId: request.requestId, linked: false, stored: null, cause: null }, request.report)
    }`)
}

async function main() {
    const host = new URL(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').hostname
    console.log(`Database: ${host === 'localhost' || host === '127.0.0.1' ? 'local' : 'hosted'} (${host})`)

    const jobs = await readJobs()
    for (const job of jobs) await showJob(job)
    if (jobs.length === MAX_ROWS) console.log(`\nOnly the newest ${MAX_ROWS} jobs are shown.`)
    if (id !== undefined && jobs.length > 0) return

    // Deepgram's log also has what our database no longer does.
    let logged: LoggedRequest[]
    try {
        logged = (await listLoggedRequests(daysAgo(id === undefined ? days : LOG_DAYS))).filter((request) => id === undefined
            ? request.report.kind === 'known' && request.report.callback.delivered === false
            : [request.transcriptId, request.jobId, request.requestId].includes(id))
    } catch (error) {
        console.log(`\nDeepgram's log could not be read: ${messageOf(error)}`)
        process.exitCode = 1
        return
    }
    const shown = new Set(jobs.flatMap((job) => [job.id, job.engine_request_id]))
    const rest = logged.filter((request) => !shown.has(request.jobId) && !shown.has(request.requestId))
    if (id === undefined) {
        console.log(`\nLast ${days} days: ${jobs.length} jobs not completed, and ${rest.length} more Deepgram callbacks that never got through.`)
    } else if (rest.length === 0) {
        console.log(`\nNothing here or in Deepgram's log (${LOG_DAYS} days) has the id ${id}. A deleted transcript of another engine leaves no trace to look up.`)
    }
    for (const request of rest) await showLogged(request)
}

main().catch((error) => {
    console.error('[why-transcription]', messageOf(error))
    process.exit(1)
})
