'use client'

import { Suspense, useLayoutEffect, useRef, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { PeopleDirectoryProvider } from '@/lib/people/PeopleDirectoryContext'
import { PeopleListSkeleton, PeopleListView } from './PeopleListView'

/**
 * Everything under /people: the list, and whatever the route adds over it (a
 * person's dialog). Held by the layout, so the list keeps its search, filters,
 * scroll and data while a person opens and closes (spec §4).
 */
export function PeopleShell({ children }: { children: ReactNode }) {
  // Anything below /people is a dialog over the list. The list is put out of
  // reach while one is open: the dialog opens at once, while the list may still
  // be loading, and the modal's own hiding deliberately leaves live regions,
  // such as the list's loading status, exposed behind it.
  const overlaid = usePathname()?.replace(/\/+$/, '') !== '/people'
  // Next brings a new page's own content to the top, but /people's page draws
  // nothing: arriving would keep the scroll of the page before. Only on
  // arriving, so the list stays put while a person opens and closes.
  const listRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // In braces: newer browsers answer with a promise, which an effect mustn't return.
    listRef.current?.scrollIntoView()
  }, [])
  // useSearchParams (the editor's ?from) needs Suspense boundaries.
  return (
    <PeopleDirectoryProvider>
      {/* inert takes it from the keyboard and the pointer; aria-hidden says
          the same to tools that do not read inert. */}
      <div ref={listRef} inert={overlaid} aria-hidden={overlaid || undefined}>
        <Suspense fallback={<PeopleListSkeleton />}>
          <PeopleListView />
        </Suspense>
      </div>
      <Suspense fallback={null}>{children}</Suspense>
    </PeopleDirectoryProvider>
  )
}
