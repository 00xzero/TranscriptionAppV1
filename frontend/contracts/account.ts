import { z } from 'zod'
import { CodeSchema, EmailSchema, OAuthProviderSchema } from './auth'
import { TEXT_LIMITS } from './limits'

// What Settings > Account reads and changes through /api/account.

const AccountNameSchema = z.string()
  .transform((name) => name.trim().replace(/\s+/g, ' '))
  // Counted as the field counts, so an emoji is one.
  .refine((name) => name !== '' && Array.from(name).length <= TEXT_LIMITS.accountName)

/** POST /api/account/name, and its answer: the name as it was saved. */
export const AccountNameBodySchema = z.object({ name: AccountNameSchema })

/** POST /api/account/delete: the account's own email, typed to confirm. */
export const AccountDeleteBodySchema = z.object({ email: EmailSchema })
/** Its answer. */
export const AccountDeletedSchema = z.object({ deleted: z.literal(true) })

const SignedInDeviceSchema = z.object({
  /** Null when the browser said nothing we know. */
  browser: z.string().nullable(),
  system: z.string().nullable(),
  handheld: z.boolean(),
  signedInAt: z.iso.datetime(),
  /** The browser that asked. */
  current: z.boolean(),
})
export type SignedInDevice = z.infer<typeof SignedInDeviceSchema>

/** GET /api/account/access: the ways into the account, and who is in. */
export const AccountAccessSchema = z.object({
  /** The Google and Microsoft sign-ins WorkOS has linked. */
  connected: z.array(OAuthProviderSchema),
  /** Whether a code from an authenticator app is asked for at sign-in. */
  twoStep: z.boolean(),
  /** This browser first, then the newest. */
  devices: z.array(SignedInDeviceSchema),
})
export type AccountAccess = z.infer<typeof AccountAccessSchema>

/** POST /api/account/two-step/start answers with what an authenticator app needs. Nothing is on yet. */
export const TwoStepSetupSchema = z.object({
  /** Sealed: whose set-up this is. It comes back with the first code. */
  setup: z.string().min(1).max(4096),
  /** A picture, as a data: address. */
  qrCode: z.string().startsWith('data:image/'),
  /** The same key, for typing. */
  key: z.string().min(1),
})
export type TwoStepSetup = z.infer<typeof TwoStepSetupSchema>

/** POST /api/account/two-step/confirm: the app's first code turns it on. */
export const TwoStepConfirmBodySchema = TwoStepSetupSchema.pick({ setup: true }).extend({ code: CodeSchema })
/** POST /api/account/two-step/turn-off: a current code turns it off. */
export const TwoStepOffBodySchema = z.object({ code: CodeSchema })
/** What both answer: whether it is on now. */
export const TwoStepStateSchema = z.object({ twoStep: z.boolean() })

/** Why one of the three said no, as `code` in its answer. */
export const TwoStepProblemSchema = z.enum(['WRONG_CODE', 'SETUP_OVER', 'ALREADY_ON', 'TOO_MANY_TRIES'])
export type TwoStepProblem = z.infer<typeof TwoStepProblemSchema>
