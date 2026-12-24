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
import type { EngineJobStatus, FetchingEngine, FetchingEngineId, TranscriptionEngine } from '@/core/transcription/engines/types'
import { deleteAssemblyAITranscript, fetchAssemblyAITranscript, startAssemblyAITranscription } from '@/infra/assemblyai'
import { getCallbackUrl, startAsyncTranscription } from '@/infra/deepgram'
import { EngineJobMissingError } from '@/infra/engine-errors'
import { ENGINE_STATUS_TIMEOUT_MS } from '@/infra/engine-timeouts'
import {
    deleteSonioxTranscription,
    fetchSonioxTranscript,
    fetchSonioxTranscription,
    startSonioxTranscription,
} from '@/infra/soniox'

/** Soniox and AssemblyAI name the same four states. */
async function jobStatus(ask: () => Promise<'queued' | 'processing' | 'completed' | 'error'>): Promise<EngineJobStatus> {
    try {
        const status = await ask()
        return status === 'completed' || status === 'error' ? status : 'running'
    } catch (error) {
        if (error instanceof EngineJobMissingError) return 'missing'
        throw error
    }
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

const soniox: FetchingEngine = {
    id: 'soniox',
    start: startSonioxTranscription,
    status: (requestId) =>
        jobStatus(async () => (await fetchSonioxTranscription(requestId, ENGINE_STATUS_TIMEOUT_MS)).transcription.status),
    // Both of its answers: the job names the model, the transcript has the words.
    fetchResult: async (requestId) => {
        const [transcription, transcript] = await Promise.all([
            fetchSonioxTranscription(requestId),
            fetchSonioxTranscript(requestId),
        ])
        return JSON.stringify({ transcription: transcription.raw, transcript: transcript.raw })
    },
    forget: (requestId) => deleteSonioxTranscription(requestId),
    resultToWords: sonioxResultToWords,
}

const assemblyai: FetchingEngine = {
    id: 'assemblyai',
    start: startAssemblyAITranscription,
    status: (requestId) =>
        jobStatus(async () => (await fetchAssemblyAITranscript(requestId, ENGINE_STATUS_TIMEOUT_MS)).transcript.status),
    fetchResult: async (requestId) => {
        const { raw, transcript } = await fetchAssemblyAITranscript(requestId)
        // A transcript said to be completed but is not would store nothing usable.
        if (transcript.status !== 'completed') {
            throw new Error(`AssemblyAI transcript ${requestId} is ${transcript.status}, not completed`)
        }
        return JSON.stringify(raw)
    },
    forget: (requestId) => deleteAssemblyAITranscript(requestId),
    resultToWords: assemblyaiResultToWords,
}

const FETCHING_ENGINES: Record<FetchingEngineId, FetchingEngine> = { soniox, assemblyai }
const ENGINES: Record<TranscriptionEngine['id'], TranscriptionEngine> = { deepgram, ...FETCHING_ENGINES }

export const getFetchingEngine = (id: FetchingEngineId): FetchingEngine => FETCHING_ENGINES[id]

/** The engine of this name; refuses a name that is not one of ours. */
export function getEngine(id: unknown): TranscriptionEngine {
    const parsed = TranscriptionEngineSchema.safeParse(id)
    if (!parsed.success) {
        throw new Error(`Unknown transcription engine: ${String(id)}`)
    }
    return ENGINES[parsed.data]
}
