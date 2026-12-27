import { z } from 'zod'

// ElevenLabs' speech to text (https://elevenlabs.io/docs/api-reference/speech-to-text),
// as far as we read it. Parsing keeps only the fields named here; the stored
// file keeps everything ElevenLabs sent.

// A word, the space between two, or a sound such as (laughter), with its times
// in seconds. `speaker_id` is "speaker_0", "speaker_1"… when speakers were asked for.
export const ElevenLabsWordSchema = z.object({
  text: z.string(),
  type: z.enum(['word', 'spacing', 'audio_event']),
  start: z.number().nullable().optional(),
  end: z.number().nullable().optional(),
  speaker_id: z.string().nullable().optional(),
  // The natural logarithm of how likely it finds the word: 0 is certain.
  logprob: z.number(),
})

// GET /v1/speech-to-text/transcripts/{id}. It answers only once the transcript is made.
export const ElevenLabsTranscriptSchema = z.object({
  text: z.string(),
  words: z.array(ElevenLabsWordSchema),
})

// POST /v1/speech-to-text answers with two ids. `transcription_id` is the
// transcript's, to fetch and delete it by; `request_id` is the only one a
// callback about a failure names.
export const ElevenLabsCreateResponseSchema = z.object({
  request_id: z.string().min(1),
  transcription_id: z.string().min(1),
})

// Ours, sent with the start and returned with the callback.
const WebhookMetadataSchema = z.object({ transcript_id: z.string(), job_id: z.string() }).nullable().optional().catch(null)

// The webhook body: the whole transcript, of which we read only the ids, or why there is none.
export const ElevenLabsCallbackSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('speech_to_text_transcription'),
    data: z.object({
      webhook_metadata: WebhookMetadataSchema,
      transcription: z.object({ transcription_id: z.string().min(1) }),
    }),
  }),
  z.object({
    type: z.literal('webhook_error'),
    request_id: z.string().min(1),
    error_message: z.string().nullable().optional(),
    webhook_metadata: WebhookMetadataSchema,
  }),
])

export type ElevenLabsWord = z.infer<typeof ElevenLabsWordSchema>
export type ElevenLabsTranscript = z.infer<typeof ElevenLabsTranscriptSchema>
