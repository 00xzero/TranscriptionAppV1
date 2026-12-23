/**
 * What the engines' callback handlers share (fetching-engine-callback.ts,
 * handle-deepgram-callback.ts): the event that hands a stored result on, and
 * what running out of retries does.
 */

import { createAdminClient } from "@/infra/supabase/admin";
import { TRANSCRIPTION_FAILED_MESSAGE } from "@/core/transcription/errors";
import type { EngineCallback } from "@/core/transcription/attempt";
import type { TranscriptionEngine } from "@/contracts/transcription-options";
import { failAttempt, recordFailedEvent } from "@/lib/transcription/engine-results.server";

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
 * for the timeout job to process, and nothing is ever deleted at the engine
 * here. Throws when our records cannot be read or written, so the failure
 * handler is retried rather than guess.
 */
export async function onEngineCallbackFailure(
    engine: TranscriptionEngine,
    callback: EngineCallback,
    error: Error
): Promise<void> {
    const { transcriptId, jobId, requestId } = callback;
    const cause = error.message || String(error);
    const supabase = createAdminClient();

    const outcome = await failAttempt({ supabase, callback, message: TRANSCRIPTION_FAILED_MESSAGE, detail: cause });
    console.error(`[inngest] The ${engine} callback for job ${jobId} gave up (${outcome}):`, cause);
    if (outcome === "recorded") return;

    // A record can only point at rows that exist.
    const exists = outcome !== "gone" && outcome !== "stale";
    await recordFailedEvent(supabase, {
        event_name: `${engine}/callback_unfinished`,
        event_data: { transcriptId, jobId, requestId, state: outcome },
        error_message: cause,
        transcript_id: exists ? transcriptId : null,
        job_id: exists ? jobId : null,
    });
}
