/**
 * What happens when an engine's callbacks overlap, on a real local database
 * and Storage: the code takes no lock of its own, so these hold only because
 * of the checks in its writes. Run by npm run test:db.
 *
 * LOCAL STACK ONLY. It makes a throwaway account and deletes it again.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { Pool, type PoolClient } from 'pg'
import type { Database } from '@/infra/supabase/database.types'
import { getTranscriptionResultPath, RESULTS_BUCKET } from '@/infra/supabase/storage-files'
import { downloadTranscriptionResult, uploadTranscriptionResult } from '@/infra/supabase/transcription-results.server'
import { failAttempt, failUnstartedJob, storeEngineResult } from '@/lib/transcription/engine-results.server'
import { removeResultOfDeletedTranscript, reuseEarlierResult } from '@/lib/transcription/reuse-result.server'

const { SUPABASE_URL: url = '', SUPABASE_SERVICE_ROLE_KEY: key = '', SUPABASE_DB_URL: dbUrl = '' } = process.env
for (const address of [url, dbUrl]) {
  if (!['127.0.0.1', 'localhost'].includes(new URL(address).hostname)) {
    throw new Error('This test refuses to run against anything but the local stack')
  }
}

const ROUNDS = 25
const USER_ID = 'd9000000-0000-4000-8000-0000000000e1'
const supabase = createClient<Database>(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
const pg = new Pool({ connectionString: dbUrl })

/** A transcript whose job is running a request, as a started one is. */
async function startedJob() {
  const callback = { transcriptId: randomUUID(), jobId: randomUUID(), requestId: `race-${randomUUID()}` }
  await pg.query("INSERT INTO transcripts (id, user_id, title, engine) VALUES ($1, $2, 'Race', 'deepgram')", [callback.transcriptId, USER_ID])
  await pg.query(
    `INSERT INTO jobs (id, transcript_id, status, started_at, engine_request_id)
     VALUES ($1, $2, 'processing', now(), $3)`,
    [callback.jobId, callback.transcriptId, callback.requestId]
  )
  return { callback, path: getTranscriptionResultPath(USER_ID, callback.transcriptId, callback.jobId) }
}

async function readJob(jobId: string) {
  const { rows } = await pg.query('SELECT status, result_object_key FROM jobs WHERE id = $1', [jobId])
  return rows[0] as { status: string; result_object_key: string | null }
}

type Callback = Awaited<ReturnType<typeof startedJob>>['callback']
const store = (callback: Callback, body = '{}') => storeEngineResult({ supabase, callback, fetchBody: async () => body })
const fail = (callback: Callback) => failAttempt({ supabase, callback, message: 'Failed', detail: 'race' })
const save = (callback: Callback) => supabase.rpc('save_transcript_segments', {
  p_transcript_id: callback.transcriptId,
  p_job_id: callback.jobId,
  p_payload: {
    speakers: [{ num: 0 }],
    segments: [0, 1].map((n) => ({
      id: randomUUID(), speaker_num: 0, start_ms: n * 1000, end_ms: n * 1000 + 900,
      text: `Line ${n}.`, is_filler: false, algo_version: 'race', words: [],
    })),
  },
})
const complete = (callback: Callback) =>
  pg.query("SELECT transition_job_status($1, 'completed', '{}', '{}', 'race') ->> 'outcome' AS outcome", [callback.jobId])

/** Runs the rounds together and reports a failure only once all have ended, so none runs into the cleanup. */
async function rounds(count: number, round: (n: number) => Promise<void>) {
  const results = await Promise.allSettled(Array.from({ length: count }, (_, n) => round(n)))
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

async function linkAgainstFailure() {
  const seen = { linked: 0, failed: 0 }
  await rounds(ROUNDS, async (round) => {
    const { callback } = await startedJob()
    // Stored already, so that the two writes meet; each goes first half the time.
    const link = () => storeEngineResult({ supabase, callback, fetchBody: null })
    const both = round % 2 ? [link(), fail(callback)] : [fail(callback), link()]
    await Promise.allSettled(both)
    const job = await readJob(callback.jobId)
    assert.notEqual(job.status === 'error', job.result_object_key !== null, `both or neither landed: ${JSON.stringify(job)}`)
    seen[job.status === 'error' ? 'failed' : 'linked']++
  })

  // One after the other, whoever is first wins.
  const first = await startedJob()
  assert.equal(await store(first.callback), 'stored')
  assert.equal(await fail(first.callback), 'linked')
  const second = await startedJob()
  assert.equal(await fail(second.callback), 'recorded')
  const { rows: history } = await pg.query(
    "SELECT from_status, metadata ->> 'context' AS context FROM job_events WHERE job_id = $1 AND to_status = 'error'", [second.callback.jobId]
  )
  assert.deepEqual(history, [{ from_status: 'processing', context: 'failAttempt' }], 'the failure is missing from the job history')
  assert.equal(await store(second.callback), 'failed')
  return `linked ${seen.linked}, failed ${seen.failed}`
}

/** A job queued past the timeout starts just as it is timed out: the start holds the row while the timeout writes. */
async function startAgainstTimeout() {
  const queued = async () => {
    const { callback: { jobId } } = await startedJob()
    await pg.query("UPDATE jobs SET status = 'queued', engine_request_id = NULL, started_at = NULL WHERE id = $1", [jobId])
    return jobId
  }
  const start = async (on: Pick<PoolClient, 'query'>, jobId: string) => (await on.query(
    "SELECT transition_job_status($1, 'processing', jsonb_build_object('engine_request_id', $2::text), '{}', 'race') ->> 'outcome' AS outcome",
    [jobId, `race-${randomUUID()}`]
  )).rows[0].outcome
  const timeOut = (jobId: string) => failUnstartedJob({ supabase, jobId, status: 'queued', message: 'Failed', detail: 'race' })

  const starting = await queued()
  const session = await pg.connect()
  try {
    await session.query('BEGIN')
    assert.equal(await start(session, starting), 'applied')
    let answered = false
    const timingOut = timeOut(starting).finally(() => { answered = true })
    await new Promise((resolve) => setTimeout(resolve, 500))
    assert.equal(answered, false, 'the timeout did not wait for the start')
    await session.query('COMMIT')
    assert.equal(await timingOut, false, 'a job that had just started was failed')
  } finally {
    session.release()
  }
  assert.equal((await readJob(starting)).status, 'processing')

  const waiting = await queued()
  assert.equal(await timeOut(waiting), true)
  assert.equal(await start(pg, waiting), 'invalid', 'a timed-out job must not start')
  return 'whoever is first wins'
}

async function overlappingUploads() {
  await rounds(4, async () => {
    const { path } = await startedJob()
    // Big enough to take a moment, and different, so a mix would show.
    const [first, second, late] = ['a', 'b', 'late'].map((letter) => JSON.stringify({ letter, filler: Array.from({ length: 20_000 }, randomUUID) }))
    let uploading = true
    const reads: string[] = []
    const reader = (async () => {
      while (uploading) {
        const body = await downloadTranscriptionResult(supabase, path).catch(() => null)
        if (body !== null) reads.push(body)
      }
    })()
    await Promise.all([first, second].map((body) => uploadTranscriptionResult(supabase, path, body)))
    const kept = await downloadTranscriptionResult(supabase, path)
    assert.ok(kept === first || kept === second, 'the kept file is not one of the two')

    await uploadTranscriptionResult(supabase, path, late)
    uploading = false
    await reader
    assert.ok((await downloadTranscriptionResult(supabase, path)) === kept, 'a later upload replaced the file')
    assert.ok(reads.every((body) => body === kept), 'a reader met a file that was not the kept one')
  })
  return 'first file kept'
}

async function overlappingCallbacks() {
  await rounds(5, async () => {
    const { callback, path } = await startedJob()
    assert.deepEqual(await Promise.all([store(callback), store(callback)]), ['stored', 'stored'])
    assert.equal((await readJob(callback.jobId)).result_object_key, path)

    // Both hand it on, and both runs save before either completes.
    const saves = await Promise.all([save(callback), save(callback)])
    assert.deepEqual(saves.map(({ error }) => error), [null, null])
    await complete(callback)
    const { rows } = await pg.query('SELECT text FROM segments WHERE transcript_id = $1 ORDER BY start_ms', [callback.transcriptId])
    assert.deepEqual(rows.map((row) => row.text), ['Line 0.', 'Line 1.'])

    // A third, after completion, is refused, and there is nothing left to fail.
    assert.equal((await save(callback)).error?.code, 'SP005')
    assert.equal(await store(callback), 'done')
    assert.equal(await fail(callback), 'done')
  })
  return 'one transcript each'
}

async function deletedDuringUpload() {
  const { callback, path } = await startedJob()
  const outcome = await storeEngineResult({
    supabase,
    callback,
    fetchBody: async () => {
      await pg.query('DELETE FROM transcripts WHERE id = $1', [callback.transcriptId])
      return '{}'
    },
  })
  assert.equal(outcome, 'gone')
  const { rows } = await pg.query('SELECT 1 FROM storage.objects WHERE bucket_id = $1 AND name = $2', [RESULTS_BUCKET, path])
  assert.equal(rows.length, 0, 'a file was left behind')
  return 'no file left'
}

async function savingAroundAFailure() {
  const saved = await startedJob()
  assert.equal((await save(saved.callback)).error, null)
  assert.equal(await fail(saved.callback), 'recorded')
  assert.equal((await complete(saved.callback)).rows[0].outcome, 'applied', 'a job failed just after its save must complete')

  const failed = await startedJob()
  assert.equal(await fail(failed.callback), 'recorded')
  assert.equal((await save(failed.callback)).error?.code, 'SP005', 'a failed job must not save')
  return 'saved then failed: completes; failed: cannot save'
}

/** A failed transcript started again on the result its first job had, and one deleted while that was copied. */
async function reusedResult() {
  const retried = async () => {
    const { callback, path } = await startedJob()
    await uploadTranscriptionResult(supabase, path, '{"kept":true}')
    await pg.query("UPDATE jobs SET status = 'error' WHERE id = $1", [callback.jobId])
    const jobId = randomUUID()
    await pg.query("INSERT INTO jobs (id, transcript_id, status) VALUES ($1, $2, 'queued')", [jobId, callback.transcriptId])
    const owner = { userId: USER_ID, transcriptId: callback.transcriptId, jobId }
    const requestId = await reuseEarlierResult(supabase, { ...owner, engine: 'deepgram' })
    assert.ok(requestId, 'the earlier result was not found')
    return { owner, callback: { transcriptId: callback.transcriptId, jobId, requestId }, path: getTranscriptionResultPath(USER_ID, callback.transcriptId, jobId) }
  }

  const { callback, path } = await retried()
  assert.equal(await downloadTranscriptionResult(supabase, path), '{"kept":true}')
  await pg.query("SELECT transition_job_status($1, 'processing', jsonb_build_object('engine_request_id', $2::text), '{}', 'race')", [callback.jobId, callback.requestId])
  assert.equal(await storeEngineResult({ supabase, callback, fetchBody: null }), 'stored')
  assert.equal((await save(callback)).error, null)
  assert.equal((await complete(callback)).rows[0].outcome, 'applied')

  const deleted = await retried()
  await removeResultOfDeletedTranscript(supabase, deleted.owner)
  assert.equal(await downloadTranscriptionResult(supabase, deleted.path), '{"kept":true}', 'a file still wanted was removed')
  await pg.query('DELETE FROM transcripts WHERE id = $1', [deleted.owner.transcriptId])
  await removeResultOfDeletedTranscript(supabase, deleted.owner)
  const { rows } = await pg.query('SELECT 1 FROM storage.objects WHERE bucket_id = $1 AND name = $2', [RESULTS_BUCKET, deleted.path])
  assert.equal(rows.length, 0, 'the copy was left behind')
  return 'copied, completed, and removed with its transcript'
}

/** The account with its rows, and every file under its folder. */
async function cleanUp() {
  const { rows } = await pg.query("SELECT name FROM storage.objects WHERE bucket_id = $1 AND starts_with(name, $2 || '/')", [RESULTS_BUCKET, USER_ID])
  if (rows.length > 0) {
    const { error } = await supabase.storage.from(RESULTS_BUCKET).remove(rows.map((row) => row.name))
    if (error) throw error
  }
  await pg.query('DELETE FROM app_users WHERE id = $1', [USER_ID])
}

async function main() {
  await cleanUp()
  await pg.query("INSERT INTO app_users (id, workos_user_id) VALUES ($1, 'user_d90000000000400080000000000000e1')", [USER_ID])
  try {
    for (const check of [linkAgainstFailure, startAgainstTimeout, overlappingUploads, overlappingCallbacks, deletedDuringUpload, savingAroundAFailure, reusedResult]) {
      console.log(`${check.name}: ${await check()}`)
    }
  } finally {
    await cleanUp()
    await pg.end()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
