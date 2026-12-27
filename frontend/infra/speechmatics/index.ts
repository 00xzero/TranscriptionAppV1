/**
 * Speechmatics batch transcription (https://docs.speechmatics.com/speech-to-text/batch),
 * on its EU servers.
 *
 * A job reads the audio from our signed URL and calls back with only its id and
 * how it ended, so the result is fetched once it is done. Speechmatics keeps
 * every job for 7 days unless it is deleted, so each one is deleted once its
 * result is safely ours.
 *
 * Asked about a job, or told to delete one, it repeats all we sent with it: our
 * callback secret and the link to the audio. So no such answer leaves this
 * file, and what it says of a failure goes through `safe` first.
 */

import {
    SpeechmaticsCreateResponseSchema,
    SpeechmaticsErrorSchema,
    SpeechmaticsJobSchema,
    SpeechmaticsTranscriptSchema,
    type SpeechmaticsJob,
} from "@/contracts/speechmatics";
import type { TranscriptionOptions } from "@/contracts/transcription-options";
import { withoutAddresses } from "@/core/transcription/diagnosis";
import { fillerWordsApply } from "@/core/transcription/engines/capabilities";
import type { EngineStartResult } from "@/core/transcription/engines/types";
import { engineAddress } from "@/infra/engine-address";
import { EngineJobMissingError } from "@/infra/engine-errors";
import { ENGINE_REQUEST_TIMEOUT_MS, ENGINE_RESULT_TIMEOUT_MS, ENGINE_STATUS_TIMEOUT_MS } from "@/infra/engine-timeouts";
import { getPublicBaseUrl } from "@/infra/public-url";

const SPEECHMATICS_API_URL = "https://eu1.asr.api.speechmatics.com/v2";
const SPEECHMATICS_MAIN_MODEL = "enhanced";

/** The header Speechmatics sends with each callback, carrying our secret. */
export const SPEECHMATICS_WEBHOOK_AUTH_HEADER = "Authorization";

/** The callback names the exact job attempt, so a late callback can't touch a newer one. */
export function getSpeechmaticsCallbackUrl({ transcriptId, jobId }: { transcriptId: string; jobId: string }): string {
    const base = getPublicBaseUrl();
    if (!base) {
        throw new Error("NEXT_PUBLIC_APP_URL or DEEPGRAM_CALLBACK_URL must be configured for Speechmatics webhooks");
    }
    const params = new URLSearchParams({ transcript_id: transcriptId, job_id: jobId });
    return `${base}/api/webhooks/speechmatics?${params.toString()}`;
}

/** The job Speechmatics is asked for. */
export function buildSpeechmaticsConfig(input: {
    mediaUrl: string;
    keyTerms?: string[];
    options: TranscriptionOptions;
    webhookUrl: string;
    webhookSecret: string;
}): Record<string, unknown> {
    const { mediaUrl, keyTerms, options, webhookUrl, webhookSecret } = input;
    return {
        type: "transcription",
        transcription_config: {
            language: options.language,
            model: options.model ?? SPEECHMATICS_MAIN_MODEL,
            diarization: options.detect_speakers ? "speaker" : "none",
            ...(keyTerms && keyTerms.length > 0 ? { additional_vocab: keyTerms.map((content) => ({ content })) } : {}),
            // "Um" and "uh". It keeps them unless told not to.
            ...(fillerWordsApply(options) && !options.keep_filler_words
                ? { transcript_filtering_config: { remove_disfluencies: true } }
                : {}),
        },
        fetch_data: { url: mediaUrl },
        notification_config: [{
            url: webhookUrl,
            // Nothing: left out, it sends the whole transcript.
            contents: [],
            auth_headers: [`${SPEECHMATICS_WEBHOOK_AUTH_HEADER}: Bearer ${webhookSecret}`],
        }],
    };
}

async function speechmaticsFetch(path: string, init: RequestInit = {}, timeoutMs = ENGINE_REQUEST_TIMEOUT_MS): Promise<Response> {
    const key = process.env.SPEECHMATICS_API_KEY;
    if (!key) throw new Error("SPEECHMATICS_API_KEY is not configured");
    return fetch(`${engineAddress("SPEECHMATICS_API_URL", SPEECHMATICS_API_URL)}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(timeoutMs),
    });
}

/** Its words without our callback secret or any address, which can be the signed link to the audio. */
function safe(text: string): string {
    const secret = process.env.SPEECHMATICS_WEBHOOK_SECRET;
    return withoutAddresses(secret ? text.replaceAll(secret, "(secret)") : text).slice(0, 500);
}

async function describeFailure(response: Response): Promise<string> {
    const { data } = SpeechmaticsErrorSchema.safeParse(await response.json().catch(() => null));
    const said = [data?.error, data?.detail].filter(Boolean).join(": ") || "no reason given";
    return `Speechmatics API error: ${response.status} - ${safe(said)}`;
}

/** 404 for a job it doesn't know, 410 for one it kept its 7 days. */
const isGone = ({ status }: Response) => status === 404 || status === 410;

/** Said in our own words: a parser's error quotes the answer it can't read. */
function unreadable(id: string): never {
    throw new Error(`Speechmatics' answer about job ${id} could not be read`);
}

/** Start a job. Its id, which the callback names again, becomes the job's request id. */
export async function startSpeechmaticsTranscription(input: {
    mediaUrl: string;
    transcriptId: string;
    jobId: string;
    keyTerms?: string[];
    options: TranscriptionOptions;
}): Promise<EngineStartResult> {
    const missing = ["SPEECHMATICS_API_KEY", "SPEECHMATICS_WEBHOOK_SECRET"].find((name) => !process.env[name]);
    if (missing) return { requestId: null, error: `${missing} is not configured` };

    try {
        const form = new FormData();
        form.append("config", JSON.stringify(buildSpeechmaticsConfig({
            ...input,
            webhookUrl: getSpeechmaticsCallbackUrl(input),
            webhookSecret: process.env.SPEECHMATICS_WEBHOOK_SECRET!,
        })));
        const response = await speechmaticsFetch("/jobs", { method: "POST", body: form });
        if (!response.ok) {
            const error = await describeFailure(response);
            console.error("[speechmatics]", error);
            return { requestId: null, error };
        }
        const created = SpeechmaticsCreateResponseSchema.safeParse(await response.json());
        if (!created.success) return { requestId: null, error: "Speechmatics response missing the job id" };
        console.log(`[speechmatics] Transcription started: ${created.data.id}`);
        return { requestId: created.data.id, error: null };
    } catch (error) {
        return { requestId: null, error: `Speechmatics request failed: ${error instanceof Error ? safe(error.message) : "unknown"}` };
    }
}

/**
 * How a job stands, and only that. `errors` says why it failed; `callbackErrors`
 * how its calls to us went wrong, which it lists among the same.
 */
export async function fetchSpeechmaticsJob(
    id: string,
    timeoutMs = ENGINE_STATUS_TIMEOUT_MS
): Promise<{ status: SpeechmaticsJob["status"]; errors: string[]; callbackErrors: string[] }> {
    const response = await speechmaticsFetch(`/jobs/${encodeURIComponent(id)}`, {}, timeoutMs);
    if (isGone(response)) throw new EngineJobMissingError(await describeFailure(response));
    if (!response.ok) throw new Error(await describeFailure(response));
    const { job } = SpeechmaticsJobSchema.safeParse(await response.json().catch(() => null)).data ?? unreadable(id);
    // It says the same again for each try.
    const messages = [...new Set((job.errors ?? []).map(({ message }) => safe(message)))];
    const aboutCallback = (message: string) => /notification/i.test(message);
    return {
        status: job.status,
        errors: messages.filter((message) => !aboutCallback(message)),
        callbackErrors: messages.filter(aboutCallback),
    };
}

/** A finished job's transcript, as Speechmatics sent it, for storing. This one repeats no secret. */
export async function fetchSpeechmaticsTranscript(id: string): Promise<unknown> {
    const response = await speechmaticsFetch(`/jobs/${encodeURIComponent(id)}/transcript?format=json-v2`, {}, ENGINE_RESULT_TIMEOUT_MS);
    if (isGone(response)) throw new EngineJobMissingError(await describeFailure(response));
    if (!response.ok) throw new Error(await describeFailure(response));
    const raw: unknown = await response.json().catch(() => null);
    return SpeechmaticsTranscriptSchema.safeParse(raw).success ? raw : unreadable(id);
}

/**
 * Delete the job with its audio and transcript, even while it runs. Now and
 * then Speechmatics says it did and still has the job, so it is asked again,
 * and this throws unless the job is gone.
 */
export async function deleteSpeechmaticsJob(id: string): Promise<void> {
    const response = await speechmaticsFetch(`/jobs/${encodeURIComponent(id)}?force=true`, { method: "DELETE" });
    if (isGone(response)) return;
    if (!response.ok) throw new Error(await describeFailure(response));
    try {
        const { status } = await fetchSpeechmaticsJob(id);
        if (status === "deleted" || status === "expired") return;
    } catch (error) {
        if (error instanceof EngineJobMissingError) return;
        throw error;
    }
    throw new Error(`Speechmatics still has job ${id} after deleting it`);
}
