'use client'

import { useRef, useState } from 'react'
import { DestructiveMenuItem, RowActionsMenu } from '@/components/RowActionsMenu'
import { useManageTags } from '@/components/Tags/ManageTags'
import { TranscriptTagPicker } from '@/components/Tags/TranscriptTagPicker'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'

/**
 * A transcript row's ⋯ menu. Given the transcript's id it also offers
 * Tags…, which opens the tag box beside the button. The editor leaves it out:
 * its tag row sits right under the title.
 */
export function TranscriptActionsMenu({
  title,
  onMove,
  onDelete,
  transcriptId,
  disabled,
}: {
  title: string
  onMove: () => void
  onDelete: () => void
  transcriptId?: string
  disabled?: boolean
}) {
  const [tagsOpen, setTagsOpen] = useState(false)
  // Set while the menu closes for Tags…, so it doesn't hand focus back to its button.
  const openingTags = useRef(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const manageTags = useManageTags()
  // Set while the tag box closes for Manage tags…, which opens once it has gone.
  const openingManage = useRef(false)

  const menu = (
    <RowActionsMenu
      label={title}
      disabled={disabled}
      onCloseAutoFocus={(event) => {
        if (!openingTags.current) return
        openingTags.current = false
        event.preventDefault()
        setTagsOpen(true)
      }}
    >
      {transcriptId && (
        <DropdownMenuItem onSelect={() => { openingTags.current = true }}>Tags…</DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={onMove}>Move to Project…</DropdownMenuItem>
      <DestructiveMenuItem onSelect={onDelete}>Delete</DestructiveMenuItem>
    </RowActionsMenu>
  )

  if (!transcriptId) return menu
  return (
    // Modal: a tap outside only closes it. On a phone that tap lands on a row, and would open it.
    <Popover open={tagsOpen} onOpenChange={setTagsOpen} modal>
      <PopoverAnchor asChild>
        <span ref={anchor} className="inline-flex">{menu}</span>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        className="w-[340px] p-0"
        // The box has no trigger of its own: hand focus back to the row's ⋯ button.
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const button = anchor.current?.querySelector('button')
          button?.focus()
          if (openingManage.current) {
            // A tag deleted there can take this row out of a filtered list.
            const list = anchor.current?.closest('[data-transcript-list]')
            manageTags?.(() => (button?.isConnected ? button : list?.querySelector<HTMLElement>('[data-filter-button]') ?? null))
          }
          openingManage.current = false
        }}
      >
        <TranscriptTagPicker
          transcriptId={transcriptId}
          title={title}
          onManage={manageTags ? () => {
            openingManage.current = true
            setTagsOpen(false)
          } : undefined}
        />
      </PopoverContent>
    </Popover>
  )
}
