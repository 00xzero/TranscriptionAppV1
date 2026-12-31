"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createMicLevelMonitor, type MicLevelMonitor } from './micLevelMonitor'
import { PREFERRED_DEVICE_KEY, readSavedDeviceId, saveDeviceId, subscribeToSavedDevice } from '@/lib/recording/preferredDevice'
import { buildRecordingMicConstraints } from '@/lib/recording/micConstraints'
import {
  SAFARI_MIC_PREWARM_MS,
  shouldPrewarmSafariMic,
  waitForSafariMicPrewarmUntil,
} from '@/lib/recording/safariPrewarm'

export { PREFERRED_DEVICE_KEY }

export interface MicDevice {
  deviceId: string
  label: string
}

export type MicTestError =
  | { kind: 'permission_denied'; message: string }
  | { kind: 'no_devices'; message: string }
  | { kind: 'unsupported'; message: string }
  | { kind: 'unknown'; message: string }

export interface MicTestState {
  permissionGranted: boolean
  devices: MicDevice[]
  /** The microphone in use, or the saved one that would be. */
  selectedDeviceId: string | null
  meter: MicLevelMonitor
  error: MicTestError | null
  requesting: boolean
  prewarming: boolean
  stream: MediaStream | null
}

export interface MicTestApi extends MicTestState {
  /** Reconnect the meter leaf only while this hook still owns the stream. */
  connectMeter: (stream: MediaStream) => void
  request: () => Promise<MicRequestResult>
  changeDevice: (deviceId: string | null) => Promise<AcquiredMic | null>
  getPrewarmRemainingMs: () => number
  waitForPrewarm: (signal?: AbortSignal) => Promise<void>
  /** Mark the stream as transferred to the recorder so cleanup doesn't stop tracks. */
  transferStream: () => MediaStream | null
  release: () => void
}

export interface AcquiredMic {
  stream: MediaStream
  deviceId: string | null
}

export type MicRequestResult =
  | { ok: true; acquired: AcquiredMic }
  | { ok: false; error: MicTestError }

function normalizeMicError(err: unknown): MicTestError {
  const maybeError = err as Partial<MicTestError> | undefined
  if (
    maybeError?.kind === 'permission_denied' ||
    maybeError?.kind === 'no_devices' ||
    maybeError?.kind === 'unsupported' ||
    maybeError?.kind === 'unknown'
  ) {
    return {
      kind: maybeError.kind,
      message: typeof maybeError.message === 'string'
        ? maybeError.message
        : 'Failed to access microphone.',
    }
  }

  return {
    kind: 'unknown',
    message: err instanceof Error ? err.message : 'Failed to access microphone.',
  }
}

export function useMicTest(): MicTestApi {
  const [permissionGranted, setPermissionGranted] = useState(false)
  const [devices, setDevices] = useState<MicDevice[]>([])
  const [liveDeviceId, setLiveDeviceId] = useState<string | null>(null)
  const savedDeviceId = useSyncExternalStore(subscribeToSavedDevice, readSavedDeviceId, () => null)
  const [meter] = useState(createMicLevelMonitor)
  const [error, setError] = useState<MicTestError | null>(null)
  const [requesting, setRequesting] = useState(false)
  const [prewarming, setPrewarming] = useState(false)
  const [stream, setStream] = useState<MediaStream | null>(null)

  const streamRef = useRef<MediaStream | null>(null)
  const transferredRef = useRef(false)
  const requestGenerationRef = useRef(0)
  const prewarmReadyAtRef = useRef<number | null>(null)
  const prewarmTimerRef = useRef<number | null>(null)

  const stopTracks = useCallback((s: MediaStream) => {
    s.getTracks().forEach((t) => {
      try { t.stop() } catch { /* ignore */ }
    })
  }, [])

  const clearPrewarm = useCallback(() => {
    if (prewarmTimerRef.current != null) {
      window.clearTimeout(prewarmTimerRef.current)
      prewarmTimerRef.current = null
    }
    prewarmReadyAtRef.current = null
    setPrewarming(false)
  }, [])

  const startPrewarmIfNeeded = useCallback(() => {
    clearPrewarm()
    if (!shouldPrewarmSafariMic()) return

    const readyAt = Date.now() + SAFARI_MIC_PREWARM_MS
    prewarmReadyAtRef.current = readyAt
    setPrewarming(true)
    prewarmTimerRef.current = window.setTimeout(() => {
      prewarmTimerRef.current = null
      prewarmReadyAtRef.current = null
      setPrewarming(false)
    }, SAFARI_MIC_PREWARM_MS)
  }, [clearPrewarm])

  const { start: startMeter, stop: stopMeter } = meter

  const stopStream = useCallback(() => {
    if (streamRef.current && !transferredRef.current) {
      stopTracks(streamRef.current)
    }
    streamRef.current = null
    setStream(null)
    clearPrewarm()
  }, [clearPrewarm, stopTracks])

  const enumerate = useCallback(async (currentDeviceId: string | null, expected: string | null, isCurrent: () => boolean) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return
    }
    const list = await navigator.mediaDevices.enumerateDevices()
    // Without a microphone in use, some browsers leave out which ones there are.
    if (!isCurrent()) return
    const inputs: MicDevice[] = list
      .filter((d) => d.kind === 'audioinput')
      .map((d) => ({
        deviceId: d.deviceId,
        label: d.label || 'Microphone',
      }))
    setDevices(inputs)

    const saved = readSavedDeviceId()
    let resolvedId = currentDeviceId
    if (saved && inputs.some((d) => d.deviceId === saved)) {
      resolvedId = resolvedId ?? saved
    } else if (saved && saved === expected) {
      // Forget one that is gone, but not one chosen since the test began.
      saveDeviceId(null)
    }
    if (resolvedId == null && inputs.length > 0) {
      resolvedId = inputs[0].deviceId
    }
    setLiveDeviceId(resolvedId)
  }, [])

  const acquireRaw = useCallback(async (deviceId: string | null): Promise<MediaStream> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw { kind: 'unsupported', message: 'Audio recording is not supported in this browser.' } satisfies MicTestError
    }
    try {
      const constraints = buildRecordingMicConstraints(deviceId)
      return await navigator.mediaDevices.getUserMedia(constraints)
    } catch (err) {
      const name = (err as { name?: string })?.name
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw {
          kind: 'permission_denied',
          message:
            'Microphone access was denied. Enable mic permission in your browser to continue.',
        } satisfies MicTestError
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        throw { kind: 'no_devices', message: 'No microphone was found.' } satisfies MicTestError
      }
      throw {
        kind: 'unknown',
        message: (err as Error)?.message ?? 'Failed to access microphone.',
      } satisfies MicTestError
    }
  }, [])

  // Wraps acquireRaw with stale-deviceId fallback: if a saved id no longer
  // matches an available device, clear it and retry without a constraint.
  // `expected` is what stays saved unless another microphone is chosen meanwhile.
  const acquireWithFallback = useCallback(
    async (
      deviceId: string | null,
      isCurrent: () => boolean
    ): Promise<{ stream: MediaStream; deviceId: string | null; expected: string | null }> => {
      try {
        const stream = await acquireRaw(deviceId)
        return { stream, deviceId, expected: deviceId }
      } catch (err) {
        const e = err as MicTestError
        if (e.kind === 'no_devices' && deviceId && isCurrent()) {
          // Another one may have been chosen since, in another tab.
          let expected: string | null = deviceId
          if (readSavedDeviceId() === deviceId) {
            saveDeviceId(null)
            expected = null
          }
          const stream = await acquireRaw(null)
          return { stream, deviceId: null, expected }
        }
        throw err
      }
    },
    [acquireRaw]
  )

  // Stop any currently-held, not-yet-transferred stream and tear down the
  // analyser graph. Used before re-acquiring so repeated requests don't leak
  // live mic tracks, and on failure paths so callers don't see a dead stream.
  const dropCurrentStream = useCallback(() => {
    if (streamRef.current && !transferredRef.current) {
      stopTracks(streamRef.current)
    }
    streamRef.current = null
    transferredRef.current = false
    setStream(null)
    clearPrewarm()
    stopMeter()
  }, [clearPrewarm, stopMeter, stopTracks])

  const connectMeter = useCallback((s: MediaStream) => {
    if (streamRef.current !== s || transferredRef.current) return
    try {
      startMeter(s)
    } catch (err) {
      setError(normalizeMicError(err))
      dropCurrentStream()
    }
  }, [dropCurrentStream, startMeter])

  const request = useCallback(async (): Promise<MicRequestResult> => {
    const generation = ++requestGenerationRef.current
    const isCurrent = () => generation === requestGenerationRef.current
    setRequesting(true)
    setError(null)
    // Drop any prior live stream before acquiring a new one — otherwise
    // repeated Test microphone clicks leak open mic tracks.
    dropCurrentStream()
    try {
      const savedId = readSavedDeviceId()
      const { stream: s, expected } = await acquireWithFallback(savedId, isCurrent)
      if (!isCurrent()) {
        stopTracks(s)
        return {
          ok: false,
          error: { kind: 'unknown', message: 'Microphone request was canceled.' },
        }
      }
      transferredRef.current = false
      streamRef.current = s
      setStream(s)
      startPrewarmIfNeeded()
      setPermissionGranted(true)
      const firstTrack = s.getAudioTracks()[0]
      const actualId = firstTrack?.getSettings?.().deviceId ?? null
      setLiveDeviceId(actualId ?? savedId)
      await enumerate(actualId, expected, isCurrent)
      if (!isCurrent()) {
        return {
          ok: false,
          error: { kind: 'unknown', message: 'Microphone request was canceled.' },
        }
      }
      // A test isn't a choice: it doesn't replace one made meanwhile in another tab.
      // An empty slot may be one: the default is saved as nothing.
      if (actualId && readSavedDeviceId() === expected) saveDeviceId(actualId)
      startMeter(s)
      return { ok: true, acquired: { stream: s, deviceId: actualId } }
    } catch (err) {
      if (!isCurrent()) {
        return {
          ok: false,
          error: { kind: 'unknown', message: 'Microphone request was canceled.' },
        }
      }
      const e = normalizeMicError(err)
      setError(e)
      setPermissionGranted(e.kind !== 'permission_denied' && permissionGranted)
      // Ensure we don't expose a dead stream after a failed acquire.
      dropCurrentStream()
      return { ok: false, error: e }
    } finally {
      if (isCurrent()) {
        setRequesting(false)
      }
    }
  }, [acquireWithFallback, dropCurrentStream, enumerate, permissionGranted, startMeter, startPrewarmIfNeeded, stopTracks])

  const changeDevice = useCallback(async (deviceId: string | null): Promise<AcquiredMic | null> => {
    const generation = ++requestGenerationRef.current
    const isCurrent = () => generation === requestGenerationRef.current
    setRequesting(true)
    setError(null)
    // Stop the previous stream so its tracks don't keep running alongside the
    // new one. If acquire fails, dropCurrentStream() ensures we don't surface
    // a stopped stream as the current one.
    dropCurrentStream()
    try {
      const { stream: s, deviceId: resolvedId } = await acquireWithFallback(deviceId, isCurrent)
      if (!isCurrent()) {
        stopTracks(s)
        return null
      }
      const selectedId = deviceId === null ? null : resolvedId
      transferredRef.current = false
      streamRef.current = s
      setStream(s)
      startPrewarmIfNeeded()
      setLiveDeviceId(selectedId)
      saveDeviceId(selectedId)
      startMeter(s)
      return { stream: s, deviceId: selectedId }
    } catch (err) {
      if (!isCurrent()) {
        return null
      }
      setError(normalizeMicError(err))
      dropCurrentStream()
      return null
    } finally {
      if (isCurrent()) {
        setRequesting(false)
      }
    }
  }, [acquireWithFallback, dropCurrentStream, startMeter, startPrewarmIfNeeded, stopTracks])

  const waitForPrewarm = useCallback((signal?: AbortSignal): Promise<void> => {
    return waitForSafariMicPrewarmUntil(prewarmReadyAtRef.current, signal)
  }, [])

  const getPrewarmRemainingMs = useCallback((): number => {
    if (prewarmReadyAtRef.current == null) return 0
    return Math.max(0, prewarmReadyAtRef.current - Date.now())
  }, [])

  const transferStream = useCallback((): MediaStream | null => {
    transferredRef.current = true
    const s = streamRef.current
    stopMeter()
    clearPrewarm()
    setStream(null)
    // Keep streamRef so getTracks() etc. still work on the returned stream,
    // but mark transferred so release() won't stop the tracks.
    return s
  }, [clearPrewarm, stopMeter])

  const release = useCallback(() => {
    requestGenerationRef.current += 1
    stopMeter()
    stopStream()
    setRequesting(false)
  }, [stopMeter, stopStream])

  useEffect(() => {
    return () => {
      requestGenerationRef.current += 1
      stopMeter()
      stopStream()
    }
  }, [stopMeter, stopStream])

  return {
    permissionGranted,
    devices,
    selectedDeviceId: stream ? liveDeviceId : savedDeviceId,
    meter,
    error,
    requesting,
    prewarming,
    stream,
    connectMeter,
    request,
    changeDevice,
    getPrewarmRemainingMs,
    waitForPrewarm,
    transferStream,
    release,
  }
}
