/**
 * Start Transcription Endpoint
 *
 * Triggers a new transcription job for a transcript.
 * Auth, param extraction, and HTTP mapping only — business logic in core.
 */

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/infra/supabase/server";
import { getCurrentUser } from "@/lib/auth/current-user.server";
import { startTranscription } from "@/lib/transcription/start";
import { getAccountChangeError } from '@/lib/auth/account-boundary.server'
import { StartTranscriptionBodySchema } from '@/contracts/api'

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const supabase = await createClient();

    const user = await getCurrentUser(supabase);
    if (!user) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const accountError = getAccountChangeError(request, user.id)
    if (accountError) return NextResponse.json(accountError, { status: 409 })

    const idempotencyKey = request.headers.get("x-idempotency-key");

    // Most starts send nothing, which the server can hand over as an empty stream.
    // A body that was cut off is refused: read as empty, it would send key terms it asked to leave out.
    const body = StartTranscriptionBodySchema.safeParse(
        request.body ? await request.text().then((sent) => JSON.parse(sent || "{}")).catch(() => null) : {}
    );
    if (!body.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

    const result = await startTranscription({
        supabase,
        transcriptId: id,
        userId: user.id,
        idempotencyKey,
        withoutKeyTerms: body.data.without_key_terms,
    });

    switch (result.outcome) {
        case 'started':
            console.log(`Transcription started for transcript: ${id}, job: ${result.jobId}`);
            return NextResponse.json({ message: "Transcription started", jobId: result.jobId });

        case 'cached':
            return NextResponse.json({ message: "Transcription started", jobId: result.jobId, cached: true });

        case 'conflict':
            return NextResponse.json({ error: "Transcription already in progress" }, { status: 409 });

        case 'rate_limited':
            return NextResponse.json(
                {
                    error: "Rate limit exceeded. Please try again later.",
                    limit: result.limit,
                    current: result.current,
                    retryAfterSeconds: result.retryAfterSeconds,
                },
                {
                    status: 429,
                    headers: { "Retry-After": String(result.retryAfterSeconds) },
                }
            );

        case 'invalid':
            if (result.reason === 'Transcript not found') {
                return NextResponse.json({ error: result.reason }, { status: 404 });
            }
            if (result.reason.includes('Previous transcription attempt failed')) {
                return NextResponse.json(
                    { error: result.reason, jobId: result.jobId, status: result.jobStatus },
                    { status: 409 }
                );
            }
            return NextResponse.json({ error: result.reason }, { status: 400 });

        case 'error':
            return NextResponse.json({ error: result.reason }, { status: 500 });
    }
}
