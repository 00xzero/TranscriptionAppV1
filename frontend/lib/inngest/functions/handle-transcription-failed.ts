/**
 * Handle transcription failure
 * Triggered when transcription fails for any reason.
 * Records what the person is told and, apart from it, the cause.
 */

import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { transitionJob } from "@/lib/transcription/transition";
import { causeToKeep } from "@/core/transcription/diagnosis";
import { TRANSCRIPTION_FAILED_MESSAGE } from "@/core/transcription/errors";
import { recordFailedEvent } from "@/lib/transcription/engine-results.server";
import { transcriptionFailedTrigger } from "@/lib/inngest/events";

export const handleTranscriptionFailed = inngest.createFunction(
    {
        id: "handle-transcription-failed",
        triggers: [{ event: transcriptionFailedTrigger }],
        retries: 3,
    },
    async ({ event, step }) => {
        const { transcriptId, jobId, error, errorType, message } = event.data;

        console.error(`[inngest] Transcription failed for transcript ${transcriptId} (${errorType}):`, error);

        const status = await step.run("update-error-status", async () => {
            const supabase = createAdminClient();
            const now = new Date().toISOString();

            // Coerce error to string for safe slicing
            const errorString = typeof error === "string" ? error : String(error);

            // Only the attempt named: a newer one may be running by now.
            const { data: job, error: jobError } = await supabase
                .from("jobs")
                .select("id")
                .eq("id", jobId)
                .eq("transcript_id", transcriptId)
                .maybeSingle();
            if (jobError) throw new Error(`Failed to read job ${jobId}: ${jobError.message}`);
            if (!job) {
                // Jobs go only with their transcript, so there is nobody to tell.
                await recordFailedEvent(supabase, {
                    event_name: "transcription/failed",
                    event_data: { transcriptId, jobId, errorType },
                    error_message: errorString,
                });
                return "missing" as const;
            }

            // Transition job to error (transcript status derived by trigger)
            const { outcome, error: transitionError } = await transitionJob({
                supabase,
                jobId,
                to: "error",
                extraJobFields: {
                    finished_at: now,
                    error_message: message ?? TRANSCRIPTION_FAILED_MESSAGE,
                    error_type: errorType,
                    error_detail: causeToKeep(errorString),
                },
                metadata: { error_type: errorType },
                context: "handleTranscriptionFailed",
            });

            if (outcome === "noop") {
                console.log(`[inngest] Job ${jobId} already in error state (idempotent replay)`);
            } else if (outcome === "invalid" || outcome === "conflict") {
                throw new Error(
                    `Failed to transition job ${jobId} to error: ${transitionError || outcome}`
                );
            }

            console.log(`[inngest] Transcript ${transcriptId} marked as error: ${errorType}`);
            return "error" as const;
        });

        return {
            status,
            transcriptId,
            jobId,
            error,
            errorType,
        };
    }
);
