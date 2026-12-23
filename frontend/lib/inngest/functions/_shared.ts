/**
 * Shared helpers for Inngest function handlers.
 */

import { createAdminClient } from "@/infra/supabase/admin";
import { forceJobError } from "@/lib/transcription/transition";
import type { JobErrorFields } from "@/contracts/state-machine";

/** When the failure event itself can't be sent: fail its job directly. */
export async function writeTranscriptionFailureFallback({ jobId, error, context }: {
    jobId: string;
    error: JobErrorFields;
    context: string;
}) {
    try {
        // Transcript status derived by trigger
        await forceJobError({
            supabase: createAdminClient(),
            jobId,
            extraJobFields: { finished_at: new Date().toISOString(), ...error },
            context: `${context}/fallback`,
        });
    } catch (dbError) {
        console.error(`[inngest] ${context} fallback failed:`, dbError);
    }
}
