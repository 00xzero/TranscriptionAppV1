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

/**
 * Why an engine refused to start a job. Key terms are sent to every engine, so
 * their errors are recognised here once; only a refused start can be about
 * them, so no other failure goes through this.
 */
export function classifyStartError(errorText: string): {
    type: ErrorType;
    message: string;
} {
    const errorLower = errorText.toLowerCase();

    // Keyterm limit exceeded
    if (errorLower.includes("keyterm") && errorLower.includes("limit")) {
        return {
            type: ERROR_TYPE_KEYTERM,
            message:
                "Too many key terms. Please reduce to fewer terms or shorter phrases.",
        };
    }

    // Token limit (keyterms use tokens internally)
    if (
        errorLower.includes("token") &&
        (errorLower.includes("limit") || errorLower.includes("exceed"))
    ) {
        return {
            type: ERROR_TYPE_KEYTERM,
            message:
                "Key terms exceed the token limit. Try using fewer multi-word phrases.",
        };
    }

    // Soniox carries key terms in `context`, which has a size limit of its own.
    if (
        errorLower.includes("context") &&
        ["limit", "exceed", "too long", "too large"].some((phrase) => errorLower.includes(phrase))
    ) {
        return {
            type: ERROR_TYPE_KEYTERM,
            message:
                "Too many key terms for Soniox. Please use fewer or shorter terms.",
        };
    }

    // Generic keyterm error
    if (errorLower.includes("keyterm") || errorLower.includes("keyword")) {
        return {
            type: ERROR_TYPE_KEYTERM,
            message:
                "There was an issue with your key terms. Please review and try again.",
        };
    }

    return { type: ERROR_TYPE_GENERAL, message: START_FAILED_MESSAGE };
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
    if (/corrupt|unsupported|decod|transcod|not contain audio|no audio/.test(text)) {
        return `${brand} couldn't read the sound in this file. Check that it plays, or convert it to MP3 or M4A and upload it again.`;
    }
    return `${brand} couldn't transcribe this file. Try again, or upload it again and choose another engine.`;
}
