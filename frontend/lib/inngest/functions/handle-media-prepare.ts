/**
 * Handle media preparation
 * Triggered by the start route before transcription. Probes the upload once,
 * then keeps it, copies the sound out of a video, or repacks oversized sound
 * (core/media/prepare-policy.ts). The prepared file replaces the original.
 * Then it asks for the transcription and the waveform.
 *
 * Preparation never blocks a transcript: when probing or converting fails, the
 * workflow goes on with whichever file the row points at. Every job and row check runs
 * inside a step, so a replay after the engine has moved the job on does not stop
 * the waveform steps.
 */

import { inngest, sendInngestEvent } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { jobQueued } from "@/lib/inngest/job-checks";
import { readPositiveIntEnv } from "@/lib/env";
import { mediaPrepareRequestedTrigger } from "@/lib/inngest/events";
import { waveformRequestedEvent } from "@/lib/inngest/waveform-event";
import {
    claimWaveform,
    convertAndUpload,
    decide,
    type DecideResult,
    linkPrepared,
    loadSource,
    type LoadSourceResult,
    preparedObjectKey,
    removeOriginal,
    settleUnlinked,
} from "@/lib/media/prepare-steps";
import { resolveTranscriptionOptions } from "@/contracts/transcription-options";
import { START_FAILED_MESSAGE } from "@/core/transcription/errors";
import { capabilitiesOf, engineFormatRefusal, engineLengthRefusal } from "@/core/transcription/engines/capabilities";
import { writeTranscriptionFailureFallback } from "./_shared";

const MEDIA_PREPARE_CONCURRENCY = readPositiveIntEnv("MEDIA_PREPARE_CONCURRENCY", 2);

export const handleMediaPrepare = inngest.createFunction(
    {
        id: "handle-media-prepare",
        triggers: [{ event: mediaPrepareRequestedTrigger }],
        // A 24-hour safeguard against a second run for the same job; the row
        // and job checks in every step are the lasting protection.
        idempotency: "event.data.jobId",
        concurrency: [
            { limit: 1, key: "event.data.transcriptId" },
            { limit: MEDIA_PREPARE_CONCURRENCY },
        ],
        retries: 2,
        onFailure: async ({ event, error }) => {
            const { transcriptId, jobId } = event.data.event.data;
            const errorMessage = error.message || String(error);
            console.error(`[inngest] Media preparation failed for transcript ${transcriptId}:`, errorMessage);
            try {
                await sendInngestEvent({
                    name: "transcription/failed",
                    data: { transcriptId, jobId, error: errorMessage, errorType: "transcription_error", message: START_FAILED_MESSAGE },
                });
            } catch (sendError) {
                console.error("[inngest] Failed to emit transcription/failed:", sendError);
                await writeTranscriptionFailureFallback({
                    jobId,
                    error: {
                        error_message: START_FAILED_MESSAGE,
                        error_type: "transcription_error",
                        error_detail: errorMessage.slice(0, 500),
                    },
                    context: "handleMediaPrepare/onFailure",
                });
            }
        },
    },
    async ({ event, step }) => {
        const { transcriptId, jobId, userId, keyTerms, transcriptionOptions } = event.data;
        const ids = { transcriptId, jobId };

        // Fail the job now through the usual error path rather than leave it
        // queued for the timeout reaper. The person is told `message`.
        const failJob = async (reason: "superseded" | "invalid_source" | "too_long" | "unreadable_format", error: string, message = START_FAILED_MESSAGE) => {
            await step.sendEvent(`fail-${reason}`, {
                name: "transcription/failed",
                id: `media-prepare-${reason}:${jobId}`,
                data: { transcriptId, jobId, error, errorType: "transcription_error", message },
            });
            return { status: "stopped", reason } as const;
        };

        // The source check is what keeps another user's file away from
        // the engine, so it is never skipped: if the job and row can't be read,
        // this throws and onFailure fails the job (nothing could go on to
        // the engine without them anyway). A file that can't be probed only
        // means nothing is prepared.
        const source: LoadSourceResult = await step.run("load-source", () =>
            loadSource(createAdminClient(), { ...ids, userId })
        );
        if (!source.proceed) {
            console.log(`[inngest] Media preparation stopped for ${transcriptId}: ${source.reason}`);
            if (source.reason === "invalid_source") {
                return await failJob("invalid_source", "The transcript's media does not belong to this request");
            }
            return { status: "stopped", reason: source.reason };
        }
        let sourceKey: string | null = null;
        if (source.skip) {
            // already_used: an earlier job went on with this file, so its
            // waveform and result are of it. waited_too_long: the job waited in line long
            // enough already; it goes on to the engine as it is.
            console.log(`[inngest] Keeping ${transcriptId}'s upload as it is: ${source.skip}`);
        } else {
            sourceKey = source.sourceKey;
        }
        const preparedKey = preparedObjectKey(userId, transcriptId, jobId);

        // The transcript now holds a file this run did not prepare.
        const failSuperseded = () =>
            failJob("superseded", "The transcript's media changed while it was being prepared");

        // An upload kept as it is is still looked at when its engine has a
        // length limit or can't read every kind of file; only those facts are
        // used then, never the decision.
        const transcription = resolveTranscriptionOptions(transcriptionOptions);
        const { maxDurationSeconds, acceptedFormats } = capabilitiesOf(transcription);
        const probeKey = sourceKey ?? (maxDurationSeconds !== null || acceptedFormats ? source.sourceKey : null);

        let decided: DecideResult | null = null;
        if (probeKey !== null) {
            const key = probeKey;
            try {
                decided = await step.run("decide", () => decide(createAdminClient(), key));
                const { decision, probe } = decided;
                console.log(`[inngest] Media decision for ${transcriptId}: ${decision.action}${decision.action === "keep" ? ` (${decision.reason})` : ""}`);
                if (probe && probe.audioStreamCount > 1) {
                    console.log(`[inngest] ${transcriptId} has ${probe.audioStreamCount} sound tracks: ${probe.trackRule}, using ${probe.tracks.length}`);
                }
            } catch (err) {
                console.warn(`[inngest] Could not decide on ${transcriptId}'s media; keeping it:`, err instanceof Error ? err.message : err);
            }
        }

        // Outside the try above: a file too long for its engine is refused, not
        // mistaken for one that could not be probed. An unknown length goes on,
        // and the engine refuses it itself if it must.
        const upload = {
            durationSeconds: decided?.probe?.audioDurationSeconds ?? null,
            formatName: decided?.probe?.formatName ?? null,
        };
        const lengthRefusal = engineLengthRefusal(transcription, upload);
        if (lengthRefusal) {
            console.log(`[inngest] ${transcriptId} is too long for ${transcription.engine} (${upload.durationSeconds}s)`);
            return await failJob("too_long", lengthRefusal, lengthRefusal);
        }

        let preparedOutcome: "kept" | "prepared" | "fell_back" = "kept";
        if (sourceKey !== null && decided && decided.decision.action !== "keep" && decided.probe) {
            const decision = decided.decision;
            const probe = decided.probe;
            // Set when this run goes on without its prepared file: the row
            // decides which file the transcript keeps.
            let failure: string | null = null;
            let superseded = false;
            try {
                const converted = await step.run("convert-and-upload", () =>
                    convertAndUpload(createAdminClient(), { ...ids, sourceKey, preparedKey, probe, decision })
                );
                if (converted.outcome === "not_current") {
                    // An earlier attempt of the step may have uploaded the
                    // file: remove it unless the row points at it.
                    await step.run("reconcile-not-current", () =>
                        settleUnlinked(createAdminClient(), { transcriptId, sourceKey, preparedKey })
                    );
                    return { status: "stopped", reason: "job_not_current" };
                }
                if (converted.outcome === "rejected") {
                    // An earlier attempt of the step may have uploaded the
                    // file, so even a rejection is settled against the row.
                    failure = converted.reason;
                } else {
                    const linked = await step.run("link-prepared", () =>
                        linkPrepared(createAdminClient(), { ...ids, sourceKey, preparedKey })
                    );
                    if (linked.outcome === "superseded") {
                        superseded = true;
                    } else if (linked.outcome === "gone") {
                        return { status: "stopped", reason: "transcript_gone" };
                    } else if (linked.outcome === "not_current") {
                        return { status: "stopped", reason: "job_not_current" };
                    } else {
                        preparedOutcome = "prepared";
                        await step.run("remove-original", () =>
                            removeOriginal(createAdminClient(), { transcriptId, sourceKey, preparedKey })
                        );
                    }
                }
            } catch (err) {
                failure = err instanceof Error ? err.message : String(err);
            }

            if (superseded) return await failSuperseded();

            if (failure !== null) {
                // If the row can't be read this throws, and onFailure fails the job.
                const settled = await step.run("reconcile-after-failure", () =>
                    settleUnlinked(createAdminClient(), { transcriptId, sourceKey, preparedKey })
                );
                if (settled === "gone") return { status: "stopped", reason: "transcript_gone" };
                if (settled === "superseded") return await failSuperseded();
                if (settled === "prepared") {
                    // The swap landed but the original may still be stored:
                    // only one file is kept.
                    preparedOutcome = "prepared";
                    try {
                        await step.run("remove-original-after-failure", () =>
                            removeOriginal(createAdminClient(), { transcriptId, sourceKey, preparedKey })
                        );
                    } catch (cleanupError) {
                        console.error(`[inngest] Original cleanup failed for ${transcriptId} (${failure}); ${sourceKey} stays until the transcript is deleted:`, cleanupError);
                    }
                } else {
                    preparedOutcome = "fell_back";
                    console.warn(`[inngest] Media prepare failed for ${transcriptId} (${failure}), using original`);
                }
            }
        }

        // Only now is it known which file goes to the engine. A prepared one is
        // M4A, which every engine reads. An upload of a kind that couldn't be
        // told goes on, and the engine refuses it itself if it must.
        const formatRefusal = preparedOutcome === "prepared" ? null : engineFormatRefusal(transcription, upload);
        if (formatRefusal) {
            console.log(`[inngest] ${transcriptId}'s format is not one ${transcription.engine} reads (${upload.formatName})`);
            return await failJob("unreadable_format", formatRefusal, formatRefusal);
        }

        const authorized = await step.run("authorize-transcription", () =>
            jobQueued(createAdminClient(), ids)
        );
        if (!authorized) {
            return { status: "stopped", reason: "job_not_current" };
        }
        await step.sendEvent("request-transcription", {
            name: "transcription/requested",
            id: `transcription-requested:${jobId}`,
            data: { transcriptId, jobId, userId, keyTerms, transcriptionOptions },
        });

        // The waveform is a UI enhancement: nothing here fails the run. One
        // that could not be asked for stays pending, for retry-waveforms.
        try {
            const claim = await step.run("claim-waveform", () =>
                claimWaveform(createAdminClient(), ids)
            );
            if (claim.dispatch) {
                await step.sendEvent("request-waveform", waveformRequestedEvent({
                    transcriptId, userId, sourceObjectKey: claim.sourceObjectKey,
                }));
            }
        } catch (waveformError) {
            console.error(`[inngest] Waveform dispatch failed for ${transcriptId} (non-fatal):`, waveformError);
        }

        return { status: "requested", transcriptId, jobId, media: preparedOutcome };
    }
);
