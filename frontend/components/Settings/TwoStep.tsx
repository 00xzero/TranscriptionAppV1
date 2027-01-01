'use client'

import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import Image from 'next/image'
import { BusyLabel } from '@/components/ui/busy-label'
import { Button } from '@/components/ui/button'
import { CodeField } from '@/components/ui/code-field'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { FieldMessage } from '@/components/ui/field-message'
import { LoadingStatus } from '@/components/ui/loading-status'
import { TryAgainLink } from '@/components/ui/try-again'
import { useRefusedField } from '@/components/ui/use-refused-field'
import { toast } from '@/components/ui/toaster'
import type { TwoStepProblem, TwoStepSetup } from '@/contracts/account'
import { CodeSchema } from '@/contracts/auth'
import { confirmTwoStep, startTwoStep, turnOffTwoStep, TwoStepError } from '@/lib/account/client'
import { useAuth } from '@/lib/auth/AuthProvider'
import { WRONG_AUTHENTICATOR_CODE } from '@/lib/auth/authenticator'
import { copyText } from '@/lib/editor/unsavedToasts'
import { useAboveKeyboard } from '@/lib/hooks/useAboveKeyboard'
import { CouldNotLoad, type AccessProps } from './AccountAccess'
import { Row, Ticked } from './parts'

const PROBLEMS: Record<Exclude<TwoStepProblem, 'ALREADY_ON'>, string> = {
  WRONG_CODE: WRONG_AUTHENTICATOR_CODE,
  SETUP_OVER: 'This took too long. Close this window and turn it on again, with a new QR code.',
  TOO_MANY_TRIES: 'Too many tries. Wait ten minutes, then try again.',
}

/** A code that wasn't taken. `field` is for the code itself: the boxes turn red and shake. */
interface Refusal { text: string; at: 'field' | 'form' }

/** Keeps the code in view: above a phone's keyboard, and with what is wrong with it, in a low window. */
function InView({ refusal, children }: { refusal: Refusal | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useAboveKeyboard(ref)
  useEffect(() => { if (refusal) ref.current?.scrollIntoView({ block: 'nearest' }) }, [refusal])
  return <div ref={ref}>{children}</div>
}

/**
 * A window that ends with a code from the app. `send` resolves once it is done,
 * and the window closes; whatever it rejects with is explained under the boxes.
 * It can't be closed while a code is being checked. Mounted anew for each opening.
 */
function CodeDialog({ open, onClose, title, description, codeLabel, submitLabel, unknownText, ready = true, autoSubmit, focusCode, send, onFailed, children, below }: {
  open: boolean
  onClose: () => void
  title: string
  description: string
  codeLabel: string
  submitLabel: string
  /** When no answer came, so it may have been done. */
  unknownText: string
  /** There is something to send a code for. */
  ready?: boolean
  autoSubmit: boolean
  focusCode: 'opening' | 'ready' | 'never'
  send: (code: string) => Promise<void>
  onFailed: (error: unknown) => void
  /** Between the title and the code. */
  children?: ReactNode
  below?: ReactNode
}) {
  const labelId = useId()
  const errorId = useId()
  const [refusal, submit, busy] = useActionState(async (_: Refusal | null, form: FormData): Promise<Refusal | null> => {
    const code = CodeSchema.safeParse(form.get('code'))
    if (!code.success) return { text: WRONG_AUTHENTICATOR_CODE, at: 'field' }
    try {
      await send(code.data)
      onClose()
      return null
    } catch (error) {
      onFailed(error)
      if (!(error instanceof TwoStepError)) return { text: unknownText, at: 'form' }
      if (error.problem === 'ALREADY_ON') return null
      return { text: PROBLEMS[error.problem], at: error.problem === 'WRONG_CODE' ? 'field' : 'form' }
    }
  }, null)
  const { shakeRef } = useRefusedField(refusal?.at === 'field' ? refusal : null, busy)
  const shown = busy ? null : refusal

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent
        focusSelfOnOpen={focusCode !== 'opening'}
        className="top-[8dvh] flex max-h-[min(84dvh,calc(92dvh-var(--keyboard,0px)-8px))] flex-col overflow-hidden p-0"
      >
        <form action={submit} className="flex min-h-0 flex-col">
          <div className="min-h-0 space-y-5 overflow-y-auto px-6 pb-5 pt-6">
            <div>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription className="mt-1">{description}</DialogDescription>
            </div>
            {children}
            <InView refusal={shown}>
              <p id={labelId} className="mb-2 text-center text-sm font-semibold text-foreground">{codeLabel}</p>
              <div ref={shakeRef}>
                <CodeField
                  name="code"
                  disabled={busy || !ready}
                  invalid={shown?.at === 'field'}
                  autoSubmit={autoSubmit}
                  focusOnOpen={focusCode === 'ready' && 'in place'}
                  aria-labelledby={labelId}
                  aria-describedby={shown ? errorId : undefined}
                />
              </div>
              {shown && <FieldMessage tone="error" id={errorId} className="mt-1.5 justify-center">{shown.text}</FieldMessage>}
            </InView>
            {below}
          </div>
          <div className="flex justify-end gap-3 border-t border-border bg-subtle px-6 py-4">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy || !ready} aria-busy={busy}>
              <BusyLabel busy={busy}>{submitLabel}</BusyLabel>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const QR = 'h-38 w-38 shrink-0 rounded-md border border-border sm:h-43 sm:w-43'

/** The QR code, and the same key for someone who can't scan it. */
function AppKey({ setup, onRetry }: { setup: TwoStepSetup | 'failed' | null; onRetry: () => Promise<unknown> }) {
  const [copied, setCopied] = useState(false)
  if (setup === 'failed') {
    return <p role="status" className="text-center text-sm text-muted">Couldn&apos;t get a QR code. <TryAgainLink onRetry={onRetry} /></p>
  }
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:gap-5">
      {setup ? (
        // WorkOS's picture has no edge of its own, and a phone needs a white one to read it.
        <Image unoptimized src={setup.qrCode} width={172} height={172} alt="QR code for your authenticator app" className={`${QR} bg-white p-2.5`} />
      ) : (
        <LoadingStatus message="Getting a QR code" className={`${QR} animate-pulse bg-subtle motion-reduce:animate-none`} />
      )}
      <div className="min-w-0 space-y-3 self-stretch text-sm sm:self-center">
        <p className="text-foreground">Scan this with the app. It adds Olivetti to your list.</p>
        <div>
          <p className="text-muted">Can&apos;t scan it? Type this key into the app:</p>
          {/* Two lines tall from the start, so nothing moves when it comes. */}
          <p className="mt-1 min-h-10 font-mono text-[13px] leading-5 text-foreground">{setup?.key.match(/.{1,4}/g)?.join(' ')}</p>
          <Button
            type="button"
            size="sm"
            disabled={!setup}
            className="mt-2"
            onClick={async () => { if (setup) setCopied(await copyText([setup.key])) }}
          >
            <span aria-live="polite">{copied ? 'Copied' : 'Copy key'}</span>
          </Button>
        </div>
      </div>
    </div>
  )
}

/** Which window is open. `opening` counts them, so each starts afresh. */
interface Showing { opening: number; dialog: 'on' | 'off'; open: boolean }

export function TwoStepRow({ access, failed, onRetry, onChanged, onUnsure }: AccessProps & {
  onChanged: (on: boolean) => void
  /** It was changed elsewhere, or may have been changed here. */
  onUnsure: () => void
}) {
  const { userId } = useAuth()
  const [showing, setShowing] = useState<Showing>({ opening: 0, dialog: 'on', open: false })
  const [setup, setSetup] = useState<TwoStepSetup | 'failed' | null>(null)
  const asked = useRef(0)
  const on = access?.twoStep
  const close = () => {
    asked.current += 1
    setShowing((was) => ({ ...was, open: false }))
  }

  const failedWith = (error: unknown) => {
    const problem = error instanceof TwoStepError ? error.problem : null
    if (problem === null || problem === 'ALREADY_ON') onUnsure()
    if (problem !== 'ALREADY_ON') return
    close()
    toast({
      title: 'Two-step verification was already turned on',
      description: 'It was done in another tab or on another device. If you just added Olivetti to your app, delete that new entry.',
    })
  }

  const getSetup = async () => {
    if (!userId) return
    const mine = ++asked.current
    setSetup(null)
    try {
      const got = await startTwoStep(userId)
      if (mine === asked.current) setSetup(got)
    } catch (error) {
      if (mine !== asked.current) return
      if (error instanceof TwoStepError && error.problem === 'ALREADY_ON') failedWith(error)
      else setSetup('failed')
    }
  }

  // With a finger, the keyboard would come up over the QR code.
  const byTouch = () => window.matchMedia?.('(pointer: coarse)').matches ?? false

  return (
    <Row
      id="twoStep"
      hint={on
        ? "You're asked for a code each time you sign in. Getting a new phone? Turn this off while you still have the old one, then turn it on again with the new one."
        : "When you sign in, you'll also be asked for a code from an app on your phone. A stolen password isn't enough on its own."}
    >
      {!access && failed ? <CouldNotLoad what="this" onRetry={onRetry} /> : (
        <div aria-busy={!access} className="flex shrink-0 items-center gap-4">
          {on && <Ticked>On</Ticked>}
          {/* One button for both, so the focus comes back to it once it says the other. */}
          <Button
            aria-label={`${on ? 'Turn off' : 'Turn on'} two-step verification`}
            disabled={!access || !userId}
            onClick={(event) => {
              // Safari doesn't, and the dialog gives the focus back to what had it.
              event.currentTarget.focus()
              setShowing(({ opening }) => ({ opening: opening + 1, dialog: on ? 'off' : 'on', open: true }))
              if (!on) void getSetup()
            }}
          >
            {on ? 'Turn off' : 'Turn on'}
          </Button>
        </div>
      )}
      {showing.opening > 0 && userId && (showing.dialog === 'on' ? (
        <CodeDialog
          key={showing.opening}
          open={showing.open}
          onClose={close}
          title="Turn on two-step verification"
          description="You'll need an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator."
          codeLabel="Then enter the code it shows"
          submitLabel="Turn on"
          unknownText="We couldn't confirm that it's on. Enter a new code to try again."
          ready={setup !== null && setup !== 'failed'}
          autoSubmit
          focusCode={byTouch() ? 'never' : 'ready'}
          send={async (code) => {
            if (setup && setup !== 'failed') onChanged(await confirmTwoStep(setup.setup, code, userId))
          }}
          onFailed={failedWith}
          below={
            <FieldMessage tone="notice">
              There are no backup codes. If you lose your phone, you can&apos;t sign in until you&apos;ve contacted us and we&apos;ve turned this off for you.
            </FieldMessage>
          }
        >
          <AppKey setup={setup} onRetry={getSetup} />
        </CodeDialog>
      ) : (
        <CodeDialog
          key={showing.opening}
          open={showing.open}
          onClose={close}
          title="Turn off two-step verification?"
          description="You'll sign in without a code from then on. Afterwards you can delete Olivetti from your authenticator app."
          codeLabel="Enter the code from your app to confirm it's you"
          submitLabel="Turn off"
          unknownText="We couldn't confirm that it's off. Enter a new code to try again."
          autoSubmit={false}
          focusCode="opening"
          send={async (code) => onChanged(await turnOffTwoStep(code, userId))}
          onFailed={failedWith}
        />
      ))}
    </Row>
  )
}
