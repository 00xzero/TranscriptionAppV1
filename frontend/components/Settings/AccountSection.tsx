'use client'

import { useState } from 'react'
import { requestPasswordReset } from '@/app/auth/actions'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/lib/auth/AuthProvider'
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

export function AccountSection({ onSignOut }: { onSignOut: () => void }) {
  const { user } = useAuth()
  const value = (text: string) => <span className="min-w-0 text-sm text-muted wrap-anywhere">{text}</span>
  return (
    <>
      <Group title="Profile">
        <Row id="name">{value(user ? user.name ?? 'No name set' : '…')}</Row>
        <Row id="changeName" hint="You can't change your name here yet." />
        <Row id="email">{value(user?.email ?? '…')}</Row>
        <Row
          id="changeEmail"
          hint="You can't change your email here yet. We'll send a code to the new address to check it's yours."
        />
      </Group>
      <Group title="Signing in">
        <PasswordRow email={user?.email ?? null} />
        <Row
          id="connectedAccounts"
          hint="You'll be able to see whether you can also sign in to this account with Google or Microsoft."
        />
        <Row
          id="twoStep"
          hint="Setup and status aren't available here yet. You'll be able to use a code from an authenticator app when signing in."
        />
      </Group>
      <Group title="Where you're signed in">
        <Row id="thisBrowser" hint="Every Olivetti tab in it is signed out together.">
          <Button onClick={onSignOut} className="shrink-0">Sign out</Button>
        </Row>
        <Row
          id="otherSessions"
          hint="You'll be able to see where else you're signed in, and sign out of one of them or everywhere, including here."
        />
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
