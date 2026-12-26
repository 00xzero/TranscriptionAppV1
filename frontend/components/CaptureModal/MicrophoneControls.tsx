import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { readSavedDeviceId } from '@/lib/recording/preferredDevice'
import type { MicTestApi } from '@/lib/recording/useMicTest'
import MicLevelMeter from './MicLevelMeter'

/** The browser names the microphones only once it may use one. */
export const microphonesKnown = ({ permissionGranted, devices }: Pick<MicTestApi, 'permissionGranted' | 'devices'>) =>
  permissionGranted && devices.length > 0
/** Until then, all that can be said of the one a recording would use. */
export const unnamedMicrophone = () => (readSavedDeviceId() ? 'Saved microphone' : 'Default microphone')

/** Which microphone to record with. Shared by the capture window and Settings, which remember one choice. */
export function MicrophoneSelect({ micTest, disabled, id, className }: {
  micTest: MicTestApi
  disabled: boolean
  id?: string
  className?: string
}) {
  const value = micTest.selectedDeviceId ?? 'default'
  const items = useMemo(() => {
    if (!microphonesKnown(micTest)) return [{ value, label: unnamedMicrophone() }]
    const known = micTest.devices.map((d) => ({ value: d.deviceId, label: d.label }))
    // It may have been plugged in after the list was read.
    if (known.some((d) => d.value === value)) return known
    return [{ value, label: value === 'default' ? 'Default microphone' : 'Saved microphone' }, ...known]
    // eslint-disable-next-line react-hooks/exhaustive-deps -- micTest is new on every render
  }, [micTest.devices, micTest.permissionGranted, value])

  return (
    <Select
      value={value}
      onValueChange={(next) => { void micTest.changeDevice(next === 'default' ? null : next) }}
      disabled={disabled}
    >
      <SelectTrigger id={id} aria-label="Microphone input device" className={className}>
        <SelectValue placeholder="Default microphone" />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Listens and shows the level, with what went wrong if it can't. */
export function MicrophoneTest({ micTest, disabled, codecSupported, onStop }: {
  micTest: MicTestApi
  disabled: boolean
  codecSupported: boolean | null
  /** Offers Stop test while the microphone is on, or being asked for. */
  onStop?: () => void
}) {
  const stoppable = onStop && (micTest.requesting || micTest.prewarming || micTest.stream !== null)
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 pt-1">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => { if (stoppable) onStop(); else void micTest.request() }}
          disabled={!stoppable && (disabled || micTest.requesting || micTest.prewarming)}
          aria-label={stoppable ? 'Stop test' : 'Test microphone'}
          className="py-2"
        >
          {stoppable
            ? 'Stop test'
            : micTest.requesting
              ? 'Requesting…'
              : micTest.prewarming
                ? 'Preparing…'
                : 'Test microphone'}
        </Button>
        <div className="flex-1 ml-3">
          <MicLevelMeter monitor={micTest.meter} stream={micTest.requesting ? null : micTest.stream} connect={micTest.connectMeter} />
        </div>
      </div>

      {codecSupported === false && <Notice alert>Audio recording isn&apos;t supported in this browser.</Notice>}
      {micTest.prewarming && <Notice>Preparing microphone…</Notice>}
      {micTest.error && <Notice alert>{micTest.error.message}</Notice>}
    </div>
  )
}

function Notice({ alert = false, children }: { alert?: boolean; children: React.ReactNode }) {
  return (
    <div
      role={alert ? 'alert' : 'status'}
      aria-live={alert ? undefined : 'polite'}
      className={cn(
        'rounded-sm border px-3 py-2 text-xs text-ink dark:text-paper',
        alert ? 'border-ember-red/40 bg-ember-red/10' : 'border-trust-blue/30 bg-trust-blue/10'
      )}
    >
      {children}
    </div>
  )
}
