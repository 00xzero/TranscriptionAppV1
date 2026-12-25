import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { EmptyState } from '@/components/EmptyState'

vi.mock('@/lib/hairline', () => { throw new Error('Failed to load chunk') })

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class {})
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
})
afterEach(() => { vi.unstubAllGlobals() })

test('a drawing that never loads leaves the words, and throws nothing', async () => {
  const rejected = vi.fn()
  process.on('unhandledRejection', rejected)
  try {
    render(<EmptyState figure="drawer" eyebrow="Library" title="No transcripts yet" description="Upload one." />)
    await import('@/lib/hairline').catch(() => {})
    // Node reports a rejection nothing caught once the turn is over.
    await new Promise((resolve) => setTimeout(resolve))
    expect(rejected).not.toHaveBeenCalled()
    expect(screen.getByText('No transcripts yet')).toBeVisible()
  } finally {
    process.off('unhandledRejection', rejected)
  }
})
