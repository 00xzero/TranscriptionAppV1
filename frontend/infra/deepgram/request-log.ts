/**
 * Deepgram's own record of our requests: whether each was transcribed, and how
 * often it tried our callback and what we answered. Read by
 * scripts/why-transcription.ts only. It needs a key with `usage:read`
 * (DEEPGRAM_LOGS_API_KEY), which the app's own key lacks and the app never uses.
 * The log goes back 90 days.
 */

import {
    DeepgramLoggedRequestSchema,
    DeepgramProjectsSchema,
    DeepgramRequestPageSchema,
    type DeepgramLoggedRequest,
} from "@/contracts/deepgram-request-log";
import type { EngineReport } from "@/core/transcription/diagnosis";
import { ENGINE_REQUEST_TIMEOUT_MS } from "@/infra/engine-timeouts";

const DEEPGRAM_API = "https://api.deepgram.com/v1";
const PAGE_SIZE = 100;
const MAX_PAGES = 50;

/** One request as the log has it, with the ids we sent along and nothing else of its address. */
export interface LoggedRequest {
    requestId: string;
    created: string;
    transcriptId: string | null;
    jobId: string | null;
    report: EngineReport;
}

async function read(path: string): Promise<unknown> {
    const key = process.env.DEEPGRAM_LOGS_API_KEY;
    if (!key) throw new Error("DEEPGRAM_LOGS_API_KEY is not configured");
    const response = await fetch(`${DEEPGRAM_API}${path}`, {
        headers: { Authorization: `Token ${key}` },
        signal: AbortSignal.timeout(ENGINE_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Deepgram's request log answered ${response.status}`);
    return response.json();
}

async function projectIds(): Promise<string[]> {
    return DeepgramProjectsSchema.parse(await read("/projects")).projects.map((project) => project.project_id);
}

export function readLoggedRequest({ request_id, created, path, response, callback }: DeepgramLoggedRequest): LoggedRequest {
    const query = path?.includes("?") ? path.slice(path.indexOf("?") + 1) : "";
    const extra = new URLSearchParams(query).getAll("extra");
    const named = (name: string) => extra.find((entry) => entry.startsWith(`${name}:`))?.slice(name.length + 1) ?? null;
    const code = response?.code ?? null;
    return {
        requestId: request_id,
        created,
        transcriptId: named("transcript_id"),
        jobId: named("job_id"),
        report: {
            kind: "known",
            status: code === null ? "running" : code < 300 ? "completed" : "error",
            error: code !== null && code >= 300 ? `Deepgram answered ${code}` : null,
            callback: {
                attempts: callback?.attempts ?? null,
                code: callback?.code ?? null,
                delivered: callback ? Boolean(callback.completed) : null,
            },
        },
    };
}

/** One request by its id; null when Deepgram has no record of it, which it answers with `null`. */
export async function findLoggedRequest(requestId: string): Promise<LoggedRequest | null> {
    for (const project of await projectIds()) {
        const answer = await read(`/projects/${project}/requests/${encodeURIComponent(requestId)}`);
        if (answer) return readLoggedRequest(DeepgramLoggedRequestSchema.parse(answer));
    }
    return null;
}

/** Every request since a day, newest first. Throws rather than leave some out unsaid. */
export async function listLoggedRequests(since: Date): Promise<LoggedRequest[]> {
    const found: LoggedRequest[] = [];
    for (const project of await projectIds()) {
        for (let page = 0; ; page++) {
            if (page === MAX_PAGES) throw new Error(`Deepgram's request log holds more than ${MAX_PAGES * PAGE_SIZE} requests; ask for fewer days`);
            const query = new URLSearchParams({
                start: since.toISOString().slice(0, 10),
                limit: String(PAGE_SIZE),
                page: String(page),
            });
            const { requests } = DeepgramRequestPageSchema.parse(await read(`/projects/${project}/requests?${query}`));
            found.push(...requests.map(readLoggedRequest));
            if (requests.length < PAGE_SIZE) break;
        }
    }
    return found;
}
