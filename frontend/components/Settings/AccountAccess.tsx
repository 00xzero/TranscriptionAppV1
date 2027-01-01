'use client'

import { useState } from 'react'
import { Check, Laptop, Smartphone } from 'lucide-react'
import { GoogleMark, MicrosoftMark } from '@/components/auth/ProviderMarks'
import { formatPeopleDate } from '@/components/People/format'
import { LoadingStatus } from '@/components/ui/loading-status'
import { TryAgainLink } from '@/components/ui/try-again'
import type { AccountAccess, SignedInDevice } from '@/contracts/account'
import { deviceName } from '@/core/account/device'
import { useDates } from '@/lib/settings/DateFormats'
import { cn } from '@/lib/utils'
import { Row, TAG } from './parts'

/** What the two lists below show: what was read, or that it couldn't be. */
interface AccessProps {
  access: AccountAccess | null
  failed: boolean
  onRetry: () => Promise<unknown>
}

const PROVIDERS = [
  { id: 'google', name: 'Google', Mark: GoogleMark },
  { id: 'microsoft', name: 'Microsoft', Mark: MicrosoftMark },
] as const

function CouldNotLoad({ what, onRetry }: { what: string; onRetry: AccessProps['onRetry'] }) {
  return (
    <p role="status" className="text-[13px] text-muted">
      Couldn&apos;t load {what}. <TryAgainLink onRetry={onRetry} />
    </p>
  )
}

/**
 * Which providers are linked. To look at only: WorkOS links them itself, by
 * email, and has no call to add or remove one. So nothing here looks pressable.
 */
export function ConnectedAccounts({ access, failed, onRetry }: AccessProps) {
  const allConnected = access?.connected.length === PROVIDERS.length
  return (
    <Row
      id="connectedAccounts"
      hint={allConnected ? undefined : 'Sign in with one using this email address, and it connects by itself.'}
    >
      {!access && failed ? <CouldNotLoad what="these" onRetry={onRetry} /> : (
        <ul aria-busy={!access} className="w-full shrink-0 divide-y divide-subtle-border sm:w-72">
          {PROVIDERS.map(({ id, name, Mark }) => {
            const connected = access?.connected.includes(id)
            return (
              <li key={id} className="flex items-center gap-3 py-2 text-sm first:pt-0 last:pb-0">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-panel">
                  <Mark className={cn('h-[15px] w-[15px]', !connected && 'opacity-55')} />
                </span>
                <span className={cn('flex-1', connected ? 'text-foreground' : 'text-muted')}>{name}</span>
                {connected && (
                  <span className="flex items-center gap-1.5 text-[13px] text-foreground">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-700 text-solid-foreground">
                      <Check className="h-2.5 w-2.5" strokeWidth={3.5} aria-hidden="true" />
                    </span>
                    Connected
                  </span>
                )}
                {connected === false && <span className="text-[13px] italic text-muted">Not connected</span>}
              </li>
            )
          })}
        </ul>
      )}
    </Row>
  )
}

/** Shown before "Show all": someone who signs in often has many. */
const FIRST_DEVICES = 5

function DeviceRow({ device }: { device: SignedInDevice }) {
  const dates = useDates()
  const Icon = device.handheld ? Smartphone : Laptop
  return (
    <li className="flex items-center gap-3.5 py-2">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-subtle text-muted">
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
        <span className="flex items-center gap-2.5 text-sm text-foreground">
          {deviceName(device)}
          {device.current && <span className={TAG}>This browser</span>}
        </span>
        <span className="text-[13px] text-muted">Signed in {formatPeopleDate(device.signedInAt, dates)}</span>
      </span>
    </li>
  )
}

/** Where the account is signed in. Signing out is one button for all of them, below. */
export function Devices({ access, failed, onRetry }: AccessProps) {
  const [showAll, setShowAll] = useState(false)
  if (!access) {
    return (
      <div className="py-3">
        {failed ? <CouldNotLoad what="your devices" onRetry={onRetry} /> : (
          <LoadingStatus message="Loading your devices" className="space-y-3">
            {[0, 1].map((n) => (
              <span key={n} className="flex animate-pulse items-center gap-3.5 motion-reduce:animate-none">
                <span className="h-9 w-9 rounded-md bg-subtle" />
                <span className="h-3.5 w-36 rounded-sm bg-subtle" />
              </span>
            ))}
          </LoadingStatus>
        )}
      </div>
    )
  }
  const { devices } = access
  return (
    <div className="py-2">
      <ul aria-label="Devices signed in">
        {/* Nothing of a device is its own but its place: two sign-ins on one look the same. */}
        {(showAll ? devices : devices.slice(0, FIRST_DEVICES)).map((device, place) => <DeviceRow key={place} device={device} />)}
      </ul>
      {!showAll && devices.length > FIRST_DEVICES && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-1 rounded-sm text-[13px] text-trust-blue hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50"
        >
          Show all {devices.length}
        </button>
      )}
    </div>
  )
}
