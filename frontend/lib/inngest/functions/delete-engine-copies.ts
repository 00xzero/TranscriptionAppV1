/**
 * Delete the copies the engines still hold of transcripts that were
 * deleted here, or whose first delete there failed (engine_copies_to_delete).
 * An entry goes only once the engine confirms its copy is gone, so one it
 * can't delete yet, such as a job still running, is tried again.
 *
 * ElevenLabs can't confirm it: it answers the same for a job still running as
 * for one already gone. Its entries are tried until the job must have ended.
 */

import { cron } from "inngest";
import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { EngineJobMissingError } from "@/infra/engine-errors";
import type { FetchingEngineId } from "@/core/transcription/engines/types";
import { getFetchingEngine } from "@/lib/transcription/engines.server";

const AT_ONCE = 5;
/** No new batch after this, out of the 300 s an invocation may take: one call can take 60 s. */
const START_BUDGET_MS = 200_000;
/** A little under the hour between runs, so the next one tries again. */
const TRY_AGAIN_MS = 50 * 60_000;
/** The same for a copy the engine says it doesn't have, which is most often true. */
const LOOK_AGAIN_MS = 6 * 3600_000;
/**
 * After this long, one it still doesn't have is taken for gone. Our own choice:
 * ElevenLabs gives no limit, but takes minutes for hours of audio.
 */
const SURELY_ENDED_MS = 24 * 3600_000;

export const deleteEngineCopies = inngest.createFunction(
    { id: "delete-engine-copies", triggers: [cron("20 * * * *")], concurrency: { limit: 1 } },
    async ({ step }) => {
        return await step.run("delete-copies", async () => {
            const supabase = createAdminClient();
            const started = Date.now();
            let deleted = 0;
            let failed = 0;

            while (Date.now() - started <= START_BUDGET_MS) {
                const { data: copies, error } = await supabase
                    .from("engine_copies_to_delete")
                    .select("engine, request_id, created_at")
                    .lt("due_at", new Date(started).toISOString())
                    .order("due_at", { ascending: true })
                    .limit(AT_ONCE);
                if (error) throw new Error(`Failed to load engine copies to delete: ${error.message}`);
                if (copies.length === 0) break;

                await Promise.all(copies.map(async ({ engine, request_id, created_at }) => {
                    const entry = () => supabase.from("engine_copies_to_delete");
                    let gone = false;
                    let wait = TRY_AGAIN_MS;
                    try {
                        await getFetchingEngine(engine as FetchingEngineId).forget(request_id);
                        gone = true;
                    } catch (error) {
                        if (error instanceof EngineJobMissingError) {
                            gone = started - Date.parse(created_at) > SURELY_ENDED_MS;
                            wait = LOOK_AGAIN_MS;
                        }
                        if (!gone) console.warn(`[inngest] Could not delete ${engine} copy ${request_id}; trying again later:`, error instanceof Error ? error.message : error);
                    }
                    const { error: writeError } = gone
                        ? await entry().delete().eq("engine", engine).eq("request_id", request_id)
                        : await entry()
                            .update({ due_at: new Date(Date.now() + wait).toISOString() })
                            .eq("engine", engine)
                            .eq("request_id", request_id);
                    // Without the write the same entry would come round for ever.
                    if (writeError) throw new Error(`Failed to update engine copy ${request_id}: ${writeError.message}`);
                    if (gone) deleted++;
                    else failed++;
                }));
            }
            return { deleted, failed };
        });
    }
);
