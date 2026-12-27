/**
 * The callback route of every engine whose result is fetched (Soniox,
 * AssemblyAI, ElevenLabs, Speechmatics). Deepgram's callback brings the whole result, so it has a route
 * of its own beside this one.
 *
 * What differs between engines, how a callback proves it is genuine and where
 * it names its job, is in lib/transcription/engines.server.ts. This route
 * checks the callback and passes it to Inngest, whose handler fetches, stores
 * and cleans up with retries of its own (lib/inngest/fetching-engine-callback.ts).
 * It does no Storage or database work, so it answers well within the 10 seconds
 * AssemblyAI allows.
 */

import { NextRequest, NextResponse } from "next/server";
import { UuidSchema } from "@/contracts/primitives";
import type { ReceivedCallback } from "@/core/transcription/engines/types";
import { sendInngestEvent } from "@/infra/inngest/client";
import { recordCallbackTrouble } from "@/lib/transcription/callback-trouble.server";
import { fetchingEngines } from "@/lib/transcription/engines.server";

/** An engine's reason for a failure is a sentence; an event is no place for more. */
const MAX_REASON = 1000;

async function receive(request: NextRequest): Promise<ReceivedCallback> {
  const rawBody = await request.text();
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    // Left undefined.
  }
  return { headers: request.headers, query: request.nextUrl.searchParams, rawBody, body };
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ engine: string }> }) {
  const { engine: name } = await params;
  const source = fetchingEngines.find(({ id }) => id === name);
  if (!source) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { id: engine, callback } = source;
  const log = `[${engine}-webhook]`;

  const secret = process.env[callback.secretName];
  if (!secret) {
    console.error(`${log} ${callback.secretName} not configured`);
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  const received = await receive(request);
  if (!callback.isAuthentic(received, secret)) {
    console.warn(`${log} Missing or wrong secret`);
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // A body or address that is wrong now is wrong on every retry.
  const contents = callback.read(received);
  const { requestId, status, reason } = contents;
  const { data: transcriptId } = UuidSchema.safeParse(contents.transcriptId);
  const { data: jobId } = UuidSchema.safeParse(contents.jobId);
  if (!transcriptId || !jobId || !requestId || !status) {
    console.warn(`${log} Malformed callback`, { transcriptId: !!transcriptId, jobId: !!jobId, requestId: !!requestId, status: !!status });
    await recordCallbackTrouble(engine, { transcriptId, jobId, requestId }, received.rawBody !== "" && received.body === undefined
      ? "The callback's body is not JSON"
      : "The callback's address or body is not one we know");
    return NextResponse.json({ error: "Invalid payload structure" }, { status: 400 });
  }

  try {
    await sendInngestEvent({
      name: `${engine}/callback`,
      // A redelivery of the same callback becomes the same event.
      id: `${engine}-callback:${requestId}:${status}`,
      data: { transcriptId, jobId, requestId, status, ...(reason ? { reason: reason.slice(0, MAX_REASON) } : {}) },
    });
  } catch (error) {
    // An engine retries a callback that is not acknowledged.
    console.error(`${log} Failed to pass the callback on:`, error instanceof Error ? error.message : error);
    await recordCallbackTrouble(engine, { transcriptId, jobId, requestId }, error);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }

  console.log(`${log} ${status} for job ${jobId}, request ${requestId}`);
  return NextResponse.json({ received: true });
}
