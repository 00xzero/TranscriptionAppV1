/**
 * Inngest Event Type Definitions
 *
 * Types are derived from Zod schemas in contracts/events.ts.
 * Used for type-safe event handling in Inngest functions.
 */

import { eventType } from 'inngest'
import type {
    TranscriptionRequestedData,
    MediaPrepareRequestedData,
    TranscriptionWebhookData,
    TranscriptionCompletedData,
    TranscriptionFailedData,
    WaveformRequestedData,
    FetchingEngineCallbackData,
    DeepgramCallbackData,
    AccountDeleteRequestedData,
} from '@/contracts/events'
import {
    TranscriptionRequestedDataSchema,
    MediaPrepareRequestedDataSchema,
    TranscriptionWebhookDataSchema,
    TranscriptionCompletedDataSchema,
    TranscriptionFailedDataSchema,
    WaveformRequestedDataSchema,
    FetchingEngineCallbackDataSchema,
    DeepgramCallbackDataSchema,
    AccountDeleteRequestedDataSchema,
} from '@/contracts/events'
import type { FetchingEngineId } from '@/core/transcription/engines/types'

export const transcriptionRequestedTrigger = eventType("transcription/requested", {
    schema: TranscriptionRequestedDataSchema,
})

export const mediaPrepareRequestedTrigger = eventType("media/prepare-requested", {
    schema: MediaPrepareRequestedDataSchema,
})

export const transcriptionWebhookTrigger = eventType("transcription/webhook", {
    schema: TranscriptionWebhookDataSchema,
})

export const transcriptionCompletedTrigger = eventType("transcription/completed", {
    schema: TranscriptionCompletedDataSchema,
})

export const transcriptionFailedTrigger = eventType("transcription/failed", {
    schema: TranscriptionFailedDataSchema,
})

export const waveformRequestedTrigger = eventType("waveform/requested", {
    schema: WaveformRequestedDataSchema,
})

/** Each fetching engine's callback is its own event: `soniox/callback`. */
export const fetchingEngineCallbackTrigger = (engine: FetchingEngineId) => eventType(`${engine}/callback`, {
    schema: FetchingEngineCallbackDataSchema,
})

export const deepgramCallbackTrigger = eventType("deepgram/callback", {
    schema: DeepgramCallbackDataSchema,
})

export const accountDeleteRequestedTrigger = eventType("account/delete-requested", {
    schema: AccountDeleteRequestedDataSchema,
})

export type TranscriptionEvents = {
    "transcription/requested": {
        data: TranscriptionRequestedData;
    };
    "media/prepare-requested": {
        data: MediaPrepareRequestedData;
    };
    "transcription/webhook": {
        data: TranscriptionWebhookData;
    };
    "transcription/completed": {
        data: TranscriptionCompletedData;
    };
    "transcription/failed": {
        data: TranscriptionFailedData;
    };
    "waveform/requested": {
        data: WaveformRequestedData;
    };
    "deepgram/callback": {
        data: DeepgramCallbackData;
    };
    "account/delete-requested": {
        data: AccountDeleteRequestedData;
    };
} & {
    [Name in `${FetchingEngineId}/callback`]: {
        data: FetchingEngineCallbackData;
    };
};
