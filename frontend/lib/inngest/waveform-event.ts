import type { WaveformRequestedData } from "@/contracts/events";

/** One event per file and retry: a second send of the same one is dropped by Inngest. */
export function waveformRequestedEvent({ transcriptId, userId, sourceObjectKey, retry = 0 }: WaveformRequestedData) {
    return {
        name: "waveform/requested" as const,
        id: `waveform:${transcriptId}:${sourceObjectKey}${retry > 0 ? `:retry:${retry}` : ""}`,
        data: { transcriptId, userId, sourceObjectKey, ...(retry > 0 && { retry }) },
    };
}
