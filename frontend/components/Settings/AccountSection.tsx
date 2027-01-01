'use client'

import { useState } from 'react'
import { requestPasswordReset } from '@/app/auth/actions'
import { NameDialog } from '@/components/NameDialog'
import { Button } from '@/components/ui/button'
import { TEXT_LIMITS } from '@/contracts/limits'
import { changeAccountName } from '@/lib/account/client'
import { useAccountAccess } from '@/lib/account/useAccountAccess'
import { useAuth } from '@/lib/auth/AuthProvider'
import { ConnectedAccounts, Devices } from './AccountAccess'
import { Group, Hint, Row } from './parts'

function PasswordRow({ email }: { email: string | null }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle')

  const request = async () => {
    if (!email) return
    setState('sending')
    const form = new FormData()
    form.set('email', email)
    try {
      const answer = await requestPasswordReset({ kind: 'idle' }, form)
      setState(answer.kind === 'notice' ? 'sent' : 'failed')
    } catch {
      setState('failed')
    }
  }

  return (
    <Row
      id="password"
      hint="If you use an Olivetti password, you can request a link to change it. Change a Google or Microsoft password in that account."
      below={
        // Whether the account has a password is not known here, so nothing is promised.
        <p role="status" className="text-[13px] text-foreground empty:hidden">
          {state === 'sent' && `A link may arrive at ${email} shortly. If it doesn't, try again in a few minutes.`}
          {state === 'failed' && "We couldn't request a link. Try again."}
        </p>
      }
    >
      <Button onClick={() => { void request() }} disabled={!email || state === 'sending'} className="shrink-0">
        {state === 'sending' ? 'Requesting…' : 'Request reset link'}
      </Button>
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
        <Button aria-label="Change name" disabled={!user || !userId} onClick={() => setChanging(true)} className="shrink-0">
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

export function AccountSection({ onSignOutEverywhere }: { onSignOutEverywhere: () => void }) {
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
        <PasswordRow email={user?.email ?? null} />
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
        <Row
          id="deleteAccount"
          hint="You can't delete your account here yet. It will remove your transcripts, saved audio and people."
        />
        <Hint className="pt-3">You can delete single transcripts in Library.</Hint>
      </Group>
    </>
  )
}
