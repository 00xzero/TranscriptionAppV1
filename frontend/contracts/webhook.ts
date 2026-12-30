import { z } from 'zod'
import { DeepgramCallbackDataSchema } from './events'
import { UuidSchema } from './primitives'

export const DeepgramWordSchema = z.object({
  word: z.string(),
  start: z.number(),
  end: z.number(),
  confidence: z.number(),
  speaker: z.number().optional(),
  speaker_confidence: z.number().optional(),
  punctuated_word: z.string().optional(),
})

export const DeepgramUtteranceSchema = z.object({
  start: z.number(),
  end: z.number(),
  transcript: z.string(),
  words: z.array(DeepgramWordSchema),
})

export const DeepgramSentenceSchema = z.object({
  text: z.string(),
  start: z.number(),
  end: z.number(),
})

export const DeepgramParagraphSchema = z.object({
  sentences: z.array(DeepgramSentenceSchema),
  // Absent when the transcript was made without speaker detection.
  speaker: z.number().optional(),
  num_words: z.number(),
  start: z.number(),
  end: z.number(),
})

// For startAsyncTranscription() response (infra/deepgram/index.ts)
export const DeepgramAsyncResponseSchema = z.object({
  request_id: z.string(),
})

// For webhook callback payload — uses metadata.request_id, not top-level
// alternatives includes optional utterances (legacy position, handled by handle-transcription-webhook.ts:146)
export const DeepgramWebhookPayloadSchema = z.object({
  request_id: z.string().optional(), // top-level may be present but handler uses metadata.request_id
  metadata: z.object({
    request_id: z.string().min(1).optional(),
    duration: z.number().optional(),
    channels: z.number().optional(),
    models: z.array(z.string()).optional(),
    // extra is validated structurally: the ids we send must be UUIDs when present.
    // job_id names the exact job attempt; user_id the folder its result goes in.
    extra: z.object({
      transcript_id: UuidSchema.optional(),
      job_id: UuidSchema.optional(),
      user_id: UuidSchema.optional(),
    }).catchall(z.string().optional()).optional(),
  }).optional(),
  results: z.object({
    channels: z.array(z.object({
      alternatives: z.array(z.object({
        transcript: z.string().optional(),
        words: z.array(DeepgramWordSchema).optional(),
        utterances: z.array(DeepgramUtteranceSchema).optional(), // legacy — earmarked for deprecation
        paragraphs: z.object({
          transcript: z.string().optional(),
          paragraphs: z.array(DeepgramParagraphSchema),
        }).optional(),
      })).optional(),
    })).optional(),
    utterances: z.array(DeepgramUtteranceSchema).optional(), // standard position
  }).optional(),
})

// What the Supabase function that receives Deepgram's callbacks tells the app
// (infra/supabase/functions/deepgram-results). `unreadable`: neither a result of
// the job in the address nor a failure Deepgram reports.
export const DeepgramNoteSchema = z.discriminatedUnion('outcome', [
  ...DeepgramCallbackDataSchema.options,
  z.object({ transcriptId: UuidSchema, jobId: UuidSchema, userId: UuidSchema, outcome: z.literal('unreadable') }),
])

// Re-export inferred types
export type DeepgramAsyncResponse = z.infer<typeof DeepgramAsyncResponseSchema>
export type DeepgramWebhookPayload = z.infer<typeof DeepgramWebhookPayloadSchema>
export type DeepgramWord = z.infer<typeof DeepgramWordSchema>
export type DeepgramUtterance = z.infer<typeof DeepgramUtteranceSchema>
export type DeepgramSentence = z.infer<typeof DeepgramSentenceSchema>
export type DeepgramParagraph = z.infer<typeof DeepgramParagraphSchema>
