/**
 * Detect stuck transcription jobs. Runs on a schedule: engines are asked early
 * about callbacks that were lost, and a job past the timeout is carried on if its
 * result can still be had (lib/inngest/stale-jobs.ts), and failed otherwise.
 */

import { cron } from "inngest";
import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { failAttempt, failUnstartedJob } from "@/lib/transcription/engine-results.server";
import { TIMED_OUT_MESSAGE } from "@/core/transcription/errors";
import { ASK_ENGINE_AFTER_MS, TRANSCRIPTION_TIMEOUT_MS } from "@/lib/inngest/job-checks";
import { decideStaleJobs, recoveryEvent, type StaleJob } from "@/lib/inngest/stale-jobs";

const STALE_JOB_COLUMNS =
    "id, transcript_id, status, created_at, started_at, engine_request_id, result_object_key, transcripts(engine, user_id)";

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
                .eq("status", "processing")
                .lt("started_at", new Date(now - ASK_ENGINE_AFTER_MS).toISOString())
                // Those past the timeout first, should there be no time to ask about all.
                .order("started_at");

            if (processingError) {
                throw new Error(`Failed to load processing jobs for timeout check: ${processingError.message}`);
            }

            const { data: processingNoStartJobs, error: processingNoStartError } = await supabase
                .from("jobs")
                .select(STALE_JOB_COLUMNS)
                .eq("status", "processing")
                .is("started_at", null)
                .lt("created_at", cutoffIso);

            if (processingNoStartError) {
                throw new Error(`Failed to load processing jobs without start time: ${processingNoStartError.message}`);
            }

            const { data: queuedJobs, error: queuedError } = await supabase
                .from("jobs")
                .select(STALE_JOB_COLUMNS)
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

        const timedOutJobs = await step.run("mark-stale-jobs", async () => {
            const supabase = createAdminClient();
            const failures: { id: string; message: string }[] = [];
            let written = 0;

            for (const job of timedOut) {
                try {
                    // The decision is a moment old: each write fails the job
                    // only if it has not started, or got its result, since.
                    const decision = decisionOf.get(job.id);
                    const message = (decision?.action === "fail" && decision.message) || TIMED_OUT_MESSAGE;
                    const told = { supabase, message, detail: "timeout" };
                    const failed = job.status === "processing" && job.engine_request_id
                        ? await failAttempt({
                            ...told,
                            callback: { transcriptId: job.transcript_id, jobId: job.id, requestId: job.engine_request_id },
                        }) === "recorded"
                        : await failUnstartedJob({ ...told, jobId: job.id, status: job.status });
                    if (failed) written++;
                    else console.log(`[inngest] Timeout: job ${job.id} has moved on, skipping`);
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
            return written;
        });

        return { timedOutJobs, recoveredJobs: events.length, timeoutMinutes };
    }
);
