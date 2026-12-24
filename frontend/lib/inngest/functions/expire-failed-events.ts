/**
 * Delete old records of pipeline trouble. They outlive the transcript they are
 * about, so they are kept only as long as they are useful to look into.
 * Separate from the timeout job, which a failure here must not hold up.
 */

import { cron } from "inngest";
import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";

const FAILED_EVENT_DAYS = 30;

export const expireFailedEvents = inngest.createFunction(
    { id: "expire-failed-events", triggers: [cron("0 3 * * *")] },
    async ({ step }) => {
        await step.run("delete-old-failed-events", async () => {
            const cutoff = new Date(Date.now() - FAILED_EVENT_DAYS * 24 * 60 * 60 * 1000).toISOString();
            const { error } = await createAdminClient().from("failed_events").delete().lt("failed_at", cutoff);
            if (error) throw new Error(`Failed to delete old failed events: ${error.message}`);
        });
    }
);
