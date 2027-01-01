import { useState } from 'react'
import { requestPasswordReset } from '@/app/auth/actions'

/** The answer can come at once, which looks as if nothing was sent. So it is held back this long. */
const ASKING_MS = 1500
/**
 * How long until another link can be asked for. WorkOS sends an address three a
 * minute, of links and of codes, and refuses the rest, which we can't say: we would be promising a link
 * that isn't coming.
 */
const WAIT_MS = 60_000

/** When another email can be asked for, if one was just sent. The sign-in page waits as long, for links and codes. */
export const nextEmailAt = () => Date.now() + WAIT_MS

export type ResetAnswer = 'none' | 'sent' | 'failed'

export interface PasswordReset {
  sending: boolean
  answer: ResetAnswer
  /** When another can be asked for. In the past if one can be now. */
  againAt: number
  request: (email: string) => Promise<void>
}

/** Asking for a link that sets a new password. Kept above the dialog, so closing it doesn't end the wait. */
export function usePasswordReset(): PasswordReset {
  const [sending, setSending] = useState(false)
  const [answer, setAnswer] = useState<ResetAnswer>('none')
  const [againAt, setAgainAt] = useState(0)

  const request = async (email: string) => {
    setSending(true)
    const shown = new Promise((resolve) => setTimeout(resolve, ASKING_MS))
    const form = new FormData()
    form.set('email', email)
    let next: ResetAnswer = 'failed'
    try {
      if ((await requestPasswordReset({ kind: 'idle' }, form)).kind === 'notice') next = 'sent'
    } catch {
      // The answer says so.
    }
    await shown
    setSending(false)
    setAnswer(next)
    if (next === 'sent') setAgainAt(nextEmailAt())
  }

  return { sending, answer, againAt, request }
}
