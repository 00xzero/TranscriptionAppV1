/**
 * Remove what deleted accounts leave behind: the person at WorkOS, their rows
 * and their files, and last, a day later, the account's own row. Runs as soon
 * as someone deletes their account, and every hour for whatever is left.
 *
 * The three parts don't wait for each other, and no account waits for
 * another's: one that fails is tried again the next hour, since the row stays
 * until all three have gone through in one run.
 */

import { cron, NonRetriableError } from "inngest";
import { inngest } from "@/infra/inngest/client";
import { createAdminClient } from "@/infra/supabase/admin";
import {
    deleteAccountFiles,
    deleteAccountRow,
    deleteAccountRows,
    deleteWorkosUser,
} from "@/lib/account/delete-account.server";
import { accountDeleteRequestedTrigger } from "@/lib/inngest/events";

export const deleteAccounts = inngest.createFunction(
    {
        id: "delete-accounts",
        triggers: [accountDeleteRequestedTrigger, cron("5 * * * *")],
        concurrency: { limit: 1 },
        // The next hour tries again, and a long wait here would hold up the other accounts.
        retries: 1,
    },
    async ({ step }) => {
        const accounts = await step.run("find-accounts", async () => {
            const { data, error } = await createAdminClient()
                .from("app_users")
                .select("id, workos_user_id")
                .not("deleting_at", "is", null)
                .order("deleting_at", { ascending: true });
            if (error) throw new Error(`Failed to load deleted accounts: ${error.message}`);
            return data;
        });

        let failed = 0;
        for (const { id, workos_user_id } of accounts) {
            /** Repeats a part, a step at a time, until it says it is done. */
            const part = async (name: string, run: () => Promise<boolean>) => {
                try {
                    for (let n = 1; !(await step.run(`${name}-${id}-${n}`, run)); n++);
                    return true;
                } catch {
                    // The step itself holds the error.
                    return false;
                }
            };
            const parts = [
                await part("sign-in", async () => {
                    if (workos_user_id) await deleteWorkosUser(workos_user_id);
                    return true;
                }),
                await part("rows", () => deleteAccountRows(createAdminClient(), id)),
                await part("files", () => deleteAccountFiles(createAdminClient(), id)),
            ];
            const finished = parts.every(Boolean) && await part("row", async () => {
                await deleteAccountRow(createAdminClient(), id);
                return true;
            });
            if (!finished) failed++;
        }

        // Only so that the run shows as failed. Its steps have had their tries.
        if (failed > 0) throw new NonRetriableError(`${failed} of ${accounts.length} deleted accounts still have something to remove`);
        return { accounts: accounts.length };
    }
);
