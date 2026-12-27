/**
 * API Route: POST /api/transcripts
 *
 * Create a new transcript and prepare for media upload.
 * Returns transcript ID and storage path for client-side upload.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/infra/supabase/server'
import { getCurrentUser } from '@/lib/auth/current-user.server'
import { CreateTranscriptBodySchema } from '@/contracts/api'
import { resolveTranscriptionOptions } from '@/contracts/transcription-options'
import { recordingRefusal } from '@/core/transcription/engines/capabilities'
import { createTranscript } from '@/lib/transcripts/create'
import { getAccountChangeError } from '@/lib/auth/account-boundary.server'

export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()

        const user = await getCurrentUser(supabase)
        if (!user) {
            return NextResponse.json(
                { error: 'Unauthorized' },
                { status: 401 }
            )
        }

        // A cookie is shared by tabs; a tab's cached token and displayed user
        // can still be A after another tab signs in as B. Refuse before writing.
        const accountError = getAccountChangeError(request, user.id)
        if (accountError) return NextResponse.json(accountError, { status: 409 })

        // Parse and validate request body
        const parsed = CreateTranscriptBodySchema.safeParse(await request.json())
        if (!parsed.success) {
            return NextResponse.json(
                { error: parsed.error.issues[0]?.message ?? 'Invalid input' },
                { status: 400 }
            )
        }

        // The database refuses it too, but could not say why. An engine for
        // uploads only needs to be told that this is one.
        const { capture_source, transcription_options } = parsed.data
        const refusal = capture_source !== 'file' ? recordingRefusal(resolveTranscriptionOptions(transcription_options)) : null
        if (refusal) return NextResponse.json({ error: refusal }, { status: 400 })

        const result = await createTranscript(supabase, user.id, parsed.data)

        return NextResponse.json(result)
    } catch (error) {
        console.error('[api/transcripts] Unexpected error:', error)
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        )
    }
}
