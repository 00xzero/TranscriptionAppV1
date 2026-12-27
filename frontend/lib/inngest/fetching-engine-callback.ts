/**
 * The callback handler of every engine whose callback only says a job has ended
 * (each FetchingEngine in lib/transcription/engines.server.ts): the result is fetched here, stored and
 * linked, handed off to transcription/webhook, and only then deleted at the
 * engine, which otherwise keeps it (Soniox and AssemblyAI for 30 days,
 * ElevenLabs with no stated end). Our own records are read
 * first, so a replayed or late callback fetches nothing. A failed attempt's
 * copy is kept at the engine: starting the transcript again uses it
 * (lib/transcription/reuse-result.server.ts).
 */

import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { EngineJobMissingError } from "@/infra/engine-errors";
import type { Attempt } from "@/core/transcription/attempt";
import { engineFailureMessage } from "@/core/transcription/errors";
import { readAttempt } from "@/lib/transcription/attempt.server";
import { queueEngineCopy, queueFailedAttemptsCopies } from "@/lib/transcription/engine-copies.server";
import { failAttempt, notReady, storeEngineResult, type FailOutcome, type StoreOutcome } from "@/lib/transcription/engine-results.server";
import { TRANSCRIPTION_ENGINE_BRANDS } from "@/contracts/transcription-options";
import type { FetchingEngine } from "@/core/transcription/engines/types";
import type { FetchingEngineCallbackData } from "@/contracts/events";
import { fetchingEngineCallbackTrigger } from "@/lib/inngest/events";
import { handOffEvent, onEngineCallbackFailure, RESULT_RETRIES } from "@/lib/inngest/engine-callback";

/**
 * When the engine's copy can go: ours is linked and handed off, the job is
 * finished or the failure the engine itself reported is recorded, the
 * transcript is gone, or the start was an orphan. In every other state it may
 * be the only copy.
 */
const FORGET_WHEN: ReadonlySet<string> = new Set(["stored", "linked", "recorded", "done", "gone", "orphaned"]);

/** What the run reports when it only cleaned up. */
const FORGOTTEN_STATUS: Record<string, string> = { gone: "forgotten", orphaned: "stale" };

/**
 * When retries run out. The engine's copy is never deleted here: it may be the
 * only one, for the next start to use. One we need no more is queued instead.
 */
export function onFetchingEngineCallbackFailure({ id: engine, keepsFailedJobs }: Pick<FetchingEngine, "id" | "keepsFailedJobs">) {
    return async ({
        event,
        error,
    }: {
        event: { data: { event: { data: FetchingEngineCallbackData } } };
        error: Error;
    }): Promise<void> => {
        const { transcriptId, jobId, requestId, status } = event.data.event.data;
        const held = status === "completed" ? "result" : keepsFailedJobs ? "failed job" : "nothing";
        await onEngineCallbackFailure(engine, { transcriptId, jobId, requestId }, error, held);
    };
}

/**
 * An engine's own handler. Its function, event and step ids come from the
 * engine's name and are fixed: changing one lets a run caught mid-deploy
 * repeat it.
 */
export function createFetchingEngineCallback(source: FetchingEngine) {
    const { id: engine, fetchResult, fetchFailure, forget, keepsFailedJobs } = source;
    const brand = TRANSCRIPTION_ENGINE_BRANDS[engine];

    return inngest.createFunction(
        {
            id: `handle-${engine}-callback`,
            triggers: [{ event: fetchingEngineCallbackTrigger(engine) }],
            retries: RESULT_RETRIES,
            // One callback per transcript at a time, like the result handler.
            concurrency: { limit: 1, key: "event.data.transcriptId" },
            onFailure: onFetchingEngineCallbackFailure(source),
        },
        async ({ event, step }) => {
            const { transcriptId, jobId, requestId, status, reason: told } = event.data as FetchingEngineCallbackData;
            const callback = { transcriptId, jobId, requestId };

            const checked = await step.run("check", async () => {
                const { state } = await readAttempt(createAdminClient(), callback);
                if (state === "not_ready") throw notReady(callback);
                return { state };
            });

            let state: Exclude<Attempt["state"], "not_ready"> | StoreOutcome | FailOutcome = checked.state;
            if (state === "active" && status === "completed") {
                // Our copy is stored and linked before anything else; a retry
                // that finds it linked does not fetch from the engine again.
                ({ state } = await step.run("store-result", async () => ({
                    state: await storeEngineResult({
                        supabase: createAdminClient(),
                        callback,
                        fetchBody: () => fetchResult(requestId),
                    }),
                })));
                // Inngest records the send, so no later retry repeats it.
                if (state === "stored") await step.sendEvent("hand-off", handOffEvent(callback));
            } else if (state === "active") {
                ({ state } = await step.run("record-failure", async () => {
                    const { reason, detail } = await fetchFailure(requestId, told);
                    const outcome = await failAttempt({
                        supabase: createAdminClient(),
                        callback,
                        message: engineFailureMessage(engine, reason),
                        detail,
                    });
                    if (outcome === "not_ready") throw notReady(callback);
                    return { state: outcome };
                }));
            }

            // Failed here before, as when the answer to that write was lost or our
            // time limit came first. Failed there too, so it holds no result.
            const failedOnBothSides = state === "failed" && status === "error" && keepsFailedJobs;
            if (!FORGET_WHEN.has(state) && !failedOnBothSides) {
                console.log(`[inngest] ${brand} callback ${requestId} for job ${jobId} changes nothing (${state}); keeping ${brand}'s copy`);
                return { status: "stale", transcriptId, jobId };
            }

            const outcome = { status: FORGOTTEN_STATUS[state] ?? status, transcriptId, jobId };
            // Nothing to delete, and what the callback named is no id to delete by.
            if (status === "error" && !keepsFailedJobs) return outcome;

            // A result was paid for again, so the earlier ones are of no use either.
            // First, so they are queued even if this one's copy can't be deleted.
            if (state === "stored") {
                await step.run("queue-earlier-copies", () => queueFailedAttemptsCopies(createAdminClient(), engine, transcriptId));
            }
            await step.run(`forget-at-${engine}`, async () => {
                try {
                    await forget(requestId);
                } catch (error) {
                    if (!(error instanceof EngineJobMissingError)) throw error;
                    // It can't say whether the copy is gone, so it is looked for again later.
                    await queueEngineCopy(createAdminClient(), engine, requestId);
                }
            });
            return outcome;
        }
    );
}
