import { z } from 'zod'
import { EmailSchema, OAuthProviderSchema } from './auth'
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
  /** This browser first, then the newest. */
  devices: z.array(SignedInDeviceSchema),
})
export type AccountAccess = z.infer<typeof AccountAccessSchema>
