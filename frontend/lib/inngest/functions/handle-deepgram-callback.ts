/**
 * Handle a Deepgram result (passed on by app/api/webhooks/deepgram).
 *
 * Deepgram sends the whole result in its callback, so the route stores it at
 * the job's own key and passes it on here; this links it and hands it off to
 * transcription/webhook like any engine's result, with retries of its own,
 * however long Deepgram's lasted.
 */

import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { getTranscriptionResultPath } from "@/infra/supabase/storage-files";
import { removeTranscriptionResult } from "@/infra/supabase/transcription-results.server";
import { readAttempt } from "@/lib/transcription/attempt.server";
import { notReady, storeEngineResult } from "@/lib/transcription/engine-results.server";
import type { DeepgramCallbackData } from "@/contracts/events";
import { deepgramCallbackTrigger } from "@/lib/inngest/events";
import { handOffEvent, onEngineCallbackFailure, RESULT_RETRIES } from "@/lib/inngest/engine-callback";

/** When retries run out: the job is failed only if nothing of the result is linked. Exported for tests. */
export async function onDeepgramCallbackFailure({
    event,
    error,
}: {
    event: { data: { event: { data: DeepgramCallbackData } } };
    error: Error;
}): Promise<void> {
    const { transcriptId, jobId, requestId, userId } = event.data.event.data;
    await onEngineCallbackFailure("deepgram", { transcriptId, jobId, requestId, userId }, error);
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
        const { transcriptId, jobId, requestId, userId } = event.data;
        const callback = { transcriptId, jobId, requestId, userId };

        let { state } = await step.run("check", async (): Promise<{ state: string }> => {
            const attempt = await readAttempt(createAdminClient(), callback);
            if (attempt.state === "not_ready") throw notReady(callback);
            return { state: attempt.state };
        });

        if (state === "active") {
            // The route stored the result at the job's own key: it is only linked here.
            ({ state } = await step.run("store-result", async () => ({
                state: await storeEngineResult({ supabase: createAdminClient(), callback, fetchBody: null }),
            })));
            // Inngest records the send, so no later retry repeats it.
            if (state === "stored") await step.sendEvent("hand-off", handOffEvent(callback));
        }

        if (state === "gone") {
            // The route checks this after its upload too; this catches a delete
            // that landed after that check and before the delete route's sweep.
            await step.run("remove-orphaned-result", () =>
                removeTranscriptionResult(
                    createAdminClient(),
                    getTranscriptionResultPath(userId, transcriptId, jobId),
                    "handleDeepgramCallback"
                )
            );
            return { status: "forgotten", transcriptId, jobId };
        }
        if (state !== "stored" && state !== "done") {
            console.log(`[inngest] Deepgram callback ${requestId} for job ${jobId} changes nothing (${state})`);
            return { status: "stale", transcriptId, jobId };
        }
        return { status: "completed", transcriptId, jobId };
    }
);
