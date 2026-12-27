/**
 * The contract every transcription engine meets. The pipeline only ever talks
 * to an engine through it: lib/transcription/engines.server.ts maps an engine
 * name to its implementation.
 */

import type { TranscriptionEngine as EngineId, TranscriptionOptions } from "@/contracts/transcription-options";
import type { NormalizedWord } from "@/core/transcript/segment-builder";

export interface EngineStartInput {
    /** A URL the engine can fetch the media from. */
    mediaUrl: string;
    transcriptId: string;
    /** The job attempt; an engine whose callback can carry it names it there. */
    jobId: string;
    /** The transcript's owner, whose folder holds the result; carried like jobId. */
    userId: string;
    keyTerms?: string[];
    options: TranscriptionOptions;
}

/** The engine's id for the job, which its callback names again. */
export type EngineStartResult =
    | { requestId: string; error: null }
    | { requestId: null; error: string };

/**
 * A stored engine result as our words. `fallbackText` is the engine's plain
 * transcript, kept when it found no words so the transcript is not blank.
 */
export interface EngineWords {
    words: NormalizedWord[];
    fallbackText: string;
    /**
     * The model that really made the transcript, when the engine says. Kept so
     * a transcript still names it once the engine's main model has moved on.
     */
    model?: string | null;
}

/** How a job stands at its engine: still queued or running, how it ended, or `missing` when the engine has no such job. */
export type EngineJobStatus = "running" | "completed" | "error" | "missing";

export interface TranscriptionEngine {
    id: EngineId;
    /** Ask the engine to transcribe; it calls back on its own route when done. */
    start(input: EngineStartInput): Promise<EngineStartResult>;
    /**
     * How the job stands, for a callback that never came. Left out by an
     * engine that can't be asked (Deepgram keeps no job to ask about).
     */
    status?(requestId: string): Promise<EngineJobStatus>;
    /**
     * A completed job's result, exactly as the engine sent it, for storing.
     * This and `forget` are left out by an engine that keeps no copy (Deepgram).
     */
    fetchResult?(requestId: string): Promise<string>;
    /** Delete the job at the engine; one already gone counts as deleted. */
    forget?(requestId: string): Promise<void>;
    /** The stored result file, exactly as the engine sent it, as our words. */
    resultToWords(rawJson: string): EngineWords;
}

/** What reached an engine's callback route. */
export interface ReceivedCallback {
    headers: Headers;
    /** The query of the address we gave the engine. */
    query: URLSearchParams;
    /** Exactly as it came. */
    rawBody: string;
    /** The same read as JSON; undefined when it isn't JSON. */
    body: unknown;
}

/** Which job a callback is about and how it ended. What it doesn't say, or says wrongly, is left out. */
export interface CallbackContents {
    transcriptId?: unknown;
    jobId?: unknown;
    /** The engine's id for the job. */
    requestId?: string;
    status?: "completed" | "error";
}

export type FetchingEngineId = Exclude<EngineId, "deepgram">;

/**
 * An engine that keeps each job, so it can be asked, fetched from and told to
 * forget. Its callback only says a job has ended. Its route, event and handler
 * all come from this description (app/api/webhooks/[engine],
 * lib/inngest/fetching-engine-callback.ts).
 */
export interface FetchingEngine extends Required<TranscriptionEngine> {
    id: FetchingEngineId;
    /** Why a failed job failed, and the engine's own record of it. */
    fetchFailure(requestId: string): Promise<{ reason: string | null; detail: string }>;
    callback: {
        /** The setting that holds the secret its callbacks prove. */
        secretName: string;
        isAuthentic(received: ReceivedCallback, secret: string): boolean;
        read(received: ReceivedCallback): CallbackContents;
    };
}
