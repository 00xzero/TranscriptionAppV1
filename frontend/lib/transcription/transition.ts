/**
 * Job Status Transition Layer
 *
 * Centralized functions for transitioning job status via the
 * `transition_job_status` RPC. Handles idempotency, conflict
 * detection, and audit logging.
 */

import type { Database, DbClient } from "@/infra/supabase/types";
import type { JobStatus } from "@/core/transcription/machine";
import { TransitionJobInputSchema, type ExtraJobFields } from "@/contracts/state-machine";

export interface TransitionJobResult {
  outcome: "applied" | "noop" | "conflict" | "invalid";
  previousStatus?: JobStatus;
  error?: string;
}

export async function transitionJob(opts: {
  supabase: DbClient;
  jobId: string;
  to: JobStatus;
  extraJobFields?: ExtraJobFields;
  metadata?: Record<string, unknown>;
  context?: string;
}): Promise<TransitionJobResult> {
  const parsed = TransitionJobInputSchema.safeParse({
    jobId: opts.jobId,
    to: opts.to,
    extraJobFields: opts.extraJobFields,
    metadata: opts.metadata,
    context: opts.context,
  })
  if (!parsed.success) {
    return { outcome: 'invalid' as const, error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  }

  const { supabase, jobId, to, extraJobFields, metadata, context } = opts;

  // Sent exactly as before. The generated types can't say that p_context
  // accepts null, nor that any JSON object fits p_metadata.
  const args = {
    p_job_id: jobId,
    p_to_status: to,
    p_extra_fields: extraJobFields ?? {},
    p_metadata: metadata ?? {},
    p_context: context ?? null,
  } as unknown as Database["public"]["Functions"]["transition_job_status"]["Args"];
  const { data, error } = await supabase.rpc("transition_job_status", args);

  if (error) {
    return { outcome: "invalid", error: error.message };
  }

  const result = data as { outcome: string; previous_status?: string; error?: string };

  if (result.outcome === "conflict") {
    // Re-read: if already at target, it's a benign replay
    const { data: job } = await supabase
      .from("jobs")
      .select("status")
      .eq("id", jobId)
      .single();

    if (job?.status === to) {
      return { outcome: "noop", previousStatus: result.previous_status as JobStatus };
    }
    return { outcome: "conflict", previousStatus: result.previous_status as JobStatus };
  }

  return {
    outcome: result.outcome as TransitionJobResult["outcome"],
    previousStatus: result.previous_status as JobStatus | undefined,
    error: result.error,
  };
}

/**
 * Force a job to error status — degraded-path only.
 * Guards against overwriting terminal success (completed).
 * Never throws: returns false when the write did not go through.
 * A job already finished counts as written (the guard leaves it alone).
 */
export async function forceJobError(opts: {
  supabase: DbClient;
  jobId: string;
  extraJobFields?: ExtraJobFields;
  context?: string;
}): Promise<boolean> {
  try {
    const { supabase, jobId, extraJobFields, context } = opts;
    const now = new Date().toISOString();

    const updateFields: Database["public"]["Tables"]["jobs"]["Update"] = {
      status: "error",
      finished_at: extraJobFields?.finished_at ?? now,
      updated_at: now,
    };

    for (const field of ["error_message", "error_type", "error_detail"] as const) {
      const value = extraJobFields?.[field];
      if (value !== undefined) {
        updateFields[field] = field === "error_detail" ? value.slice(0, 500) : value;
      }
    }

    const { error } = await supabase
      .from("jobs")
      .update(updateFields)
      .eq("id", jobId)
      .in("status", ["queued", "processing"]);

    if (error) {
      console.error(`[forceJobError] Failed to force error for job ${jobId} (${context}):`, error);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[forceJobError] Unexpected error (${opts.context}):`, err);
    return false;
  }
}
