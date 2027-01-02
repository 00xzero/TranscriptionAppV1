import type { FormEvent, ReactNode, Ref } from 'react'
import { GoogleMark, MicrosoftMark } from '@/components/auth/ProviderMarks'
import { Button } from '@/components/ui/button'
import { CodeField } from '@/components/ui/code-field'
import { FieldMessage } from '@/components/ui/field-message'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordField } from '@/components/ui/password-field'
import { Spinner } from '@/components/ui/spinner'
import { useSecondsUntil } from '@/lib/clock'
import { SUPPORT_EMAIL } from '@/lib/support'
import { cn } from '@/lib/utils'
import type { Message, Mode, PendingCode } from './sign-in-types'

type FormAction = (formData: FormData) => void

type StepProps = {
  top: ReactNode
  below: ReactNode
  busy: boolean
}

type FieldProps = {
  fieldError?: string
  fieldRef: Ref<HTMLInputElement>
  shakeRef: Ref<HTMLDivElement>
}

function invalidField(error?: string) {
  return error ? { 'aria-invalid': true as const, 'aria-describedby': FIELD_ERROR_ID } : {}
}

export function StartStep({
  mode, email, next, top, below, busy, googleWaiting, microsoftWaiting,
  fieldError, fieldRef, shakeRef, emailAction, onOAuthSubmit, onSwitchMode,
}: StepProps & FieldProps & {
  mode: Mode
  email: string
  next: string
  googleWaiting: boolean
  microsoftWaiting: boolean
  emailAction: FormAction
  onOAuthSubmit: (event: FormEvent<HTMLFormElement>) => void
  onSwitchMode: (mode: Mode) => void
}) {
  const signingUpNow = mode === 'sign-up'
  return (
    <Column
      title={signingUpNow ? 'Start your library.' : 'Every voice, on the page.'}
      lede={signingUpNow ? 'Create an account to record and transcribe.' : 'Sign in to your library of transcripts.'}
    >
      {top}
      <div className="flex flex-col gap-3">
        <OAuthButton
          provider="google"
          next={next}
          disabled={busy}
          waiting={googleWaiting}
          mark={<GoogleMark className="h-[17px] w-[17px] shrink-0" />}
          onSubmit={onOAuthSubmit}
        >
          Continue with Google
        </OAuthButton>
        <OAuthButton
          provider="microsoft"
          next={next}
          disabled={busy}
          waiting={microsoftWaiting}
          mark={<MicrosoftMark className="h-[17px] w-[17px] shrink-0" />}
          onSubmit={onOAuthSubmit}
        >
          Continue with Microsoft
        </OAuthButton>
      </div>
      <div className="flex items-center gap-3 font-mono text-[0.7rem] uppercase tracking-[0.12em] text-muted before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
        or
      </div>
      <form action={emailAction} noValidate className="flex flex-col gap-3">
        <Field id="email" label="Email" error={fieldError} controlRef={shakeRef}>
          <Input
            ref={fieldRef}
            id="email"
            name="email"
            type="email"
            // Signing in, it's the account name of a saved password, so Chrome
            // offers saved logins here rather than the addresses it keeps.
            autoComplete={signingUpNow ? 'email' : 'username'}
            placeholder="you@example.com"
            defaultValue={email}
            required
            className="h-10 text-[15px]"
            {...invalidField(fieldError)}
          />
        </Field>
        <Button type="submit" variant="ink" size="lg" disabled={busy}>
          Continue with email
        </Button>
      </form>
      {below}
      <Footer>
        {signingUpNow ? 'Already have an account? ' : 'New to olivetti? '}
        <TextButton onClick={() => onSwitchMode(signingUpNow ? 'sign-in' : 'sign-up')}>
          {signingUpNow ? 'Sign in' : 'Create an account'}
        </TextButton>
      </Footer>
    </Column>
  )
}

export function PasswordStep({
  mode, email, next, top, below, busy, pending, fieldError, fieldRef, shakeRef,
  action, onChangeEmail, onForgotPassword,
}: StepProps & FieldProps & {
  mode: Mode
  email: string
  next: string
  pending: boolean
  action: FormAction
  onChangeEmail: () => void
  onForgotPassword: () => void
}) {
  const signingUpNow = mode === 'sign-up'
  return (
    <Column
      title={signingUpNow ? 'Choose a password.' : 'Welcome back.'}
      lede={
        signingUpNow
          ? "At least 10 characters. We'll email you a code to confirm the address."
          : 'Enter your password to open your library.'
      }
    >
      {top}
      <form action={action} className="flex flex-col gap-3">
        <div className="flex min-w-0 items-center justify-between gap-3 rounded-sm border border-border px-3 py-2 text-[15px]">
          <span className="truncate">{email}</span>
          <TextButton onClick={onChangeEmail}>Change</TextButton>
        </div>
        {/* For password managers: the account this password belongs to. */}
        <input type="email" name="email" value={email} autoComplete="username" readOnly hidden />
        <input type="hidden" name="next" value={next} />
        <Field
          id="password"
          label="Password"
          error={fieldError}
          controlRef={shakeRef}
          aside={
            signingUpNow ? undefined : <TextButton onClick={onForgotPassword}>Forgot password?</TextButton>
          }
        >
          <PasswordField
            ref={fieldRef}
            id="password"
            name="password"
            autoComplete={signingUpNow ? 'new-password' : 'current-password'}
            placeholder={signingUpNow ? 'A new password' : 'Your password'}
            required
            autoFocus
            className="h-10 text-[15px]"
            {...invalidField(fieldError)}
          />
        </Field>
        <SubmitButton waiting={pending} disabled={busy}>
          {signingUpNow ? 'Create account' : 'Sign in'}
        </SubmitButton>
      </form>
      {below}
    </Column>
  )
}

export function CodeStep({
  code, top, below, busy, verifying, resending, againAt, fieldError, shakeRef,
  verifyAction, resendAction, onStartAgain, onChangeEmail, onLostPhone,
}: StepProps & Pick<FieldProps, 'fieldError' | 'shakeRef'> & {
  code: PendingCode
  verifying: boolean
  resending: boolean
  /** When another code can be asked for. */
  againAt: number
  verifyAction: FormAction
  resendAction: FormAction
  onStartAgain: () => void
  onChangeEmail: () => void
  onLostPhone: () => void
}) {
  const fromApp = code.challenge === 'authenticator'
  const radar = code.challenge === 'radar'
  const at = code.email.lastIndexOf('@')
  const localPart = at < 0 ? code.email : code.email.slice(0, at)
  const domain = at < 0 ? '' : code.email.slice(at)
  return (
    <Column
      title={fromApp ? 'One more step.' : radar ? "Confirm it's you." : 'Check your email.'}
      lede={fromApp ? 'Enter the code from your authenticator app.' : (
        <>
          We sent a 6-digit code to{' '}
          <span className="inline-flex max-w-full align-bottom text-foreground" title={code.email}>
            <span className="truncate">{localPart}</span>
            <span className="max-w-full shrink-0 truncate">{domain}{!radar && '.'}</span>
          </span>
          {radar && ' to confirm it’s you.'}
        </>
      )}
    >
      {top}
      <form action={verifyAction} className="flex flex-col gap-3">
        <input type="hidden" name="attempt" value={code.attempt} />
        <div className="flex flex-col gap-1.5">
          <div ref={shakeRef}>
            <CodeField
              name="code"
              disabled={busy}
              invalid={!!fieldError}
              aria-describedby={fieldError ? FIELD_ERROR_ID : undefined}
            />
          </div>
          {fieldError && <FieldError className="justify-center text-center">{fieldError}</FieldError>}
        </div>
        <SubmitButton waiting={verifying} disabled={busy}>
          Continue
        </SubmitButton>
      </form>
      {below}
      <div className="flex items-center justify-center gap-4 text-sm">
        {fromApp && <TextButton onClick={onLostPhone} disabled={busy}>I&apos;ve lost my phone</TextButton>}
        {fromApp || radar ? (
          <TextButton onClick={onStartAgain} disabled={busy}>Start again</TextButton>
        ) : (
          <form action={resendAction}>
            <input type="hidden" name="attempt" value={code.attempt} />
            <ResendButton waiting={resending} disabled={busy} againAt={againAt} />
          </form>
        )}
        {!fromApp && <TextButton onClick={onChangeEmail} disabled={busy}>Use a different email</TextButton>}
      </div>
    </Column>
  )
}

/** There are no backup codes: only we can let them in again, from the WorkOS dashboard. */
export function LostPhoneStep({ onBack }: { onBack: () => void }) {
  return (
    <Column title="Lost your phone?" lede="We can turn off two-step verification for you.">
      <div className="flex flex-col gap-3 rounded-md border border-border bg-field/50 px-5 py-4 text-[15px] leading-relaxed">
        <p>Write to us from the email address you sign in with:</p>
        <p className="font-semibold wrap-anywhere">{SUPPORT_EMAIL}</p>
        <p>Once we&apos;ve checked it&apos;s you, we&apos;ll turn it off and you can sign in without a code.</p>
      </div>
      <p className="text-center text-[0.8125rem] text-muted">Any device that&apos;s still signed in keeps working.</p>
      <Footer>
        <TextButton onClick={onBack}>Back to the code</TextButton>
      </Footer>
    </Column>
  )
}

export function ForgotStep({
  email, top, below, busy, pending, againAt, action, onBack,
}: StepProps & {
  email: string
  pending: boolean
  /** When another link can be asked for; 0 before the first. */
  againAt: number
  action: FormAction
  onBack: () => void
}) {
  return (
    <Column title="Reset your password." lede="We'll email you a link to choose a new one.">
      {top}
      <form action={action} className="flex flex-col gap-3">
        <Field id="forgot-email" label="Email">
          <Input
            id="forgot-email"
            name="email"
            type="email"
            autoComplete="email"
            defaultValue={email}
            required
            autoFocus
            className="h-10 text-[15px]"
          />
        </Field>
        <SendLinkButton waiting={pending} disabled={busy} againAt={againAt} />
      </form>
      {below}
      <Footer>
        <TextButton onClick={onBack}>Back to sign in</TextButton>
      </Footer>
    </Column>
  )
}

export function ResetStep({
  resetToken, next, top, below, busy, pending, fieldError, fieldRef, shakeRef,
  action, onNewLink, onBack,
}: StepProps & FieldProps & {
  resetToken: string
  next: string
  pending: boolean
  action: FormAction
  onNewLink: () => void
  onBack: () => void
}) {
  return (
    <Column title="Choose a new password." lede="At least 10 characters.">
      {top}
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="token" value={resetToken} />
        <input type="hidden" name="next" value={next} />
        <Field id="new-password" label="New password" error={fieldError} controlRef={shakeRef}>
          <PasswordField
            ref={fieldRef}
            id="new-password"
            name="password"
            autoComplete="new-password"
            required
            autoFocus
            className="h-10 text-[15px]"
            {...invalidField(fieldError)}
          />
        </Field>
        <SubmitButton waiting={pending} disabled={busy}>
          Save and sign in
        </SubmitButton>
      </form>
      {below}
      <Footer>
        <TextButton onClick={onNewLink}>Send a new link</TextButton>
        {' · '}
        <TextButton onClick={onBack}>Back to sign in</TextButton>
      </Footer>
    </Column>
  )
}

/** One step: the heading and its line, centred, over the 390px controls. */
function Column({ title, lede, children }: { title: string; lede: ReactNode; children: ReactNode }) {
  return (
    <div className="flex w-fit max-w-full flex-col items-center text-center">
      <h1 className="mb-3.5 font-serif text-[3.5rem] leading-[1.15] font-[350] tracking-[-0.02em] text-balance max-[499px]:text-[3.2rem] max-[349px]:text-[2.375rem]">
        {title}
      </h1>
      <p className="mb-8 max-w-full text-lg text-muted max-[767px]:text-base">{lede}</p>
      <div className="flex w-[min(390px,100%)] flex-col gap-3.5 text-left">{children}</div>
    </div>
  )
}

function Field({
  id,
  label,
  aside,
  error,
  controlRef,
  children,
}: {
  id: string
  label: string
  aside?: ReactNode
  error?: string
  /** Wraps the field's control, for something to shake. */
  controlRef?: Ref<HTMLDivElement>
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between">
        <Label htmlFor={id} className="text-[0.8rem] text-muted">
          {label}
        </Label>
        {aside}
      </div>
      {controlRef ? <div ref={controlRef}>{children}</div> : children}
      {error && <FieldError>{error}</FieldError>}
    </div>
  )
}

const FIELD_ERROR_ID = 'sign-in-field-error'

/** A message about the field above it, named by that field's aria-describedby. */
function FieldError({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <FieldMessage tone="error" id={FIELD_ERROR_ID} className={className}>
      {children}
    </FieldMessage>
  )
}

function Footer({ children }: { children: ReactNode }) {
  return <p className="mt-6 text-center text-sm text-muted">{children}</p>
}

function TextButton({
  className,
  type = 'button',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={cn(
        'shrink-0 cursor-pointer text-[0.8125rem] font-medium whitespace-nowrap text-accent underline-offset-[3px] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-50',
        className
      )}
      {...props}
    />
  )
}

export function MessageLine({
  message,
  className,
  onSignIn,
}: {
  message: Message
  className?: string
  onSignIn: () => void
}) {
  return (
    <FieldMessage tone={message.tone} className={className}>
      {message.text}
      {message.switchToSignIn && (
        <>
          {' '}
          <TextButton onClick={onSignIn}>Sign in instead</TextButton>
        </>
      )}
    </FieldMessage>
  )
}

function OAuthButton({
  provider,
  next,
  disabled,
  waiting,
  mark,
  onSubmit,
  children,
}: {
  provider: 'google' | 'microsoft'
  next: string
  disabled: boolean
  waiting: boolean
  mark: ReactNode
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  children: ReactNode
}) {
  return (
    <form method="post" action={`/auth/oauth/${provider}`} data-provider={provider} onSubmit={onSubmit}>
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="signalsId" defaultValue="" />
      <Button
        type="submit"
        variant="secondary"
        size="lg"
        disabled={disabled}
        aria-busy={waiting || undefined}
        className="disabled:aria-busy:opacity-100"
      >
        {/* The spinner takes the logo's place, so the label stays put. */}
        {waiting ? <Spinner className="h-[17px] w-[17px] shrink-0 text-muted" /> : mark}
        {children}
      </Button>
    </form>
  )
}

/**
 * A step's main button. While its answer is coming it spins and stays at full
 * strength; the other buttons are only disabled.
 */
function SubmitButton({ waiting, disabled, children }: { waiting: boolean; disabled: boolean; children: ReactNode }) {
  return (
    <Button
      type="submit"
      variant="ink"
      size="lg"
      disabled={disabled}
      aria-busy={waiting || undefined}
      className="disabled:aria-busy:opacity-100"
    >
      <WithSpinner on={waiting} className="h-4 w-4">
        {children}
      </WithSpinner>
    </Button>
  )
}

/** Counts down to when another link can be asked for, as the one in Settings does. */
function SendLinkButton({ waiting, disabled, againAt }: { waiting: boolean; disabled: boolean; againAt: number }) {
  const wait = useSecondsUntil(againAt)
  return (
    <SubmitButton waiting={waiting} disabled={disabled || wait > 0}>
      <span className="tabular-nums">
        {againAt === 0 ? 'Send reset link' : wait > 0 ? `Send again in ${wait}s` : 'Send again'}
      </span>
    </SubmitButton>
  )
}

/** The same for a code. */
function ResendButton({ waiting, disabled, againAt }: { waiting: boolean; disabled: boolean; againAt: number }) {
  const wait = useSecondsUntil(againAt)
  return (
    <TextButton
      type="submit"
      disabled={disabled || wait > 0}
      aria-busy={waiting || undefined}
      // Not faded: how long is left is there to be read.
      className="tabular-nums disabled:cursor-default disabled:text-muted disabled:no-underline disabled:opacity-100"
    >
      <WithSpinner on={waiting} className="h-3 w-3">
        {wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
      </WithSpinner>
    </TextButton>
  )
}

/** A label with the spinner hung off its left edge, so the label doesn't move when it starts. */
function WithSpinner({ on, className, children }: { on: boolean; className: string; children: ReactNode }) {
  return (
    <span className="relative">
      {on && <Spinner className={cn('absolute top-1/2 right-full mr-2 -translate-y-1/2', className)} />}
      {children}
    </span>
  )
}
