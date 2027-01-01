'use client'

import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import Image from 'next/image'
import { GoogleAuthenticatorMark, MicrosoftAuthenticatorMark } from '@/components/auth/ProviderMarks'
import { BusyLabel } from '@/components/ui/busy-label'
import { Button } from '@/components/ui/button'
import { CodeField } from '@/components/ui/code-field'
import { DoneTick } from '@/components/ui/done-tick'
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
import { hasMovedOn } from '@/lib/hasMovedOn'
import { useAboveKeyboard } from '@/lib/hooks/useAboveKeyboard'
import { cn } from '@/lib/utils'
import { CouldNotLoad, type AccessProps } from './AccountAccess'
import { Row, RowPanel, Ticked, useRowButton } from './parts'

const PROBLEMS: Record<Exclude<TwoStepProblem, 'ALREADY_ON'>, string> = {
  WRONG_CODE: WRONG_AUTHENTICATOR_CODE,
  SETUP_OVER: 'This took too long. Press Cancel, then turn it on again with a new QR code.',
  TOO_MANY_TRIES: 'Too many tries. Wait ten minutes, then try again.',
}

/** A code that wasn't taken. `field` is for the code itself: the boxes turn red and shake. */
interface Refusal { visit: number; text: string; at: 'field' | 'form' }

type Step = 1 | 2 | 3

/** What is open in the row. `visit` counts the screens shown, so what was said about a code goes with its screen. */
interface Showing { visit: number; panel: 'on' | 'off'; step: Step; open: boolean }

/** A right code's boxes are green for a moment, and then the tick is there long enough to be seen. */
const GREEN_MS = 350
const TICK_MS = 1800
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })

/** Keeps the code in view: above a phone's keyboard, and with what is wrong with it. */
function InView({ refusal, children }: { refusal: Refusal | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useAboveKeyboard(ref)
  useEffect(() => { if (refusal && !hasMovedOn(ref.current?.closest('form'))) ref.current?.scrollIntoView({ block: 'nearest' }) }, [refusal])
  return <div ref={ref}>{children}</div>
}

/** A screen's title. It takes the focus as the screen appears, so a screen reader says where it is, unless a box does. */
function ScreenTitle({ id, takesFocus, children }: { id?: string; takesFocus: boolean; children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (takesFocus) ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView({ block: 'nearest' })
  }, [takesFocus])
  return <h4 ref={ref} id={id} tabIndex={-1} className="text-sm font-semibold text-foreground focus:outline-hidden">{children}</h4>
}

function Progress({ step }: { step: Step }) {
  return (
    <div className="mb-3 flex items-center gap-1.5 text-xs text-muted">
      {[1, 2, 3].map((each) => (
        <span key={each} aria-hidden="true" className={cn('h-[3px] w-8 rounded-full transition-colors', each <= step ? 'bg-accent' : 'bg-border')} />
      ))}
      <span role="status" className="ml-1.5">Step {step} of 3</span>
    </div>
  )
}

const APPS = [
  {
    name: 'Google Authenticator',
    Mark: GoogleAuthenticatorMark,
    iPhone: 'https://apps.apple.com/app/google-authenticator/id388497605',
    Android: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2',
  },
  {
    name: 'Microsoft Authenticator',
    Mark: MicrosoftAuthenticatorMark,
    iPhone: 'https://apps.apple.com/app/microsoft-authenticator/id983156458',
    Android: 'https://play.google.com/store/apps/details?id=com.azure.authenticator',
  },
] as const

/** Linked rather than only named: the stores are full of other makers' apps with the same words in their names. */
function GetAnApp() {
  return (
    <>
      <ul className="my-3 grid gap-2.5 lg:grid-cols-2">
        {APPS.map(({ name, Mark, ...stores }) => (
          <li key={name} className="flex items-center gap-3 rounded-md border border-border bg-surface px-3 py-2.5">
            <Mark className="h-11 w-11 shrink-0 rounded-[10px] border border-border" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{name}</p>
              <p className="flex gap-4 text-[13px]">
                {(['iPhone', 'Android'] as const).map((phone) => (
                  <a
                    key={phone}
                    href={stores[phone]}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${name} for ${phone}, opens in a new tab`}
                    className="rounded-xs text-trust-blue underline underline-offset-4 dark:text-foreground pointer-coarse:py-1.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-trust-blue/50"
                  >
                    {phone}
                  </a>
                ))}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <FieldMessage tone="notice">
        There are no backup codes. If you lose your phone, you can&apos;t sign in until you&apos;ve contacted us and we&apos;ve turned this off for you.
      </FieldMessage>
    </>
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
        <p className="text-foreground">It adds Olivetti to the app&apos;s list.</p>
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

export function TwoStepRow({ access, failed, onRetry, onChanged, onUnsure }: AccessProps & {
  onChanged: (on: boolean) => void
  /** It was changed elsewhere, or may have been changed here. */
  onUnsure: () => void
}) {
  const { userId } = useAuth()
  const titleId = useId()
  const errorId = useId()
  const [showing, setShowing] = useState<Showing>({ visit: 0, panel: 'on', step: 1, open: false })
  const [setup, setSetup] = useState<TwoStepSetup | 'failed' | null>(null)
  /** It was just turned on: first the boxes turn green, then a tick takes their place. */
  const [done, setDone] = useState<'green' | 'tick' | null>(null)
  const asked = useRef(0)
  const { open, panel, step } = showing
  const button = useRowButton('twoStep', open)
  // While the tick is shown, the rest of the row waits to say so.
  const on = open ? panel === 'off' : access?.twoStep

  const show = (next: Partial<Showing>) => setShowing((was) => ({ ...was, ...next, visit: was.visit + 1 }))
  const close = () => {
    asked.current += 1
    setShowing((was) => ({ ...was, open: false }))
  }

  /** `scanned`: this set-up's entry may be in their app by now, and is of no use. */
  const failedWith = (error: unknown, scanned: boolean) => {
    const problem = error instanceof TwoStepError ? error.problem : null
    if (problem === null || problem === 'ALREADY_ON') onUnsure()
    if (problem !== 'ALREADY_ON') return
    close()
    toast({
      title: 'Two-step verification was already turned on',
      // Before a new QR code there is no such entry. The one they have may be the one that works.
      description: scanned
        ? 'It was done in another tab or on another device. If you just added Olivetti to your app, delete that new entry.'
        : 'Keep Olivetti in your authenticator app: you need its codes to sign in.',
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
      if (error instanceof TwoStepError && error.problem === 'ALREADY_ON') failedWith(error, false)
      else setSetup('failed')
    }
  }
  const ready = setup !== null && setup !== 'failed'

  const [refusal, submit, busy] = useActionState(async (_: Refusal | null, form: FormData): Promise<Refusal | null> => {
    const refuse = (text: string, at: Refusal['at']) => ({ visit: showing.visit, text, at })
    const code = CodeSchema.safeParse(form.get('code'))
    if (!code.success) return refuse(WRONG_AUTHENTICATOR_CODE, 'field')
    if (!userId || (panel === 'on' && !ready)) return null
    try {
      if (panel === 'off') onChanged(await turnOffTwoStep(code.data, userId))
      else if (ready) {
        onChanged(await confirmTwoStep(setup.setup, code.data, userId))
        // Still busy, so the code stays in its boxes and nothing can be pressed.
        setDone('green')
        await pause(GREEN_MS)
        setDone('tick')
        await pause(TICK_MS)
      }
      close()
      return null
    } catch (error) {
      failedWith(error, true)
      if (!(error instanceof TwoStepError)) {
        return refuse(`We couldn't confirm that it's ${panel}. Enter a new code to try again.`, 'form')
      }
      if (error.problem === 'ALREADY_ON') return null
      return refuse(PROBLEMS[error.problem], error.problem === 'WRONG_CODE' ? 'field' : 'form')
    }
  }, null)
  const current = refusal?.visit === showing.visit ? refusal : null
  const { shakeRef } = useRefusedField(current?.at === 'field' ? current : null, busy)
  const shown = busy ? null : current

  return (
    <Row
      id="twoStep"
      hint={on
        ? "You're asked for a code each time you sign in. Getting a new phone? Turn this off while you still have the old one, then turn it on again with the new one."
        : "When you sign in, you'll also be asked for a code from an app on your phone. A stolen password isn't enough on its own."}
      onEscape={open ? () => { if (!busy) close() } : undefined}
      below={
        <RowPanel open={open} label={panel === 'on' ? 'Turn on two-step verification' : 'Turn off two-step verification'}>
          <div className="grid *:[grid-area:1/1]">
            {/* Kept under the tick, so the row stays as tall. */}
            <form action={submit} className={cn('flex min-w-0 flex-col', done === 'tick' && 'invisible')}>
              {panel === 'on' && <Progress step={step} />}
              <div key={showing.visit} className={cn('animate-[slideDown_180ms_ease-out] text-sm', panel === 'on' && 'min-h-51')}>
                {step === 1 && (
                  <>
                    <ScreenTitle takesFocus>Get an authenticator app on your phone</ScreenTitle>
                    <p className="mt-1 text-muted">It&apos;s free, and shows a new code every 30 seconds. Already have one? Press Next.</p>
                    <GetAnApp />
                  </>
                )}
                {step === 2 && (
                  <>
                    <ScreenTitle takesFocus>Scan this with the app</ScreenTitle>
                    <div className="mt-3"><AppKey setup={setup} onRetry={getSetup} /></div>
                  </>
                )}
                {step === 3 && (
                  <>
                    <ScreenTitle id={titleId} takesFocus={false}>
                      {panel === 'on' ? 'Enter the code it shows' : 'Turn off two-step verification?'}
                    </ScreenTitle>
                    <p className="mt-1 text-muted">
                      {panel === 'on'
                        ? 'This checks that the app is set up properly.'
                        : "Enter the code from your app to confirm it's you. You'll sign in without a code from then on, and can delete Olivetti from the app."}
                    </p>
                    <div className="mt-5">
                      <InView refusal={shown}>
                        <div ref={shakeRef}>
                          <CodeField
                            name="code"
                            disabled={busy}
                            invalid={shown?.at === 'field'}
                            accepted={done !== null}
                            // Turning it off is decided by the button.
                            autoSubmit={panel === 'on'}
                            focusOnOpen="in place"
                            aria-labelledby={titleId}
                            aria-describedby={shown ? errorId : undefined}
                          />
                        </div>
                        {/* As tall without a message, so nothing moves when one comes. */}
                        <div className="mt-1.5 flex min-h-10 justify-center">
                          {shown && <FieldMessage tone="error" id={errorId}>{shown.text}</FieldMessage>}
                        </div>
                      </InView>
                    </div>
                  </>
                )}
              </div>
              {/* The second click of a double-click lands on the next screen's button, which it wasn't meant for. */}
              <div
                className="mt-3 flex justify-end gap-3"
                onClickCapture={(event) => { if (event.detail > 1) { event.preventDefault(); event.stopPropagation() } }}
              >
                {panel === 'on' && step > 1 && (
                  <Button type="button" variant="ghost" disabled={busy} className="mr-auto" onClick={() => show({ step: step === 3 ? 2 : 1 })}>Back</Button>
                )}
                {step < 3 ? (
                  <Button key="next" type="button" variant="primary" disabled={step === 2 && !ready} onClick={() => show({ step: step === 1 ? 2 : 3 })}>Next</Button>
                ) : (
                  <Button key="send" type="submit" variant="primary" disabled={busy} aria-busy={busy}>
                    <BusyLabel busy={busy && !done}>{panel === 'on' ? 'Turn on' : 'Turn off'}</BusyLabel>
                  </Button>
                )}
              </div>
            </form>
            {done === 'tick' && (
              <div className="flex flex-col items-center justify-center gap-3">
                <DoneTick />
                <p aria-hidden="true" className="animate-[slideDown_200ms_ease-out_300ms_backwards] text-[15px] font-medium text-foreground">Two-step verification is on</p>
              </div>
            )}
          </div>
        </RowPanel>
      }
    >
      <span role="status" className="sr-only">{open && done && 'Two-step verification is on'}</span>
      {!open && !access && failed ? <CouldNotLoad what="this" onRetry={onRetry} /> : (
        <div aria-busy={!access} className="flex shrink-0 items-center gap-4">
          {!open && on && <Ticked>On</Ticked>}
          {/* One button for all three, so it keeps the focus as it changes. */}
          <Button
            ref={button}
            aria-label={open ? undefined : `${on ? 'Turn off' : 'Turn on'} two-step verification`}
            disabled={open ? busy : !access || !userId}
            // Not `invisible`: that fades too, and what isn't visible yet can't take the focus.
            className={cn(open && done && 'disabled:opacity-0')}
            onClick={() => {
              if (open) return close()
              setDone(null)
              show({ panel: on ? 'off' : 'on', step: on ? 3 : 1, open: true })
              if (!on) void getSetup()
            }}
          >
            {open ? 'Cancel' : on ? 'Turn off' : 'Turn on'}
          </Button>
        </div>
      )}
    </Row>
  )
}
