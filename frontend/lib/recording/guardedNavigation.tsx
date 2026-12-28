"use client"

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, type ComponentProps } from 'react'
import { holdLeave } from '@/lib/editor/leaveGuard'
import { refuseOpening } from '@/lib/transcripts/refuseOpening'

// Every in-app navigation goes through these wrappers. While recording, they
// let it through: the dangerous boundaries for a recording are leaving the JS
// runtime (`beforeunload`, installed app-level in `RecordingSessionProvider`)
// and crossing the auth/context boundary (the sign-out guard in `Sidebar`).
// While the editor has changes not saved yet, they hand the navigation to it
// (`holdLeave`), and it goes once they are saved or the user leaves anyway.
// A transcript being deleted from this tab can't be opened from it.

type GuardedLinkProps = Omit<ComponentProps<typeof Link>, 'href'> & { href: string }

export function GuardedLink({ onNavigate, ...props }: GuardedLinkProps) {
  const { href, replace, scroll } = props
  return (
    <Link
      {...props}
      onNavigate={(event) => {
        let stopped = false
        onNavigate?.({ preventDefault: () => { stopped = true; event.preventDefault() } })
        if (stopped) return
        if (refuseOpening(href)) event.preventDefault()
        else if (holdLeave({ href, replace, scroll })) event.preventDefault()
      }}
    />
  )
}

export function useGuardedNavigate(): {
  /** `leaving` runs only if the user really goes, right before they do. */
  push: (href: string, leaving?: () => void) => void
  replace: (href: string) => void
  back: () => void
} {
  const router = useRouter()

  const push = useCallback((href: string, leaving?: () => void) => {
    if (refuseOpening(href)) return
    const go = () => {
      leaving?.()
      router.push(href)
    }
    if (!holdLeave(go)) go()
  }, [router])
  const replace = useCallback((href: string) => {
    const go = () => router.replace(href)
    if (!holdLeave(go)) go()
  }, [router])
  const back = useCallback(() => {
    const go = () => router.back()
    if (!holdLeave(go)) go()
  }, [router])

  return { push, replace, back }
}
