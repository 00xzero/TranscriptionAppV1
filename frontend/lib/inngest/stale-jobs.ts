/**
 * What to do with a job that has run past the timeout. Failing it throws away
 * a transcription that is paid for, so the job is first asked about: a result
 * we already hold is carried on from, a callback that never came is made up
 * for, and an engine still working is waited for.
 */

import { getEngine } from "@/lib/transcription/engines.server";
import { TRANSCRIPTION_GIVE_UP_MS } from "@/lib/inngest/job-checks";

export interface StaleJob {
    id: string;
    transcript_id: string;
    status: string;
    created_at: string;
    started_at: string | null;
    inngest_event_id: string | null;
    result_object_key: string | null;
    transcripts: { engine: string } | null;
}

export type StaleJobAction =
    | { action: "fail" }
    /** The engine is still working, or could not be asked: look again next time. */
    | { action: "wait" }
    /** Our copy of the result is stored and linked: process it again. */
    | { action: "process-stored"; requestId: string }
    /** The engine finished, and its callback never reached us. */
    | { action: "make-up-callback"; engine: "soniox" | "assemblyai"; requestId: string; status: "completed" | "error" };

export async function decideStaleJob(job: StaleJob, now: number): Promise<StaleJobAction> {
    const requestId = job.inngest_event_id;
    if (job.status !== "processing" || !requestId || !job.transcripts) return { action: "fail" };
    if (now - Date.parse(job.started_at ?? job.created_at) > TRANSCRIPTION_GIVE_UP_MS) return { action: "fail" };
    if (job.result_object_key) return { action: "process-stored", requestId };

    const engine = getEngine(job.transcripts.engine);
    if (!engine.status || engine.id === "deepgram") return { action: "fail" };
    try {
        const status = await engine.status(requestId);
        return status === "running"
            ? { action: "wait" }
            : { action: "make-up-callback", engine: engine.id, requestId, status };
    } catch (error) {
        console.warn(`[inngest] Could not ask ${engine.id} about job ${job.id}; asking again later:`, error instanceof Error ? error.message : error);
        return { action: "wait" };
    }
}

// Asked a few at a time, since a finished AssemblyAI job answers with its whole
// transcript, and only for part of the 300 s an invocation may take.
const ASK_AT_ONCE = 5;
const ASK_BUDGET_MS = 200_000;

export async function decideStaleJobs(jobs: readonly StaleJob[]): Promise<{ id: string; decision: StaleJobAction }[]> {
    const started = Date.now();
    const decided: { id: string; decision: StaleJobAction }[] = [];
    for (let i = 0; i < jobs.length; i += ASK_AT_ONCE) {
        const outOfTime = Date.now() - started > ASK_BUDGET_MS;
        decided.push(...await Promise.all(jobs.slice(i, i + ASK_AT_ONCE).map(async (job) => ({
            id: job.id,
            decision: outOfTime ? { action: "wait" as const } : await decideStaleJob(job, started),
        }))));
    }
    return decided;
}

/**
 * The event that carries a job on, or null when it needs none. It goes to the
 * handlers a callback would have reached, which check the job themselves. Its
 * id differs from the first one's, which Inngest would drop as a repeat, and is
 * fixed, so a job still here at the next look is not sent twice.
 */
export function recoveryEvent(job: Pick<StaleJob, "id" | "transcript_id">, decision: StaleJobAction) {
    if (decision.action === "process-stored") {
        return {
            name: "transcription/webhook" as const,
            id: `transcription-webhook:${job.id}:recovered`,
            data: { transcriptId: job.transcript_id, requestId: decision.requestId },
        };
    }
    if (decision.action === "make-up-callback") {
        const { engine, requestId, status } = decision;
        return {
            name: `${engine}/callback` as const,
            id: `${engine}-callback:${requestId}:${status}:recovered`,
            data: { transcriptId: job.transcript_id, jobId: job.id, requestId, status },
        };
    }
    return null;
}
