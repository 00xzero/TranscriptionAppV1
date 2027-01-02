import { z } from 'zod'

// Shapes for our own sign-in page (app/auth): what its forms send, and what
// its Server Actions answer.

export const EmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(320))

// WorkOS enforces the real password rules (10+ characters, strength), so this
// only bounds the input.
export const PasswordSchema = z.string().min(1).max(256)

export const CodeSchema = z.string().trim().regex(/^\d{6}$/)

export const OAuthProviderSchema = z.enum(['google', 'microsoft'])
export type OAuthProvider = z.infer<typeof OAuthProviderSchema>

/** Which code a pending sign-in waits for: an emailed one (the first two), or their authenticator app's. */
const ChallengeSchema = z.enum(['email-verification', 'radar', 'authenticator'])
export type Challenge = z.infer<typeof ChallengeSchema>

/** Names a pending code attempt; the page only ever holds this, never the token. */
export const AttemptIdSchema = z.string().regex(/^[a-z0-9]{6,12}-[a-f0-9]{24}$/)

/** Radar's browser signals token, passed through to WorkOS as it is. */
export const SignalsIdSchema = z.string().min(1).max(4096).optional()

/**
 * What the proxy answers an open page whose session is over, as plain text.
 * Next hands exactly this to whoever called the Server Action, so the page can
 * tell it from any other failure (AuthProvider).
 */
export const SESSION_OVER_MESSAGE = "You're signed out. Sign in again to continue."

export const SignInErrorSchema = z.enum([
  'invalid_input',
  'invalid_credentials',
  'email_taken',
  'weak_password',
  'invalid_code',
  // The pending attempt is gone (expired, used, or never ours): start again.
  'code_expired',
  // WorkOS takes three wrong authenticator codes, then no more for this attempt: start again.
  'too_many_codes',
  'reset_link',
  'blocked',
  'unsupported',
  'service',
  // WorkOS signed the person in, but we could not finish (app_users or the
  // session cookie): the attempt is spent, so they sign in again.
  'not_finished',
  // Theirs is marked as deleted, and WorkOS has not let go of it yet.
  'account_deleted',
  'oauth',
  'session',
])
export type SignInError = z.infer<typeof SignInErrorSchema>

const AuthNoticeSchema = z.enum(['account_created', 'password_updated', 'password_saved', 'reset_sent', 'code_sent', 'account_deleted'])
export type AuthNotice = z.infer<typeof AuthNoticeSchema>

const AuthActionResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('idle') }),
  z.object({ kind: z.literal('finish'), url: z.string() }),
  z.object({
    kind: z.literal('code'),
    attempt: AttemptIdSchema,
    challenge: ChallengeSchema,
    email: z.string(),
    notice: AuthNoticeSchema.optional(),
  }),
  z.object({
    kind: z.literal('error'),
    error: SignInErrorSchema,
    // WorkOS's own reason, only for a weak password.
    detail: z.string().optional(),
  }),
  z.object({ kind: z.literal('notice'), notice: AuthNoticeSchema }),
])
export type AuthActionResult = z.infer<typeof AuthActionResultSchema>
