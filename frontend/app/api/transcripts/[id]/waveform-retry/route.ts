/**
 * POST /api/transcripts/[id]/waveform-retry — asks again for a waveform that
 * failed or never came. Answers with where it stands (WaveformRetryResponse).
 * `?on=open` is the editor asking by itself, which it may do only a few times.
 */

import { NextRequest, NextResponse } from 'next/server'
import type { WaveformRetryResponse } from '@/contracts/api'
import { createAdminClient } from '@/infra/supabase/admin'
import { createClient } from '@/infra/supabase/server'
import { getAccountChangeError } from '@/lib/auth/account-boundary.server'
import { getCurrentUser } from '@/lib/auth/current-user.server'
import { retryWaveform } from '@/lib/media/retry-waveform.server'

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params
        const user = await getCurrentUser(await createClient())
        if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

        const accountError = getAccountChangeError(request, user.id)
        if (accountError) return NextResponse.json(accountError, { status: 409 })

        const result = await retryWaveform(createAdminClient(), { transcriptId: id, userId: user.id },
            request.nextUrl.searchParams.get('on') === 'open')
        switch (result.outcome) {
            case 'status':
                return NextResponse.json({ status: result.status } satisfies WaveformRetryResponse)
            case 'not_found':
                return NextResponse.json({ error: 'Transcript not found' }, { status: 404 })
            case 'not_possible':
                return NextResponse.json({ error: 'This transcript is not finished' }, { status: 409 })
        }
    } catch (error) {
        console.error('[waveform-retry] Unexpected error:', error)
        return NextResponse.json({ error: 'Could not ask for the waveform' }, { status: 500 })
    }
}
