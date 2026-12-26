'use client'

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { useAuth } from '@/lib/auth/AuthProvider'
import { dialogOpen } from '@/lib/dialogOpen'
import { forgetSearchLeft, wasSearchLeft } from '@/lib/search/returnToSearch'
import SearchHost from './SearchHost'

const SearchContext = createContext<() => void>(() => {})

/** Opens search. */
export const useOpenSearch = () => useContext(SearchContext)

/**
 * Search, from any page: the header's button or ⌘K / Ctrl+K. What was typed,
 * the filters and the place in the results are kept while the app is open, in
 * memory only, and go with the account. Back to a page it was left from finds
 * it open again.
 */
export function SearchProvider({ children }: { children: ReactNode }) {
  const { userId } = useAuth()
  const [open, setOpen] = useState(false)
  /** How many times it has been opened. Nothing of it is loaded before the first. */
  const [visit, setVisit] = useState(0)
  /** Whether Back opened it, so it is to be as it was left. */
  const [returned, setReturned] = useState(false)

  const show = useCallback((byBack: boolean) => {
    setReturned(byBack)
    setOpen(true)
    setVisit((count) => count + 1)
  }, [])
  const openSearch = useCallback(() => show(false), [show])
  const close = useCallback(() => {
    forgetSearchLeft()
    setOpen(false)
  }, [])

  useEffect(() => {
    if (!userId) return
    const onPopState = () => {
      if (wasSearchLeft()) show(true)
      // It belongs to the page it was opened on.
      else setOpen(false)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [show, userId])

  useEffect(() => {
    if (!userId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      // Held here even when it does nothing: it would go to the browser's address bar.
      event.preventDefault()
      if (event.repeat) return
      if (open) close()
      else if (!dialogOpen()) openSearch()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [close, open, openSearch, userId])

  return (
    <SearchContext.Provider value={openSearch}>
      {children}
      {userId && visit > 0 && <SearchHost open={open} visit={visit} returned={returned} onClose={close} />}
    </SearchContext.Provider>
  )
}
