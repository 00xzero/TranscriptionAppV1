import { z } from 'zod'

// Speechmatics' batch API (https://docs.speechmatics.com/api-ref/batch), as far
// as we read it. Parsing keeps only the fields named here; the stored file
// keeps the whole transcript as Speechmatics sent it.

// GET /v2/jobs/{id}. Its answer also repeats all we sent with the job, our
// callback secret and the link to the audio included, so nothing else of it may
// be kept or shown.
export const SpeechmaticsJobSchema = z.object({
  job: z.object({
    status: z.enum(['running', 'done', 'rejected', 'deleted', 'expired']),
    errors: z.array(z.object({ message: z.string() })).nullish(),
  }),
})

// POST /v2/jobs answers with the new job's id.
export const SpeechmaticsCreateResponseSchema = z.object({ id: z.string().min(1) })

// What it says when it refuses a request.
export const SpeechmaticsErrorSchema = z.object({ error: z.string().optional(), detail: z.string().optional() })

// A word or a punctuation mark, with its times in seconds. `speaker` is "S1",
// "S2"…, or "UU" when it has none.
const SpeechmaticsResultSchema = z.object({
  type: z.string(),
  start_time: z.number(),
  end_time: z.number(),
  attaches_to: z.enum(['previous', 'next', 'both', 'none']).optional(),
  is_eos: z.boolean().optional(),
  alternatives: z.array(z.object({
    content: z.string(),
    language: z.string().optional(),
    speaker: z.string().optional(),
    confidence: z.number().optional(),
  })).min(1),
})

// GET /v2/jobs/{id}/transcript?format=json-v2
export const SpeechmaticsTranscriptSchema = z.object({
  metadata: z.object({
    transcription_config: z.object({ model: z.string().optional() }).optional(),
    language_pack_info: z.object({
      // What goes between two words: nothing in Japanese.
      word_delimiter: z.string().optional(),
      // For a transcript in several languages.
      per_language_word_delimiters: z.record(z.string(), z.string()).optional(),
    }).optional(),
  }),
  results: z.array(SpeechmaticsResultSchema),
})

// How it ended, added to our callback address beside the job's `id`. The body is empty.
export const SpeechmaticsCallbackSchema = z.object({
  id: z.string().min(1),
  status: z.enum(['success', 'error', 'fetch_error', 'trim_error']),
})

export type SpeechmaticsJob = z.infer<typeof SpeechmaticsJobSchema>['job']
