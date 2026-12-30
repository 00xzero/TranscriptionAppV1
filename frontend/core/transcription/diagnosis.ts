/**
 * Why a transcription has not come back: our records of one job beside what
 * its engine says, in one plain answer. Pure: scripts/why-transcription.ts
 * reads both sides.
 */

import type { TranscriptionEngine } from "@/contracts/transcription-options";
import { isReusedRequest } from "@/core/transcription/attempt";

/** How the engine's call back to us went, as far as it says. Null: it doesn't say. */
export interface CallbackReport {
    attempts: number | null;
    /** What our side last answered. */
    code: number | null;
    delivered: boolean | null;
}

/** What the engine says of a request. */
export type EngineReport =
    | { kind: "known"; status: "running" | "completed" | "error"; error: string | null; callback: CallbackReport }
    /** It has no record: deleted there, too old, or never its own. */
    | { kind: "unknown" }
    /** It could not be asked. */
    | { kind: "unasked"; why: string };

export interface JobFacts {
    engine: TranscriptionEngine;
    status: string;
    requestId: string | null;
    /** The result is linked to the job. */
    linked: boolean;
    /** The result file is in Storage; null when that could not be read. */
    stored: boolean | null;
    /** The saved cause of a failed job. */
    cause: string | null;
}

/** Deepgram stops after this many tries. */
const DEEPGRAM_ATTEMPTS = 10;

const CODE_MEANINGS: Record<number, string> = {
    400: "our callback route could not read the body",
    401: "the callback's secret did not match ours: the app that answered may use other settings",
    403: "our callback routes never answer this, so something in front of the app refused it",
    404: "nothing was at that address: the tunnel was down, or the callback address is wrong",
    413: "the result was too large for the server in front of the app",
    500: "our callback route failed or its secret is not set: see the saved trouble and the server's log",
    502: "the tunnel or server was up but the app behind it was not",
    503: "the job had not saved this request yet, or the app was not up",
    504: "the app did not answer in time",
};

const explainCode = (code: number | null): string =>
    code === null ? "nothing answered it" : `we answered ${code}: ${CODE_MEANINGS[code] ?? "no known reason"}`;

const isSuccess = (code: number | null) => code !== null && code >= 200 && code < 300;

/** An engine's own words, ended once. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** What becomes of a result whose callback was lost. */
const afterLostCallback = (engine: TranscriptionEngine) => engine === "deepgram"
    ? "Deepgram keeps no copy, so only starting the transcript again can bring it back."
    : "The engine still has the result: the timeout job fetches it within about 20 minutes of the start, or 10 of the engine finishing if that is later.";

export function diagnose(job: JobFacts, report: EngineReport): string {
    if (job.status === "completed") return "Finished: the result came back and was saved.";
    if (job.linked) {
        return job.status === "error"
            ? `The result came back, but processing it failed: ${sentence(job.cause ?? "no cause saved")}`
            : "The result came back and is stored. Processing it has not finished: look at transcription/webhook in Inngest.";
    }
    if (job.requestId && isReusedRequest(job.requestId)) {
        return "It runs on an earlier attempt's result, so no engine was asked: look at the start step in Inngest.";
    }

    const known = report.kind === "known" ? report : null;
    const stored = job.stored ? " A result file is stored but not linked; starting the transcript again uses it." : "";
    // An engine's log can name the job although we never saved its request.
    if (!job.requestId && !known) {
        return job.status === "error"
            ? `It failed, and we never saved an engine's id for it: ${sentence(job.cause ?? "no cause saved")}${stored}`
            : `No engine has been asked yet: look at media/prepare-requested and transcription/requested in Inngest.${stored}`;
    }

    if (!known) {
        const why = report.kind === "unasked"
            ? `The engine could not be asked (${report.why}).`
            : "The engine has no record of this request: it was deleted there, is too old, or was started with another account's key.";
        return `${why}${job.cause ? ` Our saved cause: ${sentence(job.cause)}` : ""}${stored}`;
    }

    const lostStart = job.requestId ? "" : " We never saved this request's id, so the answer to our start was lost.";
    if (known.status === "running") return `The engine is still working on it.${lostStart}`;

    // Both sides have it as failed, so its callback did its work.
    if (known.status === "error" && job.status === "error" && !lostStart) {
        return `The engine could not transcribe it: ${sentence(known.error ?? job.cause ?? "it gave no reason")}`;
    }

    const { attempts, code, delivered } = known.callback;
    const outcome = known.status === "error"
        ? `The engine could not transcribe it: ${sentence(known.error ?? "it gave no reason")}`
        : "The engine finished.";
    const tries = attempts === null ? "" : ` after ${attempts} ${attempts === 1 ? "try" : "tries"}`;
    if (delivered || (delivered === null && isSuccess(code))) {
        const then = job.status === "error"
            ? `but the job failed: ${sentence(job.cause ?? "no cause saved")}`
            : "but the job did not move on: look at the engine's callback event in Inngest and the saved trouble.";
        return `${outcome} Its callback reached us${tries}, ${then}${lostStart}${stored}`;
    }
    if (delivered === null && code === null) {
        const callback = job.engine === "assemblyai"
            ? "It names no failed callback, which it does about two minutes after finishing: the callback got through, or it is still trying."
            : "It does not say whether it called us back.";
        return `${outcome} ${callback}${lostStart}${stored}`;
    }
    if (job.engine === "deepgram" && attempts !== null && attempts < DEEPGRAM_ATTEMPTS) {
        return `${outcome} Its callback has not got through${tries} (${explainCode(code)}). It may still be trying.${lostStart}${stored}`;
    }
    const next = known.status === "error" || job.stored ? "" : ` ${afterLostCallback(job.engine)}`;
    if (job.engine === "speechmatics") {
        // It lists the tries that failed, never one that got through.
        return `${outcome} At least one try at its callback failed (${explainCode(code)}); a later one may have got through.${next}${lostStart}${stored}`;
    }
    return `${outcome} Its callback never got through${tries}: ${explainCode(code)}.${next}${lostStart}${stored}`;
}

/** Saved causes can quote addresses, which hold file names and signatures: only the host is kept. */
export function withoutAddresses(text: string): string {
    return text.replace(/\bhttps?:\/\/[^\s"'<>\\]+/gi, (address) => {
        try {
            return `${new URL(address).host}/…`;
        } catch {
            return "(address)";
        }
    });
}

/** A cause as a job keeps it (jobs.error_detail). What an engine said can repeat the signed link to the audio. */
export const causeToKeep = (cause: string): string => withoutAddresses(cause).slice(0, 500);
