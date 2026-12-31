import { z } from 'zod'

export const WAVEFORM_ARTIFACT_VERSION = 1

/** The peaks file in Storage. One that doesn't fit is damaged, and is made again. */
export const WaveformArtifactSchema = z.object({
  version: z.literal(WAVEFORM_ARTIFACT_VERSION),
  duration_seconds: z.number(),
  points_per_second: z.number(),
  peaks: z.array(z.number()),
})

export type WaveformArtifact = z.infer<typeof WaveformArtifactSchema>
