import { useEffect, useSyncExternalStore } from 'react'
import type { MicLevelMonitor } from '@/lib/recording/micLevelMonitor'

export default function MicLevelMeter({ monitor, stream, connect }: {
  monitor: MicLevelMonitor
  stream: MediaStream | null
  connect: (stream: MediaStream) => void
}) {
  const value = useSyncExternalStore(monitor.subscribe, monitor.getSnapshot, monitor.getServerSnapshot)
  useEffect(() => {
    if (stream) connect(stream)
  }, [stream, connect])
  useEffect(() => monitor.stop, [monitor])
  return (
    <div
      role="meter"
      aria-label="Microphone input level"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className="h-1.5 w-full overflow-hidden rounded-full bg-subtle-hover"
    >
      <div
        className="h-full bg-trust-blue/60 transition-[width] duration-75"
        style={{ width: `${value}%` }}
      />
    </div>
  )
}
