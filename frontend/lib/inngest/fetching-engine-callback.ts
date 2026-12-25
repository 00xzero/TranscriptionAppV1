/**
 * The callback handler of an engine whose callback carries only its job's id
 * and status (Soniox, AssemblyAI): the result is fetched here, stored and
 * linked, handed off to transcription/webhook, and only then deleted at the
 * engine, which otherwise keeps it for 30 days. Our own records are read
 * first, so a replayed or late callback fetches nothing. A failed attempt's
 * copy is kept at the engine: starting the transcript again uses it
 * (lib/transcription/reuse-result.server.ts).
 */

import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import type { Attempt } from "@/core/transcription/attempt";
import { engineFailureMessage } from "@/core/transcription/errors";
import { readAttempt } from "@/lib/transcription/attempt.server";
import { queueFailedAttemptsCopies } from "@/lib/transcription/engine-copies.server";
import { failAttempt, notReady, storeEngineResult, type FailOutcome, type StoreOutcome } from "@/lib/transcription/engine-results.server";
import { TRANSCRIPTION_ENGINE_BRANDS } from "@/contracts/transcription-options";
import type { FetchingEngineId } from "@/core/transcription/engines/types";
import { getFetchingEngine } from "@/lib/transcription/engines.server";
import type { SonioxCallbackData } from "@/contracts/events";
import { assemblyaiCallbackTrigger, sonioxCallbackTrigger } from "@/lib/inngest/events";
import { handOffEvent, onEngineCallbackFailure, RESULT_RETRIES } from "@/lib/inngest/engine-callback";

/** What a fetching engine's callback carries; the same for every such engine. */
export type FetchingEngineCallbackData = SonioxCallbackData;

/** What the shared handler needs beside the engine's own contract. */
export interface FetchingEngineCallback {
    engine: FetchingEngineId;
    /** The Inngest function's id; fixed once deployed, like its step ids. */
    functionId: string;
    trigger: typeof sonioxCallbackTrigger | typeof assemblyaiCallbackTrigger;
    /** The cleanup step's id, named for the engine. */
    forgetStepId: string;
    /** Why the engine says the job failed, and its own record of the failure. */
    fetchFailure(requestId: string): Promise<{ reason: string | null; detail: string }>;
}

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
export function onFetchingEngineCallbackFailure(engine: FetchingEngineId) {
    return async ({
        event,
        error,
    }: {
        event: { data: { event: { data: FetchingEngineCallbackData } } };
        error: Error;
    }): Promise<void> => {
        const { transcriptId, jobId, requestId } = event.data.event.data;
        await onEngineCallbackFailure(engine, { transcriptId, jobId, requestId }, error);
    };
}

export function createFetchingEngineCallback(source: FetchingEngineCallback) {
    const { engine } = source;
    const { fetchResult, forget } = getFetchingEngine(engine);
    const brand = TRANSCRIPTION_ENGINE_BRANDS[engine];

    return inngest.createFunction(
        {
            id: source.functionId,
            triggers: [{ event: source.trigger }],
            retries: RESULT_RETRIES,
            // One callback per transcript at a time, like the result handler.
            concurrency: { limit: 1, key: "event.data.transcriptId" },
            onFailure: onFetchingEngineCallbackFailure(engine),
        },
        async ({ event, step }) => {
            const { transcriptId, jobId, requestId, status } = event.data as FetchingEngineCallbackData;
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
                    const { reason, detail } = await source.fetchFailure(requestId);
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

            if (!FORGET_WHEN.has(state)) {
                console.log(`[inngest] ${brand} callback ${requestId} for job ${jobId} changes nothing (${state}); keeping ${brand}'s copy`);
                return { status: "stale", transcriptId, jobId };
            }

            await step.run(source.forgetStepId, () => forget(requestId));
            // A result was paid for again, so the earlier ones are of no use either.
            if (state === "stored") {
                await step.run("queue-earlier-copies", () => queueFailedAttemptsCopies(createAdminClient(), engine, transcriptId));
            }

            return { status: FORGOTTEN_STATUS[state] ?? status, transcriptId, jobId };
        }
    );
}
