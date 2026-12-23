/**
 * Detect stuck transcription jobs. Runs on a schedule: a job past the timeout
 * is carried on if its result can still be had (lib/inngest/stale-jobs.ts), and
 * failed otherwise.
 */

import { cron } from "inngest";
import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { failAttempt } from "@/lib/transcription/engine-results.server";
import { transitionJob } from "@/lib/transcription/transition";
import { TIMED_OUT_MESSAGE } from "@/core/transcription/errors";
import { TRANSCRIPTION_TIMEOUT_MS } from "@/lib/inngest/job-checks";
import { decideStaleJobs, recoveryEvent, type StaleJob } from "@/lib/inngest/stale-jobs";

const STALE_JOB_COLUMNS =
    "id, transcript_id, status, created_at, started_at, inngest_event_id, result_object_key, transcripts(engine)";

export const handleTranscriptionTimeouts = inngest.createFunction(
    {
        id: "handle-transcription-timeouts",
        triggers: [cron("*/10 * * * *")],
        concurrency: {
            limit: 1,
            key: '"transcription-timeouts"',
        },
    },
    async ({ step }) => {
        const timeoutMs = TRANSCRIPTION_TIMEOUT_MS;
        const timeoutMinutes = timeoutMs / 60_000;
        const now = Date.now();
        const cutoffIso = new Date(now - timeoutMs).toISOString();

        const staleJobs = await step.run("find-stale-jobs", async (): Promise<StaleJob[]> => {
            const supabase = createAdminClient();
            const { data: processingJobs, error: processingError } = await supabase
                .from("jobs")
                .select(STALE_JOB_COLUMNS)
                .eq("type", "transcription")
                .eq("status", "processing")
                .lt("started_at", cutoffIso);

            if (processingError) {
                throw new Error(`Failed to load processing jobs for timeout check: ${processingError.message}`);
            }

            const { data: processingNoStartJobs, error: processingNoStartError } = await supabase
                .from("jobs")
                .select(STALE_JOB_COLUMNS)
                .eq("type", "transcription")
                .eq("status", "processing")
                .is("started_at", null)
                .lt("created_at", cutoffIso);

            if (processingNoStartError) {
                throw new Error(`Failed to load processing jobs without start time: ${processingNoStartError.message}`);
            }

            const { data: queuedJobs, error: queuedError } = await supabase
                .from("jobs")
                .select(STALE_JOB_COLUMNS)
                .eq("type", "transcription")
                .eq("status", "queued")
                .lt("created_at", cutoffIso);

            if (queuedError) {
                throw new Error(`Failed to load queued jobs for timeout check: ${queuedError.message}`);
            }

            return [
                ...(processingJobs || []),
                ...(processingNoStartJobs || []),
                ...(queuedJobs || []),
            ];
        });

        if (staleJobs.length === 0) {
            return { timedOutJobs: 0, recoveredJobs: 0, timeoutMinutes };
        }

        const decisions = await step.run("decide-stale-jobs", () => decideStaleJobs(staleJobs));
        const decisionOf = new Map(decisions.map(({ id, decision }) => [id, decision]));
        const events = staleJobs.flatMap((job) => {
            const event = recoveryEvent(job, decisionOf.get(job.id)!);
            return event ? [event] : [];
        });
        if (events.length > 0) {
            console.warn(`[inngest] Timeout: carrying on ${events.length} job(s) whose result was never processed`);
            await step.sendEvent("recover-stale-jobs", events);
        }

        const timedOut = staleJobs.filter((job) => decisionOf.get(job.id)?.action === "fail");
        if (timedOut.length === 0) {
            return { timedOutJobs: 0, recoveredJobs: events.length, timeoutMinutes };
        }

        await step.run("mark-stale-jobs", async () => {
            const supabase = createAdminClient();
            const finishedAt = new Date().toISOString();
            const failures: { id: string; message: string }[] = [];

            for (const job of timedOut) {
                try {
                    // The decision is a moment old: a job with a request is
                    // failed only if no result has been linked since.
                    if (job.status === "processing" && job.inngest_event_id) {
                        const outcome = await failAttempt({
                            supabase,
                            callback: { transcriptId: job.transcript_id, jobId: job.id, requestId: job.inngest_event_id },
                            message: TIMED_OUT_MESSAGE,
                            detail: "timeout",
                        });
                        if (outcome !== "recorded") console.log(`[inngest] Timeout: job ${job.id} moved on (${outcome}), skipping`);
                        continue;
                    }

                    // Transition via RPC (transcript status derived by trigger)
                    const { outcome, error: transitionError } = await transitionJob({
                        supabase,
                        jobId: job.id,
                        to: "error",
                        extraJobFields: {
                            finished_at: finishedAt,
                            error_message: TIMED_OUT_MESSAGE,
                            error_type: "transcription_error",
                            error_detail: "timeout",
                        },
                        metadata: { timeout_minutes: timeoutMinutes },
                        context: "handleTranscriptionTimeouts",
                    });

                    if (outcome === "noop" || outcome === "conflict") {
                        // Job was already handled by another process
                        console.log(`[inngest] Timeout: job ${job.id} already transitioned (${outcome}), skipping`);
                        continue;
                    }

                    if (outcome === "invalid") {
                        throw new Error(`Failed to timeout job ${job.id}: ${transitionError || "invalid transition"}`);
                    }
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    failures.push({ id: job.id, message });
                }
            }

            if (failures.length > 0) {
                const summary = failures
                    .map((failure) => `${failure.id}: ${failure.message}`)
                    .join("; ");
                throw new Error(`Failed to mark ${failures.length} job(s) as timed out: ${summary}`);
            }
        });

        return { timedOutJobs: timedOut.length, recoveredJobs: events.length, timeoutMinutes };
    }
);
