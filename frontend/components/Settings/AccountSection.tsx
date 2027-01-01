'use client'

import { useState } from 'react'
import { NameDialog } from '@/components/NameDialog'
import { BusyLabel } from '@/components/ui/busy-label'
import { Button } from '@/components/ui/button'
import { TEXT_LIMITS } from '@/contracts/limits'
import { changeAccountName } from '@/lib/account/client'
import { useAccountAccess } from '@/lib/account/useAccountAccess'
import type { PasswordReset, ResetAnswer } from '@/lib/account/usePasswordReset'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useSecondsUntil } from '@/lib/clock'
import { ConnectedAccounts, Devices } from './AccountAccess'
import { Group, Row } from './parts'

function resetText(answer: ResetAnswer, email: string | null) {
  if (answer === 'failed') return <span className="text-foreground">We couldn&apos;t request a link. Try again.</span>
  // Whether the account has a password is not known here, so nothing is promised.
  if (answer === 'sent') {
    return (
      <>
        A link may arrive at <span className="text-foreground wrap-anywhere">{email}</span> shortly. If it doesn&apos;t, send it again.
      </>
    )
  }
  return 'If you use an Olivetti password, you can request a link to change it. Change a Google or Microsoft password in that account.'
}

function ResetButton({ email, reset }: { email: string | null; reset: PasswordReset }) {
  const wait = useSecondsUntil(reset.againAt)
  const again = wait > 0 ? `Send again in ${wait}s` : 'Send again'
  return (
    <Button
      onClick={() => { if (email) void reset.request(email) }}
      disabled={!email || reset.sending || wait > 0}
      aria-busy={reset.sending}
      // As wide as its longest words, so it stays put while it counts.
      className="min-w-40 shrink-0 tabular-nums"
    >
      <BusyLabel busy={reset.sending}>{reset.answer === 'sent' ? again : 'Request reset link'}</BusyLabel>
    </Button>
  )
}

function PasswordRow({ email, reset }: { email: string | null; reset: PasswordReset }) {
  // What was said before, to fade out. Nothing when the page opens on an answer.
  const [{ answer, before }, setSaid] = useState<{ answer: ResetAnswer; before?: ResetAnswer }>({ answer: reset.answer })
  if (answer !== reset.answer) setSaid({ answer: reset.answer, before: answer })

  return (
    <Row
      id="password"
      // The answer takes the description's place: one fades out, then the other in, both in
      // one grid cell so the row stays as tall as the longer.
      hint={
        <span role="status" className="grid *:[grid-area:1/1]">
          {before && (
            <span key={before} aria-hidden="true" className="pointer-events-none select-none animate-[fadeOut_150ms_ease-in_forwards]">
              {resetText(before, email)}
            </span>
          )}
          <span key={answer} className={before && 'animate-[slideUp_300ms_ease-out_150ms_backwards]'}>{resetText(answer, email)}</span>
        </span>
      }
    >
      <ResetButton email={email} reset={reset} />
    </Row>
  )
}

const VALUE = 'min-w-0 text-sm text-muted wrap-anywhere'

function NameRow() {
  const { user, userId, showName } = useAuth()
  const [changing, setChanging] = useState(false)
  return (
    <Row id="name">
      <div className="flex min-w-0 items-center gap-4">
        <span className={VALUE}>{user ? user.name ?? 'No name set' : '…'}</span>
        <Button
          aria-label="Change name"
          disabled={!user || !userId}
          onClick={(event) => {
            // Safari doesn't, and the dialog gives the focus back to what had it.
            event.currentTarget.focus()
            setChanging(true)
          }}
          className="shrink-0"
        >
          Change
        </Button>
      </div>
      <NameDialog
        open={changing}
        onOpenChange={setChanging}
        title="Change name"
        description="This is how you appear in the app."
        label="Name"
        initialName={user?.name ?? ''}
        maxLength={TEXT_LIMITS.accountName}
        errorText={() => "Couldn't change your name. Try again."}
        submitLabel={() => 'Save'}
        pendingLabel="Saving…"
        onSubmit={async (name) => {
          if (userId) showName(await changeAccountName(name, userId))
        }}
      />
    </Row>
  )
}

interface AccountSectionProps {
  passwordReset: PasswordReset
  onSignOutEverywhere: () => void
  onDeleteAccount: () => void
}

export function AccountSection({ passwordReset, onSignOutEverywhere, onDeleteAccount }: AccountSectionProps) {
  const { user, userId } = useAuth()
  const { access, failed, load } = useAccountAccess(Boolean(userId))
  return (
    <>
      <Group title="Profile">
        <NameRow />
        <Row id="email"><span className={VALUE}>{user?.email ?? '…'}</span></Row>
        <Row
          id="changeEmail"
          hint="You can't change your email here yet. We'll send a code to the new address to check it's yours."
        />
      </Group>
      <Group title="Signing in">
        <PasswordRow email={user?.email ?? null} reset={passwordReset} />
        <ConnectedAccounts access={access} failed={failed} onRetry={load} />
        <Row
          id="twoStep"
          hint="Setup and status aren't available here yet. You'll be able to use a code from an authenticator app when signing in."
        />
      </Group>
      <Group title="Where you're signed in">
        <Devices access={access} failed={failed} onRetry={load} />
        <Row id="signOutEverywhere" hint="Signs out every device, including this one. The others can take up to five minutes.">
          <Button onClick={onSignOutEverywhere} disabled={!userId} className="shrink-0">Sign out everywhere</Button>
        </Row>
      </Group>
      <Group>
        <Row id="deleteAccount" hint="Permanently deletes your account and everything in it.">
          <Button onClick={onDeleteAccount} disabled={!userId} className="shrink-0">Delete account</Button>
        </Row>
      </Group>
    </>
  )
}
