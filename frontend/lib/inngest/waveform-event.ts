import type { WaveformRequestedData } from "@/contracts/events";

const HOUR_MS = 60 * 60_000;
/**
 * How long after the last change automatic retry 1, 2 and 3 come. After those
 * the file itself is the trouble, and only a person can ask again.
 */
export const WAVEFORM_RETRY_AFTER_MS = [1 * HOUR_MS, 6 * HOUR_MS, 24 * HOUR_MS];

/** One event per file and retry: a second send of the same one is dropped by Inngest. */
export function waveformRequestedEvent({ transcriptId, userId, sourceObjectKey, retry = 0 }: WaveformRequestedData) {
    return {
        name: "waveform/requested" as const,
        id: `waveform:${transcriptId}:${sourceObjectKey}${retry > 0 ? `:retry:${retry}` : ""}`,
        data: { transcriptId, userId, sourceObjectKey, ...(retry > 0 && { retry }) },
    };
}
