/**
 * What the engines' callback handlers share (fetching-engine-callback.ts,
 * handle-deepgram-callback.ts): the event that hands a stored result on, and
 * what running out of retries does.
 */

import { createAdminClient } from "@/infra/supabase/admin";
import type { DbClient } from "@/infra/supabase/types";
import { withoutAddresses } from "@/core/transcription/diagnosis";
import { TRANSCRIPTION_FAILED_MESSAGE } from "@/core/transcription/errors";
import type { EngineCallback, NamedAttempt } from "@/core/transcription/attempt";
import type { TranscriptionEngine } from "@/contracts/transcription-options";
import { queueEngineCopy } from "@/lib/transcription/engine-copies.server";
import { failAttempt, recordFailedEvent } from "@/lib/transcription/engine-results.server";

/**
 * How often a step that brings a result in is tried again. Inngest waits
 * longer each time, so this outlasts an outage of about 40 minutes. A result
 * that can never be processed takes as long to fail.
 */
export const RESULT_RETRIES = 7;

/** Outcomes that leave a result's copy at the engine without a use: ours is linked, or nothing will ever read it. */
const COPY_NOT_NEEDED: ReadonlySet<string> = new Set(["linked", "done", "gone", "orphaned"]);
/** The same for a job that failed there: it has no result, so it is of no use to the next start either. */
const FAILED_JOB_NOT_NEEDED: ReadonlySet<string> = new Set([...COPY_NOT_NEEDED, "failed", "recorded"]);

/** Hands a stored, linked result on to be processed. One job is one attempt, so a resend is the same event. */
export function handOffEvent({ transcriptId, jobId, requestId }: EngineCallback) {
    return {
        name: "transcription/webhook" as const,
        id: `transcription-webhook:${jobId}`,
        data: { transcriptId, jobId, requestId },
    };
}

/**
 * When a callback handler's retries run out. The job is failed only if it is
 * still this callback's and no result is linked to it. A linked result is left
 * for the timeout job to process. The engine's copy is queued for deletion once
 * nothing needs it, and kept for the next start otherwise. Throws when our
 * records cannot be read or written, so the failure handler is retried rather
 * than guess.
 */
export async function onEngineCallbackFailure(
    engine: TranscriptionEngine,
    callback: EngineCallback,
    error: Error,
    /** What the engine still holds for this callback. */
    held: "result" | "failed job" | "nothing" = "result"
): Promise<void> {
    const { transcriptId, jobId, requestId } = callback;
    const cause = withoutAddresses(error.message || String(error));
    const supabase = createAdminClient();

    const outcome = await failAttempt({ supabase, callback, message: TRANSCRIPTION_FAILED_MESSAGE, detail: cause });
    console.error(`[inngest] The ${engine} callback for job ${jobId} gave up (${outcome}):`, cause);
    const notNeeded = held === "failed job" ? FAILED_JOB_NOT_NEEDED : COPY_NOT_NEEDED;
    if (held !== "nothing" && notNeeded.has(outcome)) await queueEngineCopy(supabase, engine, requestId);
    if (outcome !== "recorded") await recordUnfinishedCallback(supabase, engine, callback, outcome, error);
}

/** Keeps a callback that gave up without failing its job, for us to look at. */
export async function recordUnfinishedCallback(
    supabase: DbClient,
    engine: TranscriptionEngine,
    { transcriptId, jobId, requestId }: NamedAttempt,
    outcome: string,
    error: Error
): Promise<void> {
    // A record can only point at rows that exist.
    const exists = outcome !== "gone" && outcome !== "stale";
    await recordFailedEvent(supabase, {
        event_name: `${engine}/callback_unfinished`,
        event_data: { transcriptId, jobId, requestId, state: outcome },
        error_message: withoutAddresses(error.message || String(error)),
        transcript_id: exists ? transcriptId : null,
        job_id: exists ? jobId : null,
    });
}
