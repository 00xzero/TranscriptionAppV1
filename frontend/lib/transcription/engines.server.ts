/**
 * The transcription engines, by name: the one place that maps an engine to its
 * code. Server-only, since starting a job uses the engine's API key; what an
 * engine can do, for the browser, is in core/transcription/engines/capabilities.ts.
 */

import 'server-only'

import { TranscriptionEngineSchema } from '@/contracts/transcription-options'
import { assemblyaiResultToWords } from '@/core/transcription/engines/assemblyai-words'
import { deepgramResultToWords } from '@/core/transcription/engines/deepgram-words'
import { sonioxResultToWords } from '@/core/transcription/engines/soniox-words'
import type { EngineJobStatus, TranscriptionEngine } from '@/core/transcription/engines/types'
import { fetchAssemblyAITranscript, startAssemblyAITranscription } from '@/infra/assemblyai'
import { getCallbackUrl, startAsyncTranscription } from '@/infra/deepgram'
import { ENGINE_STATUS_TIMEOUT_MS } from '@/infra/engine-timeouts'
import { fetchSonioxTranscription, startSonioxTranscription } from '@/infra/soniox'

/** Soniox and AssemblyAI name the same four states. */
function jobStatus(status: 'queued' | 'processing' | 'completed' | 'error'): EngineJobStatus {
    return status === 'completed' || status === 'error' ? status : 'running'
}

const deepgram: TranscriptionEngine = {
    id: 'deepgram',
    start: ({ mediaUrl, transcriptId, jobId, userId, keyTerms, options }) =>
        startAsyncTranscription({
            mediaUrl,
            callbackUrl: getCallbackUrl(),
            transcriptId,
            jobId,
            userId,
            keyTerms,
            transcription: options,
        }),
    resultToWords: deepgramResultToWords,
}

const soniox: TranscriptionEngine = {
    id: 'soniox',
    start: startSonioxTranscription,
    status: async (requestId) =>
        jobStatus((await fetchSonioxTranscription(requestId, ENGINE_STATUS_TIMEOUT_MS)).transcription.status),
    resultToWords: sonioxResultToWords,
}

const assemblyai: TranscriptionEngine = {
    id: 'assemblyai',
    start: startAssemblyAITranscription,
    status: async (requestId) =>
        jobStatus((await fetchAssemblyAITranscript(requestId, ENGINE_STATUS_TIMEOUT_MS)).transcript.status),
    resultToWords: assemblyaiResultToWords,
}

const ENGINES: Record<TranscriptionEngine['id'], TranscriptionEngine> = { deepgram, soniox, assemblyai }

/** The engine of this name; refuses a name that is not one of ours. */
export function getEngine(id: unknown): TranscriptionEngine {
    const parsed = TranscriptionEngineSchema.safeParse(id)
    if (!parsed.success) {
        throw new Error(`Unknown transcription engine: ${String(id)}`)
    }
    return ENGINES[parsed.data]
}
