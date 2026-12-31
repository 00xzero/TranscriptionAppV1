import { describe, expect, test } from 'vitest'
import React, { useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

const content = (
  <DialogContent>
    <DialogTitle>Settings</DialogTitle>
    <DialogDescription>Choose.</DialogDescription>
    {/* It takes the focus before the dialog can ask what had it. */}
    <input aria-label="Name" autoFocus />
  </DialogContent>
)

function FromButton({ mountedWhileOpenOnly = false }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {mountedWhileOpenOnly
        ? open && <Dialog open onOpenChange={setOpen}>{content}</Dialog>
        : <Dialog open={open} onOpenChange={setOpen}>{content}</Dialog>}
    </>
  )
}

function FromMenu() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setOpen(true)}>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog open={open} onOpenChange={setOpen} heading="Delete it?" description="For good." onConfirm={() => {}} />
    </>
  )
}

describe('a dialog that no DialogTrigger opened', () => {
  test.each([false, true])('gives focus back to what opened it (mounted only while open: %s)', async (mountedWhileOpenOnly) => {
    const user = userEvent.setup()
    render(<FromButton mountedWhileOpenOnly={mountedWhileOpenOnly} />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus())
  })

  test('opened from a menu, gives it back to the menu’s button', async () => {
    const user = userEvent.setup()
    render(<FromMenu />)
    screen.getByRole('button', { name: 'More' }).focus()
    await user.keyboard('{Enter}')
    await user.keyboard('{Enter}')
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'More' })).toHaveFocus())
  })
})
