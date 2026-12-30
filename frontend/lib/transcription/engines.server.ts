/**
 * The transcription engines, by name: the one place that maps an engine to its
 * code. Server-only, since starting a job uses the engine's API key; what an
 * engine can do, for the browser, is in core/transcription/engines/capabilities.ts.
 */

import 'server-only'

import { timingSafeEqual } from 'crypto'
import { AssemblyAICallbackSchema } from '@/contracts/assemblyai'
import { ElevenLabsCallbackSchema } from '@/contracts/elevenlabs'
import { SonioxCallbackSchema } from '@/contracts/soniox'
import { SpeechmaticsCallbackSchema } from '@/contracts/speechmatics'
import { TranscriptionEngineSchema } from '@/contracts/transcription-options'
import { withoutAddresses } from '@/core/transcription/diagnosis'
import { assemblyaiResultToWords } from '@/core/transcription/engines/assemblyai-words'
import { deepgramResultToWords } from '@/core/transcription/engines/deepgram-words'
import { elevenlabsResultToWords } from '@/core/transcription/engines/elevenlabs-words'
import { sonioxResultToWords } from '@/core/transcription/engines/soniox-words'
import { speechmaticsResultToWords } from '@/core/transcription/engines/speechmatics-words'
import type { EngineJobStatus, FetchingEngine, FetchingEngineId, ReceivedCallback, TranscriptionEngine } from '@/core/transcription/engines/types'
import {
    ASSEMBLYAI_WEBHOOK_AUTH_HEADER,
    deleteAssemblyAITranscript,
    fetchAssemblyAITranscript,
    startAssemblyAITranscription,
} from '@/infra/assemblyai'
import { assertReceiverReady, getCallbackUrl, startAsyncTranscription } from '@/infra/deepgram'
import {
    deleteElevenLabsTranscript,
    fetchElevenLabsTranscript,
    hasElevenLabsTranscript,
    isElevenLabsSignature,
    startElevenLabsTranscription,
} from '@/infra/elevenlabs'
import { EngineJobMissingError } from '@/infra/engine-errors'
import { ENGINE_STATUS_TIMEOUT_MS } from '@/infra/engine-timeouts'
import {
    SONIOX_WEBHOOK_AUTH_HEADER,
    deleteSonioxTranscription,
    fetchSonioxTranscript,
    fetchSonioxTranscription,
    startSonioxTranscription,
} from '@/infra/soniox'
import {
    SPEECHMATICS_WEBHOOK_AUTH_HEADER,
    deleteSpeechmaticsJob,
    fetchSpeechmaticsJob,
    fetchSpeechmaticsTranscript,
    startSpeechmaticsTranscription,
} from '@/infra/speechmatics'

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

/** Whether this header carries our secret, as the start asked the engine to send it. */
function carriesBearer({ headers }: ReceivedCallback, header: string, secret: string): boolean {
    const expected = Buffer.from(`Bearer ${secret}`)
    const actual = Buffer.from(headers.get(header) ?? '')
    return actual.length === expected.length && timingSafeEqual(actual as Uint8Array, expected as Uint8Array)
}

/** The exact job attempt, named in the callback address the start gave the engine. */
const attemptInAddress = ({ query }: ReceivedCallback) => ({
    transcriptId: query.get('transcript_id'),
    jobId: query.get('job_id'),
})

const deepgram: TranscriptionEngine = {
    id: 'deepgram',
    start: ({ mediaUrl, transcriptId, jobId, userId, keyTerms, options }) =>
        startAsyncTranscription({
            mediaUrl,
            callbackUrl: getCallbackUrl({ userId, transcriptId, jobId }),
            transcriptId,
            jobId,
            userId,
            keyTerms,
            transcription: options,
        }),
    assertReady: assertReceiverReady,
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
    keepsFailedJobs: true,
    // From the job alone: the transcript endpoint serves completed jobs only.
    fetchFailure: async (requestId) => {
        const { transcription } = await fetchSonioxTranscription(requestId)
        return {
            reason: transcription.error_message || transcription.error_type || null,
            detail: JSON.stringify({ error_type: transcription.error_type, error_message: transcription.error_message }),
        }
    },
    callback: {
        secretName: 'SONIOX_WEBHOOK_SECRET',
        isAuthentic: (received, secret) => carriesBearer(received, SONIOX_WEBHOOK_AUTH_HEADER, secret),
        read: (received) => {
            const { data } = SonioxCallbackSchema.safeParse(received.body)
            return { ...attemptInAddress(received), requestId: data?.id, status: data?.status }
        },
    },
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
    keepsFailedJobs: true,
    fetchFailure: async (requestId) => {
        const { transcript } = await fetchAssemblyAITranscript(requestId)
        return {
            reason: transcript.error || null,
            detail: JSON.stringify({ status: transcript.status, error: transcript.error ?? null }),
        }
    },
    callback: {
        secretName: 'ASSEMBLYAI_WEBHOOK_SECRET',
        isAuthentic: (received, secret) => carriesBearer(received, ASSEMBLYAI_WEBHOOK_AUTH_HEADER, secret),
        read: (received) => {
            const { data } = AssemblyAICallbackSchema.safeParse(received.body)
            return { ...attemptInAddress(received), requestId: data?.transcript_id, status: data?.status }
        },
    },
    resultToWords: assemblyaiResultToWords,
}

const elevenlabs: FetchingEngine = {
    id: 'elevenlabs',
    start: startElevenLabsTranscription,
    // It can't be told from one that failed or was deleted, so one that isn't
    // there is taken to be running and waited for until our own time limit.
    status: async (requestId) => await hasElevenLabsTranscript(requestId) ? 'completed' : 'running',
    fetchResult: async (requestId) => JSON.stringify((await fetchElevenLabsTranscript(requestId)).raw),
    forget: deleteElevenLabsTranscript,
    keepsFailedJobs: false,
    // Only the callback says why.
    fetchFailure: async (_failureId, told) => ({ reason: told ?? null, detail: JSON.stringify({ error_message: told ?? null }) }),
    callback: {
        secretName: 'ELEVENLABS_WEBHOOK_SECRET',
        isAuthentic: ({ headers, rawBody }, secret) => isElevenLabsSignature(headers.get('elevenlabs-signature'), rawBody, secret),
        // Its address is the account's, so the job is named in what we sent with the start.
        read: ({ body }) => {
            const { data: callback } = ElevenLabsCallbackSchema.safeParse(body)
            if (!callback) return {}
            const failed = callback.type === 'webhook_error'
            const ours = failed ? callback.webhook_metadata : callback.data.webhook_metadata
            return {
                transcriptId: ours?.transcript_id,
                jobId: ours?.job_id,
                ...(failed
                    ? { requestId: callback.request_id, status: 'error', reason: withoutAddresses(callback.error_message ?? '') || undefined }
                    : { requestId: callback.data.transcription.transcription_id, status: 'completed' }),
            }
        },
    },
    resultToWords: elevenlabsResultToWords,
}

const SPEECHMATICS_STATUSES = {
    running: 'running',
    done: 'completed',
    rejected: 'error',
    deleted: 'missing',
    expired: 'missing',
} as const satisfies Record<string, EngineJobStatus>

const speechmatics: FetchingEngine = {
    id: 'speechmatics',
    start: startSpeechmaticsTranscription,
    status: async (requestId) => {
        try {
            return SPEECHMATICS_STATUSES[(await fetchSpeechmaticsJob(requestId)).status]
        } catch (error) {
            if (error instanceof EngineJobMissingError) return 'missing'
            throw error
        }
    },
    fetchResult: async (requestId) => JSON.stringify(await fetchSpeechmaticsTranscript(requestId)),
    forget: deleteSpeechmaticsJob,
    keepsFailedJobs: true,
    fetchFailure: async (requestId) => {
        const { status, errors } = await fetchSpeechmaticsJob(requestId)
        return { reason: errors.join('; ') || null, detail: JSON.stringify({ status, errors }) }
    },
    callback: {
        secretName: 'SPEECHMATICS_WEBHOOK_SECRET',
        isAuthentic: (received, secret) => carriesBearer(received, SPEECHMATICS_WEBHOOK_AUTH_HEADER, secret),
        // All in the address: it adds the job's id and how it ended to ours, and sends no body.
        read: (received) => {
            const { data } = SpeechmaticsCallbackSchema.safeParse(Object.fromEntries(received.query))
            return {
                ...attemptInAddress(received),
                requestId: data?.id,
                status: data && (data.status === 'success' ? 'completed' : 'error'),
            }
        },
    },
    resultToWords: speechmaticsResultToWords,
}

const FETCHING_ENGINES: Record<FetchingEngineId, FetchingEngine> = { soniox, assemblyai, elevenlabs, speechmatics }
const ENGINES: Record<TranscriptionEngine['id'], TranscriptionEngine> = { deepgram, ...FETCHING_ENGINES }

export const fetchingEngines: readonly FetchingEngine[] = Object.values(FETCHING_ENGINES)

export const getFetchingEngine = (id: FetchingEngineId): FetchingEngine => FETCHING_ENGINES[id]

/** The engine of this name; refuses a name that is not one of ours. */
export function getEngine(id: unknown): TranscriptionEngine {
    const parsed = TranscriptionEngineSchema.safeParse(id)
    if (!parsed.success) {
        throw new Error(`Unknown transcription engine: ${String(id)}`)
    }
    return ENGINES[parsed.data]
}
