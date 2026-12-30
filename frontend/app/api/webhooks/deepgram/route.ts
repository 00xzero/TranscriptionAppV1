/**
 * Takes the notes about Deepgram's results. Deepgram itself never calls here:
 * it sends its whole result, which can be more than this server accepts, to the
 * Supabase function in infra/supabase/functions/deepgram-results. That stores the
 * result at the job's own key and sends this note, with the credentials
 * Deepgram's callback carried.
 *
 * The note goes on to Inngest (handle-deepgram-callback), which has retries of
 * its own. No Storage or database work here, except to record a callback that
 * could not be used. Until it answers 200 the function has Deepgram send the
 * result again, so a note is never lost quietly.
 */

import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { DeepgramNoteSchema } from "@/contracts/webhook";
import { sendInngestEvent } from "@/infra/inngest/client";
import { DEEPGRAM_WEBHOOK_USER } from "@/infra/deepgram";
import { recordCallbackTrouble } from "@/lib/transcription/callback-trouble.server";

// Base64 exactly, since Buffer.from(…, "base64") quietly skips characters
// that are not.
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Whether the request carries `Basic deepgram:<secret>`. */
function credentialsMatch(authorization: string | null, secret: string): boolean {
  const match = authorization?.match(/^Basic\s+(\S+)$/i);
  const encoded = match?.[1];
  if (!encoded || encoded.length % 4 !== 0 || !BASE64.test(encoded)) return false;
  const actual = Buffer.from(encoded, "base64");
  const expected = Buffer.from(`${DEEPGRAM_WEBHOOK_USER}:${secret}`);
  return actual.byteLength === expected.byteLength && timingSafeEqual(actual as Uint8Array, expected as Uint8Array);
}

/** The answer to a request without our credentials; null when it has them. */
function refusal(request: NextRequest): NextResponse | null {
  const secret = process.env.DEEPGRAM_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[deepgram-webhook] DEEPGRAM_WEBHOOK_SECRET not configured");
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }
  if (credentialsMatch(request.headers.get("authorization"), secret)) return null;
  // The header's value is never logged: it carries the secret.
  console.warn("[deepgram-webhook] Missing or wrong credentials");
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

/** Whether a note would be taken: the function asks before Deepgram is paid. */
export async function GET(request: NextRequest) {
  return refusal(request) ?? NextResponse.json({ received: true });
}

export async function POST(request: NextRequest) {
  const refused = refusal(request);
  if (refused) return refused;

  const { data: note } = DeepgramNoteSchema.safeParse(await request.json().catch(() => undefined));
  if (!note) {
    // Our own function wrote it, so the two are not the same version.
    await recordCallbackTrouble("deepgram", {}, "The note is not one we know");
    return NextResponse.json({ error: "Invalid payload structure" }, { status: 400 });
  }

  const { transcriptId, jobId } = note;
  if (note.outcome === "unreadable") {
    await recordCallbackTrouble("deepgram", { transcriptId, jobId }, "Deepgram's callback was not a result of its job");
    return NextResponse.json({ received: true });
  }

  try {
    const about = note.outcome === "stored" ? "stored" : `${note.outcome}:${note.requestId}`;
    // A redelivery becomes the same event.
    await sendInngestEvent({ name: "deepgram/callback", id: `deepgram-callback:${jobId}:${about}`, data: note });
  } catch (error) {
    console.error("[deepgram-webhook] Failed to pass the note on:", error instanceof Error ? error.message : error);
    await recordCallbackTrouble("deepgram", { transcriptId, jobId }, error);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
  console.log(`[deepgram-webhook] ${note.outcome} for job ${jobId}`);
  return NextResponse.json({ received: true });
}
