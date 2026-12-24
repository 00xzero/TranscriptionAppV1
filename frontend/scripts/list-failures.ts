/**
 * What went wrong lately, with the cause people are not shown: failed
 * transcription jobs, and the pipeline's own trouble (failed_events).
 * Reads only.
 *
 *   npx tsx --env-file=.env.local scripts/list-failures.ts            # last 7 days
 *   npx tsx --env-file=.env.local scripts/list-failures.ts --days=30
 */

import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/infra/supabase/database.types'

const DEFAULT_DAYS = 7
const MAX_ROWS = 200

const daysArg = process.argv.slice(2).find((arg) => arg.startsWith('--days='))
const days = daysArg ? Number(daysArg.slice('--days='.length)) : DEFAULT_DAYS
if (!Number.isFinite(days) || days <= 0) {
    console.error('--days must be a positive number')
    process.exit(1)
}

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!supabaseUrl || !serviceRoleKey) {
    console.error('Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
    process.exit(1)
}

const supabase = createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
})

async function main() {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
    const [jobs, events] = await Promise.all([
        supabase
            .from('jobs')
            .select('id, transcript_id, finished_at, error_type, error_message, error_detail, transcripts(engine)')
            .eq('status', 'error')
            .gte('updated_at', since)
            .order('updated_at', { ascending: false })
            .limit(MAX_ROWS),
        supabase
            .from('failed_events')
            .select('event_name, transcript_id, job_id, failed_at, error_message')
            .is('resolved_at', null)
            .gte('failed_at', since)
            .order('failed_at', { ascending: false })
            .limit(MAX_ROWS),
    ])
    if (jobs.error) throw jobs.error
    if (events.error) throw events.error

    console.log(`Failed jobs, last ${days} days: ${jobs.data.length}${jobs.data.length === MAX_ROWS ? ' or more' : ''}`)
    for (const job of jobs.data) {
        console.log(`\n${job.finished_at ?? 'no end time'}  ${job.transcripts?.engine ?? 'unknown engine'}  ${job.error_type ?? ''}`)
        console.log(`  transcript ${job.transcript_id}  job ${job.id}`)
        console.log(`  told:  ${job.error_message ?? '(nothing)'}`)
        console.log(`  cause: ${job.error_detail ?? '(not recorded)'}`)
    }

    console.log(`\nPipeline trouble (failed_events), last ${days} days (kept for 30): ${events.data.length}${events.data.length === MAX_ROWS ? ' or more' : ''}`)
    for (const event of events.data) {
        console.log(`\n${event.failed_at}  ${event.event_name}`)
        console.log(`  transcript ${event.transcript_id ?? '(gone)'}  job ${event.job_id ?? '(gone)'}`)
        console.log(`  cause: ${event.error_message}`)
    }
}

main().catch((error) => {
    console.error('[list-failures]', error)
    process.exit(1)
})
