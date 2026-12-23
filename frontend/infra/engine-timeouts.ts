/**
 * How long a call to a transcription engine may take, body included, before we
 * give up on it. Without one, a call that hangs holds its place in the start
 * queue until the function itself is stopped. A start given up on may still
 * have reached the engine, so its retry can start a second job: the limit is
 * far above what a start takes.
 */
export const ENGINE_REQUEST_TIMEOUT_MS = 60_000

/** For reading a finished result, which is tens of MB for a long recording. */
export const ENGINE_RESULT_TIMEOUT_MS = 120_000

/** For asking how a job stands: many are asked in one go, and asked again later. */
export const ENGINE_STATUS_TIMEOUT_MS = 20_000
