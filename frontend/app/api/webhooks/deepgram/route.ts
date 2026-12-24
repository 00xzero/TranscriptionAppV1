/**
 * Deepgram Webhook Handler
 *
 * Receives transcription results from Deepgram async API.
 * Checks the Basic Auth credentials our callback URL carries (Deepgram's own
 * recommendation; its old dg-token header is not sent on every callback),
 * stores the result at its exact job attempt's
 * own key and passes it to Inngest (handle-deepgram-callback), which links and
 * hands it off with retries of its own. A request cut off at any point is
 * simply redone by Deepgram's next retry.
 *
 * LIMITATION: Vercel Node.js functions have a 4.5 MB request body limit.
 * This applies to all plans and cannot be increased. Deepgram payloads for
 * very long recordings (typically 2.5-3+ hours) may exceed this limit,
 * causing a 413 FUNCTION_PAYLOAD_TOO_LARGE error before code executes.
 *
 * Typical payload sizes:
 * - 30-min recording: ~500 KB - 1 MB
 * - 1-hour recording: ~1-2 MB
 * - 2-hour recording: ~3-4 MB
 * - 3+ hour recording: May exceed 4.5 MB limit
 *
 * For enterprise use cases requiring very long recordings, consider hosting
 * this webhook on AWS Lambda (6 MB limit) or Google Cloud Run (32 MB limit).
 */

import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { createAdminClient } from "@/infra/supabase/admin";
import { DeepgramErrorCallbackSchema, DeepgramWebhookPayloadSchema } from "@/contracts/webhook";
import { UuidSchema } from "@/contracts/primitives";
import { engineFailureMessage, TRANSCRIPTION_FAILED_MESSAGE } from "@/core/transcription/errors";
import { failRequest, recordFailedEvent, stageDeepgramResult } from "@/lib/transcription/engine-results.server";
import { recordCallbackTrouble, type NamedCallback } from "@/lib/transcription/callback-trouble.server";
import { DEEPGRAM_WEBHOOK_USER } from "@/infra/deepgram";

// Tell Vercel the maximum execution time: a long recording's result is uploaded
// within the request (Pro/Enterprise only).
export const maxDuration = 300; // seconds

// Base64 exactly, since Buffer.from(…, "base64") quietly skips characters
// that are not.
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Whether the request carries `Basic deepgram:<secret>`, the credentials
 * getCallbackUrl puts in the URL Deepgram calls back on.
 */
function credentialsMatch(authorization: string | null, secret: string): boolean {
  const match = authorization?.match(/^Basic\s+(\S+)$/i);
  const encoded = match?.[1];
  if (!encoded || encoded.length % 4 !== 0 || !BASE64.test(encoded)) return false;
  const actual = Buffer.from(encoded, "base64");
  const expected = Buffer.from(`${DEEPGRAM_WEBHOOK_USER}:${secret}`);
  return actual.byteLength === expected.byteLength && timingSafeEqual(actual as Uint8Array, expected as Uint8Array);
}

/**
 * A callback we can't use. It fails the job that carries its request id, if
 * any; without one it names no job for certain, so it is only recorded and the
 * timeout job settles the transcript.
 */
async function giveUpOn(rawPayload: unknown, requestId: string | undefined, detail: string) {
  const supabase = createAdminClient();
  if (requestId) {
    await failRequest({ supabase, requestId, message: TRANSCRIPTION_FAILED_MESSAGE, detail });
    return;
  }
  const transcriptId = UuidSchema.safeParse(
    (rawPayload as { metadata?: { extra?: { transcript_id?: unknown } } } | null)?.metadata?.extra?.transcript_id
  ).data;
  await recordFailedEvent(supabase, {
    event_name: "deepgram/webhook_failure",
    event_data: { transcriptId: transcriptId ?? null },
    error_message: detail,
  });
}

export async function POST(request: NextRequest) {
  console.log("[deepgram-webhook] Received callback request");
  // Set once the credentials are right: what the callback names, for saving
  // why it failed.
  let named: NamedCallback | null = null;

  try {
    // Step 1: Verify the Basic Auth credentials our callback URL carries
    const secret = process.env.DEEPGRAM_WEBHOOK_SECRET;
    if (!secret) {
      console.error("[deepgram-webhook] DEEPGRAM_WEBHOOK_SECRET not configured");
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    if (!credentialsMatch(request.headers.get("authorization"), secret)) {
      // The header's value is never logged: it carries the secret.
      console.warn("[deepgram-webhook] Missing or wrong credentials");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    named = {};
    console.log("[deepgram-webhook] Step 1 complete: Credentials verified");

    // Step 2: Parse and validate JSON payload
    console.log("[deepgram-webhook] Step 2: Parsing JSON payload");
    // Keep the body as text: it is stored exactly as Deepgram sent it.
    const rawBody = await request.text();
    let rawPayload;
    try {
      rawPayload = JSON.parse(rawBody);
    } catch {
      // A retry cannot fix a body that is not JSON, and it names no job to fail.
      console.warn("[deepgram-webhook] Body is not JSON");
      await recordCallbackTrouble("deepgram", named, "The callback's body is not JSON");
      return NextResponse.json({ error: 'Invalid payload structure' }, { status: 400 });
    }

    // Deepgram reports a transcription it could not do (corrupt or unsupported
    // audio) with only err_code, err_msg and request_id: no metadata, so no
    // transcript_id. The request_id is the job's engine_request_id.
    const errorCallback = DeepgramErrorCallbackSchema.safeParse(rawPayload);
    if (errorCallback.success) {
      const { request_id: requestId, err_code: errCode, err_msg: errMsg } = errorCallback.data;
      named = { requestId };
      console.warn("[deepgram-webhook] Deepgram could not transcribe:", { requestId, errCode });
      const outcome = await failRequest({
        supabase: createAdminClient(),
        requestId,
        message: engineFailureMessage("deepgram", errMsg),
        detail: JSON.stringify(errorCallback.data),
      });
      if (outcome === "not_ready") {
        // The callback can arrive before the job has stored its request_id:
        // Deepgram retries.
        console.warn("[deepgram-webhook] No job has this request yet:", requestId);
        return NextResponse.json(
          { error: "Job not failed yet" },
          { status: 503, headers: { "Retry-After": "30" } }
        );
      }
      return NextResponse.json({ received: true });
    }

    const payloadParsed = DeepgramWebhookPayloadSchema.safeParse(rawPayload);

    if (!payloadParsed.success) {
      const partialRequestId = typeof rawPayload?.metadata?.request_id === 'string' ? rawPayload.metadata.request_id : undefined;
      console.warn("[deepgram-webhook] Malformed payload:", payloadParsed.error.issues[0]?.message ?? "Invalid input");
      await giveUpOn(rawPayload, partialRequestId, "Malformed Deepgram payload");
      return NextResponse.json({ error: 'Invalid payload structure' }, { status: 400 });
    }

    const payload = payloadParsed.data;
    const requestId = payload.metadata?.request_id;
    const extra = payload.metadata?.extra;
    const transcriptId = extra?.transcript_id;
    const jobId = extra?.job_id;
    const userId = extra?.user_id;
    named = { transcriptId, jobId, requestId };

    console.log("[deepgram-webhook] Step 2 complete:", { requestId, transcriptId, jobId });

    if (!transcriptId || !requestId || !jobId || !userId) {
      // Every request we start names all four (infra/deepgram): one without
      // them can only be from a job started before they were sent.
      console.warn("[deepgram-webhook] Missing transcript_id, job_id, user_id or request_id");
      await giveUpOn(rawPayload, requestId, "Deepgram webhook missing its transcript, job or request id.");
      return NextResponse.json({ error: "Missing transcript_id, job_id, user_id or request_id" }, { status: 400 });
    }

    // Step 3: Store it for its exact job attempt and pass it on
    const outcome = await stageDeepgramResult({
      supabase: createAdminClient(),
      callback: { transcriptId, jobId, requestId, userId },
      rawBody,
    });

    if (outcome === "not_ready") {
      // The job has not saved this request yet; by Deepgram's next try it has.
      return NextResponse.json(
        { error: "Job not ready for this result yet" },
        { status: 503, headers: { "Retry-After": "30" } }
      );
    }
    console.log(`[deepgram-webhook] ${outcome === "passed_on" ? "Passed on" : "Nothing to do for"} transcript: ${transcriptId}, request: ${requestId}`);
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("[deepgram-webhook] ERROR:", error instanceof Error ? error.message : String(error));
    if (named) await recordCallbackTrouble("deepgram", named, error);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
