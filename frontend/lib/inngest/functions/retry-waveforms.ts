/**
 * Ask again for waveforms that failed or never came. Only for completed
 * transcripts: until then media preparation may still replace the file.
 */

import { cron } from "inngest";
import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import { waveformRequestedEvent } from "@/lib/inngest/waveform-event";

const HOUR_MS = 60 * 60_000;
/** How long after the last change retry 1, 2 and 3 come. After those the file itself is the trouble. */
const RETRY_AFTER_MS = [1 * HOUR_MS, 6 * HOUR_MS, 24 * HOUR_MS];
const MAX_ROWS = 100;

export const retryWaveforms = inngest.createFunction(
    { id: "retry-waveforms", triggers: [cron("40 * * * *")], concurrency: { limit: 1 } },
    async ({ step }) => {
        const { unsent, failed } = await step.run("find-missing-waveforms", async () => {
            const now = Date.now();
            const waiting = (sinceMs: number) => createAdminClient()
                .from("transcripts")
                .select("id, user_id, source_object_key, waveform_status, waveform_retries, updated_at")
                .eq("status", "completed")
                .not("source_object_key", "is", null)
                .lt("updated_at", new Date(now - sinceMs).toISOString())
                .order("updated_at", { ascending: true })
                .limit(MAX_ROWS);
            // Asked for separately, so that rows not due yet take no other's place.
            const [unsent, ...failed] = (await Promise.all([
                waiting(HOUR_MS).eq("waveform_status", "pending"),
                ...RETRY_AFTER_MS.map((wait, retries) =>
                    waiting(wait).in("waveform_status", ["error", "processing"]).eq("waveform_retries", retries)),
            ])).map(({ data, error }) => {
                if (error) throw new Error(`Failed to load missing waveforms: ${error.message}`);
                return data;
            });
            return { unsent, failed: failed.flat() };
        });

        const claimed = failed.length === 0 ? [] : await step.run("claim-retries", async () => {
            const supabase = createAdminClient();
            const claims = await Promise.all(failed.map(async (row) => {
                const retry = row.waveform_retries + 1;
                const { data, error } = await supabase
                    .from("transcripts")
                    .update({ waveform_status: "pending", waveform_retries: retry })
                    .eq("id", row.id)
                    .eq("waveform_status", row.waveform_status)
                    .eq("waveform_retries", row.waveform_retries)
                    // Not one that has just started moving again.
                    .eq("updated_at", row.updated_at)
                    .select("id");
                // Left as it is, or claimed without us knowing: the next run
                // finds it failed or pending.
                if (error) console.warn(`[inngest] Could not claim the waveform of ${row.id}:`, error.message);
                return data?.length ? [{ ...row, waveform_retries: retry }] : [];
            }));
            return claims.flat();
        });

        // A pending one is sent again under its own id, which costs no retry:
        // Inngest drops it if the first was accepted. If this send fails, the
        // rows stay pending for the next run.
        const events = [...unsent, ...claimed].flatMap((row) => row.source_object_key === null ? [] : [waveformRequestedEvent({
            transcriptId: row.id,
            userId: row.user_id,
            sourceObjectKey: row.source_object_key,
            retry: row.waveform_retries,
        })]);
        if (events.length > 0) await step.sendEvent("request-waveforms", events);
        return { resent: unsent.length, retried: claimed.length };
    }
);
