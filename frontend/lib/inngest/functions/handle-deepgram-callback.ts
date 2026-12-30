/**
 * Handle a note about a Deepgram result (passed on by app/api/webhooks/deepgram).
 *
 * The result itself was stored at the job's own key by the Supabase function
 * that receives it. This links it and hands it off to transcription/webhook
 * like any engine's result, or fails the job when there is none, with retries
 * of its own.
 *
 * A stored result is the job's whichever of its starts it came from: one job
 * can be started twice when the first start's answer is lost, with the same
 * file and options. A failure counts only for the exact request the job runs.
 */

import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { getTranscriptionResultPath } from "@/infra/supabase/storage-files";
import { hasTranscriptionResult, removeTranscriptionResult } from "@/infra/supabase/transcription-results.server";
import { engineFailureMessage, RESULT_TOO_LARGE_MESSAGE } from "@/core/transcription/errors";
import { readAttempt } from "@/lib/transcription/attempt.server";
import { failAttempt, notReady, storeEngineResult } from "@/lib/transcription/engine-results.server";
import type { DeepgramCallbackData } from "@/contracts/events";
import { deepgramCallbackTrigger } from "@/lib/inngest/events";
import { handOffEvent, recordUnfinishedCallback, RESULT_RETRIES } from "@/lib/inngest/engine-callback";

/** The job a note is about, with the request only when it is about a failure of that one. */
function attemptOf(data: DeepgramCallbackData) {
    const { transcriptId, jobId, userId } = data;
    return { transcriptId, jobId, userId, ...(data.outcome !== "stored" && { requestId: data.requestId }) };
}

/**
 * When retries run out. The job is left running: its result may be in Storage
 * even now, and only the timeout job (stale-jobs.ts) asks there before it fails
 * one. Exported for tests.
 */
export async function onDeepgramCallbackFailure({
    event,
    error,
}: {
    event: { data: { event: { data: DeepgramCallbackData } } };
    error: Error;
}): Promise<void> {
    const callback = attemptOf(event.data.event.data);
    const supabase = createAdminClient();
    const { state } = await readAttempt(supabase, callback);
    await recordUnfinishedCallback(supabase, "deepgram", callback, state, error);
}

export const handleDeepgramCallback = inngest.createFunction(
    {
        id: "handle-deepgram-callback",
        triggers: [{ event: deepgramCallbackTrigger }],
        retries: RESULT_RETRIES,
        // One callback per transcript at a time, like the result handler.
        concurrency: { limit: 1, key: "event.data.transcriptId" },
        onFailure: onDeepgramCallbackFailure,
    },
    async ({ event, step }) => {
        const data: DeepgramCallbackData = event.data;
        const { transcriptId, jobId, userId } = data;
        const resultKey = getTranscriptionResultPath(userId, transcriptId, jobId);

        /** One step, so that a retry looks at the job and in Storage again before it writes. */
        const settle = async (): Promise<{ state: string; requestId: string | null }> => {
            const supabase = createAdminClient();
            const attempt = await readAttempt(supabase, attemptOf(data));
            if (attempt.state !== "active") return { state: attempt.state, requestId: null };
            const { requestId } = attempt;
            const callback = { transcriptId, jobId, requestId, userId };
            // A result that is there wins over any word of a failure.
            if (data.outcome === "stored" || await hasTranscriptionResult(supabase, resultKey)) {
                return { state: await storeEngineResult({ supabase, callback, fetchBody: null }), requestId };
            }
            const told = data.outcome === "too_large"
                ? { message: RESULT_TOO_LARGE_MESSAGE, detail: "Deepgram's result is too large for Storage, compressed" }
                : {
                    message: engineFailureMessage("deepgram", data.reason),
                    detail: JSON.stringify({ err_code: data.code, err_msg: data.reason, request_id: data.requestId }),
                };
            return { state: await failAttempt({ supabase, callback, ...told }), requestId };
        };

        let settled = await step.run("settle", settle);
        if (settled.state === "not_ready") {
            // A short recording can be done a moment before its start is saved, and
            // Inngest waits half a minute to retry. A start whose answer was lost
            // is made again within minutes, which the retries outlast.
            await step.sleep("let-the-start-be-saved", "5s");
            settled = await step.run("settle-again", async () => {
                const later = await settle();
                if (later.state === "not_ready") throw notReady(attemptOf(data));
                return later;
            });
        }
        const { state, requestId } = settled;
        // Inngest records the send, so no later retry repeats it.
        if (state === "stored" && requestId) await step.sendEvent("hand-off", handOffEvent({ transcriptId, jobId, requestId }));

        if (state === "gone") {
            // The result can land after its transcript was deleted and its folder swept.
            await step.run("remove-orphaned-result", () =>
                removeTranscriptionResult(createAdminClient(), resultKey, "handleDeepgramCallback")
            );
            return { status: "forgotten", transcriptId, jobId };
        }
        if (state === "recorded") return { status: "error", transcriptId, jobId };
        if (state !== "stored" && state !== "done") {
            console.log(`[inngest] Deepgram callback for job ${jobId} changes nothing (${state})`);
            return { status: "stale", transcriptId, jobId };
        }
        return { status: "completed", transcriptId, jobId };
    }
);
