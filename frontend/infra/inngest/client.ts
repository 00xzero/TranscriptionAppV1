/**
 * Inngest Client
 *
 * Central client instance for sending and receiving events.
 * Used by both API routes and background functions.
 */

import { Inngest } from "inngest";
import type { SendEventPayload, SendEventBaseOutput } from "inngest";
import type { TranscriptionEvents } from "@/lib/inngest/events";

type TranscriptionEventPayload = {
    [Name in keyof TranscriptionEvents]: {
        name: Name;
        data: TranscriptionEvents[Name]["data"];
        /** Deduplicates sends of the same event (for 24 hours). */
        id?: string;
    };
}[keyof TranscriptionEvents];

// Dev mode accepts unsigned calls to /api/inngest, so a deployment never runs
// in it, even with INNGEST_DEV=1 copied over from .env.example.
const isDeployed = process.env.VERCEL_ENV === "production" || process.env.VERCEL_ENV === "preview";

export const inngest = new Inngest({
    id: "transcription-app",
    isDev: !isDeployed && (process.env.INNGEST_DEV === "1" || process.env.NODE_ENV === "development"),
});

export function sendInngestEvent(
    payload: TranscriptionEventPayload | TranscriptionEventPayload[]
): Promise<SendEventBaseOutput> {
    return inngest.send(payload as SendEventPayload);
}
