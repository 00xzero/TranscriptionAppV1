/**
 * One callback handler for each engine whose results are fetched
 * (lib/inngest/fetching-engine-callback.ts): handle-soniox-callback,
 * handle-assemblyai-callback, handle-elevenlabs-callback, handle-speechmatics-callback. Their events come from app/api/webhooks/[engine].
 */

import { createFetchingEngineCallback } from "@/lib/inngest/fetching-engine-callback";
import { fetchingEngines } from "@/lib/transcription/engines.server";

export const handleFetchingEngineCallbacks = fetchingEngines.map(createFetchingEngineCallback);
