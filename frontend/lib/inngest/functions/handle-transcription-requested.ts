/**
 * Handle transcription request
 * Triggered when user starts a new transcription job.
 * Starts the job with the transcript's engine and stores its request_id, or,
 * when an earlier attempt already has a result, runs the job on that.
 *
 * On failure (e.g., the engine's API rejects it), emits transcription/failed
 * so job/transcript status is updated and users see the error.
 */

import { NonRetriableError } from "inngest";
import { inngest, sendInngestEvent } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { transitionJob } from "@/lib/transcription/transition";
import { classifyStartError } from "@/core/transcription/errors";
import { getMediaUrlForEngine } from "@/infra/supabase/storage";
import { transcriptionRequestedTrigger } from "@/lib/inngest/events";
import { jobQueued } from "@/lib/inngest/job-checks";
import { ownedSourceKey, readSourceRow } from "@/lib/media/source-row";
import { readPositiveIntEnv } from "@/lib/env";
import { resolveTranscriptionOptions } from "@/contracts/transcription-options";
import { isReusedRequest } from "@/core/transcription/attempt";
import { handOffEvent } from "@/lib/inngest/engine-callback";
import { readAttempt } from "@/lib/transcription/attempt.server";
import { queueEngineCopy } from "@/lib/transcription/engine-copies.server";
import { storeEngineResult } from "@/lib/transcription/engine-results.server";
import { getEngine } from "@/lib/transcription/engines.server";
import { removeResultOfDeletedTranscript, reuseEarlierResult } from "@/lib/transcription/reuse-result.server";
import { writeTranscriptionFailureFallback } from "./_shared";

// Configurable concurrency limit for engine API calls
const DEEPGRAM_CONCURRENCY = readPositiveIntEnv("DEEPGRAM_CONCURRENCY_LIMIT", 5);

/**
 * The last attempt that may start the engine, counted from 0. A start whose
 * answer was lost may still be running, and paid for, so it gets fewer tries
 * than looking for an earlier result.
 */
const LAST_START_ATTEMPT = 2;

export const handleTranscriptionRequested = inngest.createFunction(
    {
        id: "handle-transcription-requested",
        triggers: [{ event: transcriptionRequestedTrigger }],
        concurrency: {
            scope: "account",
            // One queue for every engine, named for the first one. It limits
            // only the short start call, so sharing costs little, and a fixed
            // key needs nothing from the event (the scheduler reads this
            // expression, not resolveTranscriptionOptions).
            key: '"deepgram"',
            limit: DEEPGRAM_CONCURRENCY,
        },
        retries: 4,
        onFailure: async ({ event, error }) => {
            // When retries are exhausted, emit failure event
            const originalEvent = event.data.event;
            const { transcriptId, jobId } = originalEvent.data;
            const errorMessage = error.message || String(error);

            console.error(`[inngest] Transcription request failed for transcript ${transcriptId}:`, errorMessage);

            // Classify error to detect keyterm issues
            const classified = classifyStartError(errorMessage, {
                engine: resolveTranscriptionOptions(originalEvent.data.transcriptionOptions).engine,
                keyTermsSent: (originalEvent.data.keyTerms?.length ?? 0) > 0,
            });

            // Emit transcription/failed to update job/transcript status
            try {
                await sendInngestEvent({
                    name: "transcription/failed",
                    data: {
                        transcriptId,
                        jobId,
                        error: errorMessage,
                        errorType: classified.type,
                        message: classified.message,
                    },
                });
            } catch (sendError) {
                console.error("[inngest] Failed to emit transcription/failed:", sendError);
                // Fallback: write error directly so the UI can surface it
                await writeTranscriptionFailureFallback({
                    jobId,
                    error: {
                        error_message: classified.message,
                        error_type: classified.type,
                        error_detail: errorMessage.slice(0, 500),
                    },
                    context: "onFailure",
                });
            }
        },
    },
    async ({ event, step, attempt }) => {
        const { transcriptId, jobId, userId, keyTerms } = event.data;
        const transcription = resolveTranscriptionOptions(event.data.transcriptionOptions);
        const { engine } = transcription;

        console.log(`[inngest] Transcription requested for transcript: ${transcriptId}`);

        // Step 1: Start the engine's job, for the file the row points at now
        // (preparation may have replaced the upload), and only while this job
        // is still the transcript's waiting job. The step keeps the id it had
        // when Deepgram was the only engine: a new id would let a run caught
        // mid-deploy start the engine twice.
        const result = await step.run("call-deepgram-async", async () => {
            const supabase = createAdminClient();
            const stillQueued = async () => {
                if (await jobQueued(supabase, { transcriptId, jobId })) return true;
                await removeResultOfDeletedTranscript(supabase, { userId, transcriptId, jobId });
                return false;
            };
            if (!(await stillQueued())) return { skipped: true as const };
            // The same check media preparation makes: only this user's own
            // file, inside the transcript's folder, goes to the engine.
            const row = await readSourceRow(supabase, transcriptId);
            const sourceKey = row && ownedSourceKey(row, { transcriptId, userId });
            if (!sourceKey) {
                throw new Error(`Transcript ${transcriptId} has no media of its own`);
            }
            const reusedId = await reuseEarlierResult(supabase, { engine, userId, transcriptId, jobId });
            if (reusedId) {
                if (!(await stillQueued())) return { skipped: true as const };
                return { skipped: false as const, requestId: reusedId };
            }
            const mediaUrlResult = await getMediaUrlForEngine(supabase, sourceKey);
            if (mediaUrlResult.error || !mediaUrlResult.url) {
                throw new Error(mediaUrlResult.error ?? "Failed to generate media URL");
            }
            // Asked again: looking for an earlier result can take minutes.
            if (!(await stillQueued())) return { skipped: true as const };
            if (attempt > LAST_START_ATTEMPT) {
                throw new NonRetriableError(`Not starting ${engine} again for job ${jobId} on attempt ${attempt}`);
            }
            const response = await getEngine(engine).start({
                mediaUrl: mediaUrlResult.url,
                transcriptId,
                jobId,
                userId,
                keyTerms,
                options: transcription,
            });

            if (response.requestId === null) {
                if (attempt >= LAST_START_ATTEMPT) throw new NonRetriableError(response.error);
                throw new Error(response.error);
            }

            return { skipped: false as const, requestId: response.requestId };
        });

        if (result.skipped) {
            console.log(`[inngest] Job ${jobId} is no longer queued; not starting ${engine}`);
            return { status: "skipped", transcriptId, jobId };
        }

        // Step 2: Transition job to processing (transcript status derived by trigger)
        const callback = { transcriptId, jobId, requestId: result.requestId };
        const updated = await step.run("update-job-status", async () => {
            const supabase = createAdminClient();

            const { outcome, error: transitionError } = await transitionJob({
                supabase,
                jobId,
                to: "processing",
                extraJobFields: {
                    engine_request_id: result.requestId,
                    started_at: new Date().toISOString(),
                },
                context: "handleTranscriptionRequested",
            });

            if (outcome === "noop" || outcome === "invalid" || outcome === "conflict") {
                // The job may be gone, or run another request: then nothing
                // will ever read this one, and its callback may never come.
                const { state } = await readAttempt(supabase, callback);
                if (state === "gone" || state === "orphaned") {
                    await removeResultOfDeletedTranscript(supabase, { userId, transcriptId, jobId });
                    await queueEngineCopy(supabase, engine, result.requestId);
                    return { stopped: true as const };
                }
                // It carries this request, so an earlier write was saved
                // although its answer was lost.
                if (state === "active" || state === "done" || state === "failed") {
                    console.log(`[inngest] Job ${jobId} already has request ${result.requestId} (${state})`);
                    return;
                }
                throw new Error(`Failed to transition job ${jobId} to processing: ${transitionError || outcome}`);
            }

            console.log(`[inngest] Job ${jobId} updated with request_id: ${result.requestId}`);
        });

        if (updated?.stopped) {
            console.log(`[inngest] Job ${jobId} no longer runs request ${result.requestId}`);
            return { status: "skipped", transcriptId, jobId };
        }

        // Step 3: A reused result is at the job's key already, so what an
        // engine's callback would do is done here.
        if (isReusedRequest(result.requestId)) {
            const { state } = await step.run("link-reused-result", async () => {
                const supabase = createAdminClient();
                const state = await storeEngineResult({ supabase, callback, fetchBody: null });
                if (state === "gone") await removeResultOfDeletedTranscript(supabase, { userId, transcriptId, jobId });
                return { state };
            });
            if (state === "stored") {
                try {
                    await step.sendEvent("hand-off-reused-result", handOffEvent(callback));
                } catch (error) {
                    // The result is linked, so the job must not fail: the
                    // timeout job hands it on (stale-jobs.ts).
                    console.error(`[inngest] Could not hand on the reused result of job ${jobId}:`, error);
                }
            }
        }

        return {
            status: "processing",
            transcriptId,
            jobId,
            requestId: result.requestId,
        };
    }
);
