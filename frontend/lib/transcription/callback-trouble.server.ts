/**
 * Saves why an engine's callback could not be taken, so it can be looked up
 * later (scripts/why-transcription.ts) instead of being a line in a server's
 * log. Only for callbacks that carried our secret: anyone can send the others,
 * and could fill the table.
 */

import { createAdminClient } from "@/infra/supabase/admin";
import type { TranscriptionEngine } from "@/contracts/transcription-options";
import { recordFailedEvent } from "@/lib/transcription/engine-results.server";

/** The engine is waiting for our answer, AssemblyAI for 10 seconds at most. */
const RECORD_LIMIT_MS = 3_000;

export interface NamedCallback {
    transcriptId?: string;
    jobId?: string;
    requestId?: string;
}

/**
 * Never throws and never holds up the answer for long: when the database is
 * what failed, the server's log is all there is. The ids go in the event's data
 * and not its columns, which only take rows that still exist.
 */
export async function recordCallbackTrouble(engine: TranscriptionEngine, named: NamedCallback, cause: unknown): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
            console.error(`[${engine}-webhook] Gave up saving why a callback failed`);
            resolve();
        }, RECORD_LIMIT_MS);
    });
    try {
        const saved = recordFailedEvent(createAdminClient(), {
            event_name: `${engine}/webhook_failure`,
            event_data: { ...named },
            error_message: cause instanceof Error ? cause.message : String(cause),
        });
        await Promise.race([saved, limit]);
    } catch (error) {
        console.error(`[${engine}-webhook] Could not save why a callback failed:`, error instanceof Error ? error.message : error);
    } finally {
        clearTimeout(timer);
    }
}
