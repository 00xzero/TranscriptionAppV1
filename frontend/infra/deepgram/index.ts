/**
 * Deepgram Async Transcription Service
 *
 * Handles async transcription requests with callback webhooks.
 * Ported from legacy worker/app/worker.py
 */

const DEEPGRAM_API_URL = "https://api.deepgram.com/v1";

export interface DeepgramAsyncOptions {
    mediaUrl: string;
    callbackUrl: string;
    transcriptId: string;
    /** The job attempt, named again in the callback. */
    jobId: string;
    /** The transcript's owner, so the callback can find the result's folder. */
    userId: string;
    keyTerms?: string[];
    transcription: TranscriptionOptions;
}

// Import and re-export from contracts layer — single source of truth
import type {
    DeepgramAsyncResponse,
    DeepgramWord,
    DeepgramUtterance,
    DeepgramParagraph,
    DeepgramSentence,
    DeepgramWebhookPayload as DeepgramResponse,
} from '@/contracts/webhook'
import type { TranscriptionOptions } from '@/contracts/transcription-options'
import { withoutAddresses } from '@/core/transcription/diagnosis'
import { storedDetectSpeakers, storedFillerWords, storedProfanityMasking } from '@/core/transcription/engines/capabilities'
import { engineAddress } from '@/infra/engine-address'
import { ENGINE_REQUEST_TIMEOUT_MS, ENGINE_STATUS_TIMEOUT_MS } from '@/infra/engine-timeouts'
import { getResultReceiverUrl } from '@/infra/public-url'
export type { DeepgramAsyncResponse, DeepgramWord, DeepgramUtterance, DeepgramParagraph, DeepgramSentence, DeepgramResponse }

/** The Basic Auth user Deepgram's callbacks carry; the password is DEEPGRAM_WEBHOOK_SECRET. */
export const DEEPGRAM_WEBHOOK_USER = "deepgram";

/** Our own secret, hex only so nothing in the callback URL needs encoding. */
const WEBHOOK_SECRET_PATTERN = /^[0-9a-f]{32,}$/i;

/** Hosts a callback URL may reach over plain http: the machine itself. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Text that may quote the callback URL, with our secret taken out before it is logged or stored. */
export function withoutWebhookSecret(text: string): string {
    const secret = process.env.DEEPGRAM_WEBHOOK_SECRET;
    return secret ? text.split(secret).join("***") : text;
}

/**
 * An address of the function that receives Deepgram's results, carrying our
 * credentials: Deepgram sends them back as Basic Auth on every callback, which
 * the function checks (https://developers.deepgram.com/docs/callback).
 */
function receiverAddress(path: string): URL {
    const secret = process.env.DEEPGRAM_WEBHOOK_SECRET;
    if (!secret) {
        throw new Error("DEEPGRAM_WEBHOOK_SECRET must be configured for Deepgram webhooks");
    }
    if (!WEBHOOK_SECRET_PATTERN.test(secret)) {
        throw new Error("DEEPGRAM_WEBHOOK_SECRET must be hex (openssl rand -hex 32)");
    }

    const receiver = getResultReceiverUrl();
    if (!receiver) {
        throw new Error("NEXT_PUBLIC_SUPABASE_URL (or a public address, with DEEPGRAM_USE_PROXY) must be configured for Deepgram webhooks");
    }

    const callback = new URL(`${receiver}/deepgram${path}`);
    // The credentials travel in the clear over http, so only a machine's own
    // address may use it.
    if (callback.protocol !== "https:" && !LOOPBACK_HOSTS.has(callback.hostname)) {
        throw new Error("The Deepgram callback URL must use https, except on localhost");
    }
    callback.username = DEEPGRAM_WEBHOOK_USER;
    callback.password = secret;
    // Left to itself, Supabase runs a function near its caller, which is in the US.
    const region = process.env.SUPABASE_FUNCTIONS_REGION;
    if (region) callback.searchParams.set("forceFunctionRegion", region);
    return callback;
}

/** Where Deepgram sends this job's result. The address says whose it is, and where it is kept. */
export function getCallbackUrl({ userId, transcriptId, jobId }: { userId: string; transcriptId: string; jobId: string }): string {
    return receiverAddress(`/${userId}/${transcriptId}/${jobId}`).toString();
}

/**
 * Throws unless a result could be taken right now. Asked before every start:
 * Deepgram keeps no result, so one that nobody takes is paid for and lost.
 */
export async function assertReceiverReady(): Promise<void> {
    const address = receiverAddress("");
    const authorization = `Basic ${btoa(`${address.username}:${address.password}`)}`;
    address.username = address.password = "";
    let problem: string;
    try {
        const response = await fetch(address, { headers: { Authorization: authorization }, redirect: "manual", signal: AbortSignal.timeout(ENGINE_STATUS_TIMEOUT_MS) });
        const said = await response.text();
        // Its own words: a tunnel's page can answer 200 too.
        if (response.ok && said === '{"received":"ready"}') return;
        problem = `answered ${response.status} - ${said.slice(0, 200)}`;
    } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
    }
    throw new Error(`Deepgram's results can't be received now: ${withoutWebhookSecret(problem)}`);
}

/**
 * Deepgram's main model. Deepgram has no "latest" model alias; the separate
 * `version` parameter already defaults to the newest release of a model.
 */
const DEEPGRAM_MAIN_MODEL = "nova-3";

/**
 * Label for Deepgram usage reports, so local and hosted spend can be told apart.
 * Unset sends no tag.
 */
export function getDeepgramTag(): string | null {
    return process.env.DEEPGRAM_TAG || null;
}

/**
 * Start an async transcription job with Deepgram.
 *
 * @param options - Transcription options
 * @returns The request_id from Deepgram for tracking
 */
export async function startAsyncTranscription(
    options: DeepgramAsyncOptions
): Promise<{ requestId: string; error: null } | { requestId: null; error: string }> {
    const apiKey = process.env.DEEPGRAM_API_KEY;

    if (!apiKey) {
        return {
            requestId: null,
            error: "DEEPGRAM_API_KEY is not configured",
        };
    }

    const { mediaUrl, callbackUrl, transcriptId, jobId, userId, keyTerms, transcription } = options;

    // Build query parameters
    const params = new URLSearchParams();
    params.append("model", transcription.model ?? DEEPGRAM_MAIN_MODEL);
    params.append("smart_format", "true");
    params.append("paragraphs", "true");
    params.append("language", transcription.language);
    // Speaker detection. `diarize=true` is deprecated and always uses the v1
    // diarizer; `latest` follows Deepgram's newest batch diarizer. Deepgram
    // rejects requests that send both. Left out, nobody is told apart.
    if (storedDetectSpeakers(transcription)) {
        params.append("diarize_model", "latest");
    }
    // Keep "uh" and "um" in the transcript; Deepgram drops them by default.
    // English only, so other languages never ask.
    if (storedFillerWords(transcription)) {
        params.append("filler_words", "true");
    }
    // Swear words come back as asterisks, in the transcript and its words.
    if (storedProfanityMasking(transcription)) {
        params.append("profanity_filter", "true");
    }
    // Keep the audio out of Deepgram's Model Improvement Program: Deepgram then
    // holds it only while processing, so deleting a transcript leaves no copy.
    params.append("mip_opt_out", "true");
    params.append("callback", callbackUrl);

    const tag = getDeepgramTag();
    if (tag) {
        params.append("tag", tag);
    }

    // Deepgram returns these in the callback's metadata.extra: the exact job
    // attempt the result belongs to, and the folder it is stored in.
    params.append("extra", `transcript_id:${transcriptId}`);
    params.append("extra", `job_id:${jobId}`);
    params.append("extra", `user_id:${userId}`);

    // Add key terms if provided (using Deepgram's keyterm parameter)
    if (keyTerms && keyTerms.length > 0) {
        console.log(`[deepgram] Sending ${keyTerms.length} key terms`);
        for (const term of keyTerms) {
            params.append("keyterm", term);
        }
    }

    try {
        const url = `${engineAddress("DEEPGRAM_API_URL", DEEPGRAM_API_URL)}/listen?${params.toString()}`;
        const response = await fetch(url, {
            method: "POST",
            headers: {
                Authorization: `Token ${apiKey}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                url: mediaUrl,
            }),
            signal: AbortSignal.timeout(ENGINE_REQUEST_TIMEOUT_MS),
        });

        if (!response.ok) {
            // Deepgram's answer can quote the callback URL, which carries our
            // secret, and the signed link to the audio.
            const errorText = withoutAddresses(withoutWebhookSecret(await response.text()));
            console.error("[deepgram] API error:", response.status, errorText);
            return {
                requestId: null,
                error: `Deepgram API error: ${response.status} - ${errorText}`,
            };
        }

        const data: DeepgramAsyncResponse = await response.json();

        if (!data.request_id) {
            return {
                requestId: null,
                error: "Deepgram response missing request_id",
            };
        }

        console.log(`[deepgram] Async transcription started: ${data.request_id}`);

        return {
            requestId: data.request_id,
            error: null,
        };
    } catch (error) {
        const message = withoutAddresses(withoutWebhookSecret(error instanceof Error ? error.message : String(error)));
        console.error("[deepgram] Request failed:", message);
        return {
            requestId: null,
            error: `Deepgram request failed: ${message}`,
        };
    }
}
