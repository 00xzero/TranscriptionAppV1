/**
 * What a person is told when a transcription fails, whatever the engine. The
 * cause itself (an engine's answer, a database error) is kept in the job's
 * error_detail and never shown: it means nothing to the person and can name
 * internals.
 */

import { TRANSCRIPTION_ENGINE_BRANDS, type TranscriptionEngine } from "@/contracts/transcription-options";

export const ERROR_TYPE_KEYTERM = "keyterm_error" as const;
export const ERROR_TYPE_GENERAL = "transcription_error" as const;

export type ErrorType = typeof ERROR_TYPE_KEYTERM | typeof ERROR_TYPE_GENERAL;

export const TRANSCRIPTION_FAILED_MESSAGE = "Something went wrong while transcribing. Please try again.";
export const START_FAILED_MESSAGE = "Failed to start transcription. Please try again.";
export const TIMED_OUT_MESSAGE = "Transcription timed out. Please try again.";
/** Deepgram keeps no result, so one that never came can't be fetched later. */
export const RESULT_NEVER_CAME_MESSAGE = "Deepgram's transcript never reached us. Please try again.";
export const RESULT_TOO_LARGE_MESSAGE = "This transcript is too large to save. Split the recording into shorter files and upload them separately.";

/**
 * Why a job could not be started. It is about the key terms only when some were
 * sent and the engine itself refused the request over them: an outage's text
 * can hold the same words ("context deadline exceeded"). Only a refused start
 * can be about them, so no other failure goes through this.
 */
export function classifyStartError(
    errorText: string,
    { engine, keyTermsSent }: { engine: TranscriptionEngine; keyTermsSent: boolean }
): {
    type: ErrorType;
    message: string;
} {
    const general = { type: ERROR_TYPE_GENERAL, message: START_FAILED_MESSAGE };
    const refusal = /^(\w+) API error: (?:400|413|422) - (.*)$/s.exec(errorText);
    if (!keyTermsSent || refusal?.[1] !== TRANSCRIPTION_ENGINE_BRANDS[engine]) return general;

    const answer = refusal[2].toLowerCase();
    const tooMany = /limit|exceed|too (?:long|large|many)/.test(answer);
    // Soniox carries key terms in `context`, which has a size limit of its own.
    if (engine === "soniox" && tooMany && answer.includes("context")) {
        return {
            type: ERROR_TYPE_KEYTERM,
            message: "Too many key terms for Soniox. Please use fewer or shorter terms.",
        };
    }
    // Speechmatics calls them its additional vocabulary.
    if (!/key[ _-]?(?:terms?|words?)|additional_vocab/.test(answer)) return general;
    return {
        type: ERROR_TYPE_KEYTERM,
        message: tooMany
            ? "Too many key terms. Please reduce to fewer terms or shorter phrases."
            : "There was an issue with your key terms. Please review and try again.",
    };
}

/**
 * What to say when an engine took the job but reports it could not transcribe
 * the file: the causes a person can act on, else that this engine couldn't.
 */
export function engineFailureMessage(engine: TranscriptionEngine, reason: string | null): string {
    const brand = TRANSCRIPTION_ENGINE_BRANDS[engine];
    const text = (reason ?? "").toLowerCase();
    if (/no spoken audio|no speech|too short/.test(text)) {
        return `${brand} found no speech in this file, or it is too short.`;
    }
    if (/corrupt|unsupported|decod|transcod|not contain audio|no audio|audio duration/.test(text)) {
        return `${brand} couldn't read the sound in this file. Check that it plays, or convert it to MP3 or M4A and upload it again.`;
    }
    return `${brand} couldn't transcribe this file. Try again, or upload it again and choose another engine.`;
}
