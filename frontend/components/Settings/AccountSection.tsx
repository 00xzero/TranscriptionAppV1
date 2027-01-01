'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { BusyLabel } from '@/components/ui/busy-label'
import { Button } from '@/components/ui/button'
import { CharacterCount } from '@/components/ui/character-count'
import { FieldMessage } from '@/components/ui/field-message'
import { Input } from '@/components/ui/input'
import { useRefusedField } from '@/components/ui/use-refused-field'
import { TEXT_LIMITS } from '@/contracts/limits'
import { nameLength, nameProblem } from '@/core/names'
import { changeAccountName } from '@/lib/account/client'
import { useAccountAccess } from '@/lib/account/useAccountAccess'
import type { PasswordReset, ResetAnswer } from '@/lib/account/usePasswordReset'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useSecondsUntil } from '@/lib/clock'
import { useAboveKeyboard } from '@/lib/hooks/useAboveKeyboard'
import { useNameForm } from '@/lib/hooks/useNameForm'
import { ConnectedAccounts, Devices } from './AccountAccess'
import { Group, ownEscape, Row, useRowButton } from './parts'
import { TwoStepRow } from './TwoStep'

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

/** The name as a field in its row, until it is saved or left alone. */
function NameForm({ userId, name: initialName, onDone }: { userId: string; name: string; onDone: () => void }) {
  const { showName } = useAuth()
  const { name, change, pending, error, submit } = useNameForm({
    initialName,
    check: (typed) => nameProblem(typed, TEXT_LIMITS.accountName),
    errorText: () => "Couldn't change your name. Try again.",
    onSubmit: async (typed) => showName(await changeAccountName(typed, userId)),
    onDone,
  })
  const { fieldRef, shakeRef } = useRefusedField(error, pending)
  const counterId = useId()
  const errorId = useId()
  const form = useRef<HTMLFormElement>(null)
  useAboveKeyboard(form)
  useEffect(() => {
    fieldRef.current?.focus()
    fieldRef.current?.select()
  }, [fieldRef])

  return (
    <form ref={form} onSubmit={submit} {...ownEscape(() => { if (!pending) onDone() })} className="relative w-full min-w-0 sm:w-auto">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div ref={shakeRef} className="w-full sm:w-56">
          <Input
            ref={fieldRef}
            aria-label="Name"
            value={name}
            aria-describedby={error ? `${errorId} ${counterId}` : counterId}
            aria-invalid={error ? true : undefined}
            disabled={pending}
            onChange={(event) => change(event.target.value)}
          />
        </div>
        <Button type="button" variant="ghost" disabled={pending} onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={pending} aria-busy={pending}><BusyLabel busy={pending}>Save</BusyLabel></Button>
      </div>
      <div className="mt-1 flex items-start justify-between gap-3 sm:absolute sm:inset-x-0 sm:top-full">
        {error ? <FieldMessage tone="error" id={errorId}>{error.text}</FieldMessage> : <span />}
        <CharacterCount id={counterId} length={nameLength(name)} max={TEXT_LIMITS.accountName} />
      </div>
    </form>
  )
}

function NameRow() {
  const { user, userId } = useAuth()
  const [changing, setChanging] = useState(false)
  const button = useRowButton('name', changing)
  const done = () => setChanging(false)
  return (
    <Row
      id="name"
      // Room for what is said under the field, which doesn't count towards the row's height: its label stays level with the field.
      below={changing && <div className="hidden h-4 sm:block" />}
    >
      {changing && user && userId ? <NameForm userId={userId} name={user.name ?? ''} onDone={done} /> : (
        <div className="flex min-w-0 items-center gap-4">
          <span className={VALUE}>{user ? user.name ?? 'No name set' : '…'}</span>
          <Button ref={button} aria-label="Change name" disabled={!user || !userId} onClick={() => setChanging(true)} className="shrink-0">
            Change
          </Button>
        </div>
      )}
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
  const { access, failed, load, showTwoStep, readAfresh } = useAccountAccess(Boolean(userId))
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
        <TwoStepRow access={access} failed={failed} onRetry={load} onChanged={showTwoStep} onUnsure={readAfresh} />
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
