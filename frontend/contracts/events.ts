import { z } from 'zod'
import { UuidSchema } from './primitives'
import { SavedTranscriptionOptionsSchema } from './transcription-options'

export const TranscriptionRequestedDataSchema = z.object({
  transcriptId: UuidSchema,
  jobId: UuidSchema,
  userId: UuidSchema,
  keyTerms: z.array(z.string()).optional(),
  // Optional for events sent before the options existed: read it through
  // resolveTranscriptionOptions.
  transcriptionOptions: SavedTranscriptionOptionsSchema.optional(),
})

// Preparation forwards its payload unchanged to transcription/requested.
export const MediaPrepareRequestedDataSchema = TranscriptionRequestedDataSchema

export const TranscriptionWebhookDataSchema = z.object({
  transcriptId: UuidSchema,
  jobId: UuidSchema,
  requestId: z.string(),
})

export const TranscriptionCompletedDataSchema = z.object({
  transcriptId: UuidSchema,
  jobId: UuidSchema,
  duration: z.number(),
})

export const TranscriptionFailedDataSchema = z.object({
  transcriptId: UuidSchema,
  // The attempt that failed. Never guessed: a newer one may be running.
  jobId: UuidSchema,
  // The cause, for us; kept in the job's error_detail.
  error: z.string(),
  errorType: z.enum(['keyterm_error', 'transcription_error']),
  // What the person is told; a general sentence when left out.
  message: z.string().optional(),
})

// The callback of an engine that only says a job has ended (every one but
// Deepgram), passed on by its route: the exact job attempt it belongs to, the
// engine's id for the job and how the engine says it ended.
export const FetchingEngineCallbackDataSchema = z.object({
  transcriptId: UuidSchema,
  jobId: UuidSchema,
  // An engine whose failure callback names another id than the start gave
  // (ElevenLabs) has that one here when it failed: jobs.engine_failure_id.
  requestId: z.string().min(1),
  status: z.enum(['completed', 'error']),
  // Why it failed, from an engine that can't be asked afterwards.
  reason: z.string().optional(),
})

const deepgramJob = { transcriptId: UuidSchema, jobId: UuidSchema, userId: UuidSchema }

// What became of a Deepgram callback, for the exact job and owner in the
// address Deepgram was given. `stored`: its result is at the job's own key.
// Otherwise there is none, and only the request named has failed.
export const DeepgramCallbackDataSchema = z.discriminatedUnion('outcome', [
  z.object({ ...deepgramJob, outcome: z.literal('stored') }),
  z.object({ ...deepgramJob, outcome: z.literal('failed'), requestId: z.string().min(1), reason: z.string(), code: z.string().optional() }),
  z.object({ ...deepgramJob, outcome: z.literal('too_large'), requestId: z.string().min(1) }),
])

export const WaveformRequestedDataSchema = z.object({
  transcriptId: UuidSchema,
  userId: UuidSchema,
  sourceObjectKey: z.string().min(1),
  // Which retry this is (transcripts.waveform_retries); left out for the first request.
  retry: z.number().int().optional(),
})

// Someone has deleted their account: it is marked, and its data is to go.
export const AccountDeleteRequestedDataSchema = z.object({ userId: UuidSchema })

export type TranscriptionRequestedData = z.infer<typeof TranscriptionRequestedDataSchema>
export type MediaPrepareRequestedData = z.infer<typeof MediaPrepareRequestedDataSchema>
export type TranscriptionWebhookData = z.infer<typeof TranscriptionWebhookDataSchema>
export type TranscriptionCompletedData = z.infer<typeof TranscriptionCompletedDataSchema>
export type TranscriptionFailedData = z.infer<typeof TranscriptionFailedDataSchema>
export type WaveformRequestedData = z.infer<typeof WaveformRequestedDataSchema>
export type FetchingEngineCallbackData = z.infer<typeof FetchingEngineCallbackDataSchema>
export type DeepgramCallbackData = z.infer<typeof DeepgramCallbackDataSchema>
export type AccountDeleteRequestedData = z.infer<typeof AccountDeleteRequestedDataSchema>
