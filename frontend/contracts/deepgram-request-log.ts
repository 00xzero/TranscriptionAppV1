import { z } from 'zod'

// Deepgram's request log (GET /v1/projects/{id}/requests), as far as we read
// it. `callback` is not in Deepgram's docs: its fields are what the log was
// seen to answer in December 2026, so each may be missing.

export const DeepgramLoggedRequestSchema = z.object({
  request_id: z.string(),
  created: z.string(),
  // The address we called, with every option: it can hold key terms and our
  // callback's secret, so it is read for our own ids and never passed on.
  path: z.string().nullable().optional(),
  // Missing while Deepgram is still working. `code` is Deepgram's answer to us.
  response: z.object({ code: z.number().nullable().optional() }).nullable().optional(),
  callback: z.object({
    attempts: z.number().nullable().optional(),
    // What our app answered last; missing when nothing answered.
    code: z.number().nullable().optional(),
    // When it was delivered; missing when it was not.
    completed: z.string().nullable().optional(),
  }).nullable().optional(),
})

export const DeepgramProjectsSchema = z.object({
  projects: z.array(z.object({ project_id: z.string() })),
})

export const DeepgramRequestPageSchema = z.object({
  requests: z.array(DeepgramLoggedRequestSchema),
})

export type DeepgramLoggedRequest = z.infer<typeof DeepgramLoggedRequestSchema>
