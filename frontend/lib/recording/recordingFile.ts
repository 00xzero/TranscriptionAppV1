import { cancelableRead } from './readCancellation'
import type { SessionPersistence } from './persistence/types'
import { meetsRecoveryFloor, validateChunkStream } from './persistence/validation'

export const INCOMPLETE_RECORDING_MESSAGE =
  'The recording is incomplete or could not be read. Try again; any audio saved on this device has been kept.'

/**
 * Blob handles are not independent RAM copies. WebKit can retain a File's old
 * size after losing its backing process; wrapping it exposes the missing data.
 * No full byte-buffer scan is needed for this failure mode. This checks byte
 * completeness, not codec decoding or arbitrary corruption.
 */
export function hasExpectedRecordingBytes(blob: Blob, expectedBytes: number): boolean {
  try {
    return Number.isSafeInteger(expectedBytes) && expectedBytes >= 0 &&
      blob.size === expectedBytes && new Blob([blob]).size === expectedBytes
  } catch {
    return false
  }
}

/** Shared structural/value checks for recovery and reconstruction after Blob loss. */
export async function readPersistedRecordingFile(
  persistence: SessionPersistence,
  sessionId: string,
  filename: string,
  mime: string,
  expectedBytes?: number,
  retainedFile?: File,
  signal?: AbortSignal
): Promise<File> {
  const before = await cancelableRead(() => persistence.listChunkSeqs(sessionId, signal), signal)
  const chunks = await cancelableRead(() => persistence.readChunks(sessionId, signal), signal)
  const after = await cancelableRead(() => persistence.listChunkSeqs(sessionId, signal), signal)
  signal?.throwIfAborted()
  if (!validateChunkStream(before).valid || !validateChunkStream(after).valid ||
    before.length !== after.length || chunks.length !== after.length ||
    chunks.some((chunk) => !(chunk instanceof Blob))) {
    throw new Error(INCOMPLETE_RECORDING_MESSAGE)
  }
  const bytes = chunks.reduce((total, chunk) => total + chunk.size, 0)
  if (!meetsRecoveryFloor(bytes) || (expectedBytes !== undefined && bytes !== expectedBytes)) {
    throw new Error(INCOMPLETE_RECORDING_MESSAGE)
  }
  const file = retainedFile && retainedFile.name === filename && retainedFile.type === mime &&
    hasExpectedRecordingBytes(retainedFile, bytes) ? retainedFile : new File(chunks, filename, { type: mime })
  if (!hasExpectedRecordingBytes(file, expectedBytes ?? bytes)) throw new Error(INCOMPLETE_RECORDING_MESSAGE)
  return file
}
