/**
 * What to do with a job that has run past the timeout. Failing it throws away
 * a transcription that is paid for, so the job is first asked about: a result
 * we already hold is carried on from, a callback that never came is made up
 * for, and an engine still working is waited for. Only that waiting has an end
 * (TRANSCRIPTION_GIVE_UP_MS): a result that can be had is never given up on,
 * however late the first look. That ends too, since a recovery run completes
 * the job or, out of retries, fails it.
 */

import { isReusedRequest } from "@/core/transcription/attempt";
import type { FetchingEngineId } from "@/core/transcription/engines/types";
import { getEngine } from "@/lib/transcription/engines.server";
import { TRANSCRIPTION_GIVE_UP_MS, TRANSCRIPTION_TIMEOUT_MS } from "@/lib/inngest/job-checks";

export interface StaleJob {
    id: string;
    transcript_id: string;
    status: string;
    created_at: string;
    started_at: string | null;
    engine_request_id: string | null;
    result_object_key: string | null;
    transcripts: { engine: string } | null;
}

export type StaleJobAction =
    | { action: "fail" }
    /** The engine is still working, or could not be asked: look again next time. */
    | { action: "wait" }
    /** Our copy of the result is stored and linked: process it again. */
    | { action: "process-stored"; requestId: string; period: number }
    /** The engine finished, and its callback never reached us. */
    | { action: "make-up-callback"; engine: FetchingEngineId; requestId: string; status: "completed" | "error"; period: number };

/** `mayAsk` false: there is no time left to ask an engine, so only a job that needs asking about waits. */
export async function decideStaleJob(job: StaleJob, now: number, mayAsk = true): Promise<StaleJobAction> {
    const requestId = job.engine_request_id;
    if (job.status !== "processing" || !requestId || !job.transcripts) return { action: "fail" };
    const age = now - Date.parse(job.started_at ?? job.created_at);
    const period = Math.floor(age / TRANSCRIPTION_TIMEOUT_MS);
    if (job.result_object_key) return { action: "process-stored", requestId, period };

    // It runs on an earlier attempt's result, which no engine can be asked for.
    if (isReusedRequest(requestId)) return { action: "fail" };

    const engine = getEngine(job.transcripts.engine);
    if (!engine.status || engine.id === "deepgram") return { action: "fail" };
    if (!mayAsk) return { action: "wait" };
    try {
        const status = await engine.status(requestId);
        if (status === "missing") return { action: "fail" };
        if (status !== "running") return { action: "make-up-callback", engine: engine.id, requestId, status, period };
    } catch (error) {
        console.warn(`[inngest] Could not ask ${engine.id} about job ${job.id}:`, error instanceof Error ? error.message : error);
    }
    return { action: age > TRANSCRIPTION_GIVE_UP_MS ? "fail" : "wait" };
}

// Asked a few at a time, since a finished AssemblyAI job answers with its whole
// transcript, and only for part of the 300 s an invocation may take.
const ASK_AT_ONCE = 5;
const ASK_BUDGET_MS = 200_000;

export async function decideStaleJobs(jobs: readonly StaleJob[]): Promise<{ id: string; decision: StaleJobAction }[]> {
    const started = Date.now();
    const decided: { id: string; decision: StaleJobAction }[] = [];
    for (let i = 0; i < jobs.length; i += ASK_AT_ONCE) {
        const mayAsk = Date.now() - started <= ASK_BUDGET_MS;
        decided.push(...await Promise.all(jobs.slice(i, i + ASK_AT_ONCE).map(async (job) => ({
            id: job.id,
            decision: await decideStaleJob(job, started, mayAsk),
        }))));
    }
    return decided;
}

/**
 * The event that carries a job on, or null when it needs none. It goes to the
 * handlers a callback would have reached, which check the job themselves. Its
 * id differs from the first one's, which Inngest would drop as a repeat, and
 * changes once per timeout period: looks in between send nothing new, and a
 * recovery that was lost is sent again.
 */
export function recoveryEvent(job: Pick<StaleJob, "id" | "transcript_id">, decision: StaleJobAction) {
    if (decision.action === "process-stored") {
        return {
            name: "transcription/webhook" as const,
            id: `transcription-webhook:${job.id}:recovered:${decision.period}`,
            data: { transcriptId: job.transcript_id, jobId: job.id, requestId: decision.requestId },
        };
    }
    if (decision.action === "make-up-callback") {
        const { engine, requestId, status, period } = decision;
        return {
            name: `${engine}/callback` as const,
            id: `${engine}-callback:${requestId}:${status}:recovered:${period}`,
            data: { transcriptId: job.transcript_id, jobId: job.id, requestId, status },
        };
    }
    return null;
}
