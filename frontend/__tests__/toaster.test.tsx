import { afterEach, expect, test } from 'vitest'
import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { __resetToastsForTesting, toast, Toaster } from '@/components/ui/toaster'

afterEach(() => {
  act(() => __resetToastsForTesting())
})

test('dismisses only the requested toast when its notice moves elsewhere', async () => {
  render(<Toaster />)
  let dismiss: () => void
  act(() => {
    dismiss = toast({ title: 'Previous recording saved' })
    toast({ title: 'Another notification' })
  })
  expect(screen.getByText('Previous recording saved')).toBeInTheDocument()

  act(() => dismiss())
  await waitFor(() => expect(screen.queryByText('Previous recording saved')).not.toBeInTheDocument())
  expect(screen.getByText('Another notification')).toBeInTheDocument()
})
