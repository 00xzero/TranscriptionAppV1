/**
 * ElevenLabs speech to text (https://elevenlabs.io/docs/api-reference/speech-to-text),
 * on its servers in the US: the EU ones are for its largest customers only.
 *
 * A transcript reads the audio from our signed URL. Its callback goes to the
 * webhook set up in the ElevenLabs account, not to an address sent with the
 * job, and brings the whole transcript; ours only reads whose it is, and the
 * result is fetched like any other engine's. ElevenLabs keeps every transcript
 * until it is deleted, so each one is deleted once its result is safely ours.
 */

import { createHmac, timingSafeEqual } from "crypto";
import {
    ElevenLabsCreateResponseSchema,
    ElevenLabsTranscriptSchema,
    type ElevenLabsTranscript,
} from "@/contracts/elevenlabs";
import type { TranscriptionOptions } from "@/contracts/transcription-options";
import { withoutAddresses } from "@/core/transcription/diagnosis";
import type { EngineStartResult } from "@/core/transcription/engines/types";
import { storedFillerWords } from "@/core/transcription/engines/capabilities";
import { engineAddress } from "@/infra/engine-address";
import { EngineJobMissingError } from "@/infra/engine-errors";
import { ENGINE_REQUEST_TIMEOUT_MS, ENGINE_RESULT_TIMEOUT_MS, ENGINE_STATUS_TIMEOUT_MS } from "@/infra/engine-timeouts";

const ELEVENLABS_API_URL = "https://api.elevenlabs.io/v1";
const ELEVENLABS_MODEL = "scribe_v3";

/** The form ElevenLabs is sent for a job. */
export function buildElevenLabsRequest(input: {
    mediaUrl: string;
    transcriptId: string;
    jobId: string;
    keyTerms?: string[];
    options: TranscriptionOptions;
    webhookId: string;
}): FormData {
    const { mediaUrl, transcriptId, jobId, keyTerms, options, webhookId } = input;
    const form = new FormData();
    form.append("model_id", ELEVENLABS_MODEL);
    form.append("source_url", mediaUrl);
    form.append("timestamps_granularity", "word");
    form.append("diarize", String(options.detect_speakers));
    form.append("tag_audio_events", "false");
    // Leaves out "um" and "uh", and false starts too.
    form.append("no_verbatim", String(!storedFillerWords(options)));
    // Mixed languages: with none named, it follows what it hears.
    if (options.language !== "multi") form.append("language_code", options.language);
    for (const term of keyTerms ?? []) form.append("keyterms", term);
    form.append("webhook", "true");
    // Without it, ElevenLabs sends the transcript to every webhook in the account.
    form.append("webhook_id", webhookId);
    form.append("webhook_metadata", JSON.stringify({ transcript_id: transcriptId, job_id: jobId }));
    return form;
}

async function elevenLabsFetch(path: string, init: RequestInit = {}, timeoutMs = ENGINE_REQUEST_TIMEOUT_MS): Promise<Response> {
    const key = process.env.ELEVENLABS_API_KEY;
    if (!key) throw new Error("ELEVENLABS_API_KEY is not configured");
    return fetch(`${engineAddress("ELEVENLABS_API_URL", ELEVENLABS_API_URL)}${path}`, {
        ...init,
        headers: { "xi-api-key": key },
        signal: AbortSignal.timeout(timeoutMs),
    });
}

/** What it said, without any address: it can repeat the signed link to the audio. */
async function describeFailure(response: Response): Promise<string> {
    const text = await response.text().catch(() => "");
    return `ElevenLabs API error: ${response.status} - ${withoutAddresses(text).slice(0, 500)}`;
}

/** Start a transcript. Refused unless its callback can reach only our webhook, and be checked there. */
export async function startElevenLabsTranscription(input: {
    mediaUrl: string;
    transcriptId: string;
    jobId: string;
    keyTerms?: string[];
    options: TranscriptionOptions;
}): Promise<EngineStartResult> {
    const missing = ["ELEVENLABS_API_KEY", "ELEVENLABS_WEBHOOK_ID", "ELEVENLABS_WEBHOOK_SECRET"].find((name) => !process.env[name]);
    if (missing) return { requestId: null, error: `${missing} is not configured` };

    try {
        const response = await elevenLabsFetch("/speech-to-text", {
            method: "POST",
            body: buildElevenLabsRequest({ ...input, webhookId: process.env.ELEVENLABS_WEBHOOK_ID! }),
        });
        if (!response.ok) {
            const error = await describeFailure(response);
            console.error("[elevenlabs]", error);
            return { requestId: null, error };
        }
        const created = ElevenLabsCreateResponseSchema.safeParse(await response.json());
        if (!created.success) return { requestId: null, error: "ElevenLabs response missing the transcript's ids" };
        const { transcription_id: requestId, request_id: failureId } = created.data;
        console.log(`[elevenlabs] Transcription started: ${requestId}`);
        return { requestId, failureId, error: null };
    } catch (error) {
        return { requestId: null, error: `ElevenLabs request failed: ${error instanceof Error ? error.message : String(error)}` };
    }
}

/** ElevenLabs answers 404 alike for a transcript still being made, one that failed, one deleted and one it never had. */
const transcriptPath = (id: string) => `/speech-to-text/transcripts/${encodeURIComponent(id)}`;

/**
 * Whether the transcript is there now. Its words are not waited for: a long
 * recording's take longer to arrive than asking may, and it would never be
 * found finished.
 */
export async function hasElevenLabsTranscript(id: string): Promise<boolean> {
    const response = await elevenLabsFetch(transcriptPath(id), {}, ENGINE_STATUS_TIMEOUT_MS);
    if (!response.ok && response.status !== 404) throw new Error(await describeFailure(response));
    await response.body?.cancel();
    return response.ok;
}

/** The transcript, also as ElevenLabs sent it, for storing. EngineJobMissingError here says only that there is none now. */
export async function fetchElevenLabsTranscript(id: string): Promise<{ raw: unknown; transcript: ElevenLabsTranscript }> {
    const response = await elevenLabsFetch(transcriptPath(id), {}, ENGINE_RESULT_TIMEOUT_MS);
    if (response.status === 404) throw new EngineJobMissingError(await describeFailure(response));
    if (!response.ok) throw new Error(await describeFailure(response));
    const text = await response.text();
    let raw: unknown = null;
    try {
        raw = JSON.parse(text);
    } catch {
        // Said below in our own words: a parser's error quotes the transcript.
    }
    const { data: transcript } = ElevenLabsTranscriptSchema.safeParse(raw);
    if (!transcript) throw new Error(`ElevenLabs' transcript ${id} could not be read`);
    return { raw, transcript };
}

/**
 * Delete the transcript. One still being made answers 404 like one already
 * deleted, and appears afterwards all the same, so a 404 is an
 * EngineJobMissingError and never taken for deleted.
 */
export async function deleteElevenLabsTranscript(id: string): Promise<void> {
    const response = await elevenLabsFetch(transcriptPath(id), { method: "DELETE" });
    if (response.ok) return;
    const failure = await describeFailure(response);
    throw response.status === 404 ? new EngineJobMissingError(failure) : new Error(failure);
}

/** How old a signed callback may be, as in ElevenLabs' own library. */
const SIGNATURE_LIFE_SECONDS = 30 * 60;

/** Whether ElevenLabs signed exactly this body, lately: `t=<seconds>,v0=<HMAC of "seconds.body">`. */
export function isElevenLabsSignature(header: string | null, rawBody: string, secret: string, now = Date.now()): boolean {
    const part = (name: string) => header?.split(",").find((given) => given.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";
    const time = part("t");
    const signature = part("v0");
    if (!/^\d+$/.test(time) || !/^[0-9a-f]{64}$/.test(signature)) return false;
    if (Math.abs(now / 1000 - Number(time)) > SIGNATURE_LIFE_SECONDS) return false;
    const expected = createHmac("sha256", secret).update(`${time}.${rawBody}`).digest();
    return timingSafeEqual(expected as Uint8Array, Buffer.from(signature, "hex") as Uint8Array);
}
