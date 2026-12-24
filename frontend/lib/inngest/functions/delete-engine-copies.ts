/**
 * Delete the copies Soniox and AssemblyAI still hold of transcripts that were
 * deleted here, or whose first delete there failed (engine_copies_to_delete).
 * An entry goes only once the engine confirms its copy is gone, so one it
 * can't delete yet, such as a job still running, is tried again.
 */

import { cron } from "inngest";
import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import type { FetchingEngineId } from "@/core/transcription/engines/types";
import { getFetchingEngine } from "@/lib/transcription/engines.server";

const AT_ONCE = 5;
/** No new batch after this, out of the 300 s an invocation may take: one call can take 60 s. */
const START_BUDGET_MS = 200_000;
/** A little under the hour between runs, so the next one tries again. */
const TRY_AGAIN_MS = 50 * 60_000;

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
                    .select("engine, request_id")
                    .lt("due_at", new Date(started).toISOString())
                    .order("due_at", { ascending: true })
                    .limit(AT_ONCE);
                if (error) throw new Error(`Failed to load engine copies to delete: ${error.message}`);
                if (copies.length === 0) break;

                await Promise.all(copies.map(async ({ engine, request_id }) => {
                    const entry = () => supabase.from("engine_copies_to_delete");
                    let gone = false;
                    try {
                        await getFetchingEngine(engine as FetchingEngineId).forget(request_id);
                        gone = true;
                    } catch (error) {
                        console.warn(`[inngest] Could not delete ${engine} copy ${request_id}; trying again later:`, error instanceof Error ? error.message : error);
                    }
                    const { error: writeError } = gone
                        ? await entry().delete().eq("engine", engine).eq("request_id", request_id)
                        : await entry()
                            .update({ due_at: new Date(Date.now() + TRY_AGAIN_MS).toISOString() })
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
