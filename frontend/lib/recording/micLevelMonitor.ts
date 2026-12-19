import { getAudioContextConstructor } from './audioContext'

/** A stable source for the meter leaf; level changes never update its owner. */
export function createMicLevelMonitor() {
  let level = 0
  let context: AudioContext | null = null
  let source: MediaStreamAudioSourceNode | null = null
  let analyser: AnalyserNode | null = null
  let stream: MediaStream | null = null
  let frame: number | null = null
  const listeners = new Set<() => void>()
  const publish = (next: number) => {
    if (level === next) return
    level = next
    listeners.forEach((listener) => listener())
  }
  const stop = () => {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    try { source?.disconnect() } catch { /* already disconnected */ }
    try { analyser?.disconnect() } catch { /* already disconnected */ }
    source = null
    analyser = null
    stream = null
    const oldContext = context
    context = null
    if (oldContext) void oldContext.close().catch(() => {})
    publish(0)
  }
  const start = (nextStream: MediaStream) => {
    // Acquisition can finish after the meter tab unmounted. Keep its graph off
    // until a mounted leaf subscribes and reconnects the still-owned stream.
    if (listeners.size === 0) return
    if (stream === nextStream && analyser) return
    stop()
    const AudioContextCtor = getAudioContextConstructor()
    if (!AudioContextCtor) return
    try {
      context = new AudioContextCtor()
      source = context.createMediaStreamSource(nextStream)
      analyser = context.createAnalyser()
      analyser.fftSize = 256
      source.connect(analyser)
      stream = nextStream
      const currentAnalyser = analyser
      const buffer = new Uint8Array(currentAnalyser.fftSize)
      const tick = () => {
        if (analyser !== currentAnalyser) return
        currentAnalyser.getByteTimeDomainData(buffer)
        let peak = 0
        for (const sample of buffer) peak = Math.max(peak, Math.abs(sample - 128) / 128)
        publish(Math.min(100, Math.round(peak * 140)))
        if (analyser === currentAnalyser) frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    } catch (error) {
      stop()
      throw error
    }
  }
  return {
    start,
    stop,
    getSnapshot: () => level,
    getServerSnapshot: () => 0,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export type MicLevelMonitor = ReturnType<typeof createMicLevelMonitor>
