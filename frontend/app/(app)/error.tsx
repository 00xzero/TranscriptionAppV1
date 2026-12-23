"use client"

import { useEffect } from 'react'
import { ErrorFallback } from '@/components/ErrorFallback'

// Inside the app shell, so a page that crashes leaves the sidebar, the header
// and a recording in progress, with its controls and leave warning, in place.
export default function AppPageError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error('App page error boundary caught:', error)
  }, [error])

  return (
    <ErrorFallback
      title="Something went wrong"
      description="This page hit an unexpected error. You can try again, or go back to the Library."
      digest={error.digest}
      primary={{ kind: 'button', label: 'Try again', onClick: retry }}
      secondary={{ kind: 'link', label: 'Back to Library', href: '/' }}
    />
  )
}
