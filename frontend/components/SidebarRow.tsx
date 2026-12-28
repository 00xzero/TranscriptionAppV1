import type { CSSProperties } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/** `at` says where the reader is: on the item's own page, or on one beneath it. */
export type NavItem = {
  label: string
  icon: LucideIcon
  href: string
  at: (pathname: string) => 'page' | 'beneath' | null
}

/** The look of one row, the same for the placeholder, the links and the Projects row. */
export const NAV_ROW = 'w-full flex h-10 shrink-0 items-center rounded-md overflow-hidden whitespace-nowrap'
export const NAV_ROW_MOTION = 'transition-[background-color,border-color,color,scale] duration-150 ease-out motion-reduce:transition-none'
export const NAV_ROW_ACTIVE = 'bg-field/50 dark:bg-subtle shadow-xs border border-border text-foreground'
export const NAV_ROW_IDLE = 'hover:bg-subtle text-foreground/70'
export const NAV_ROW_FOCUS = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-trust-blue/60'

/** Sets Projects, and the tree under it, apart from the links above. */
export const NAV_DIVIDER = 'mx-1 my-1 shrink-0 border-t border-border'

/** An item's icon and words, the same in the placeholder and the real sidebar. */
export function NavRowContent({ item, hidden, labelClass, labelStyle }: {
  item: NavItem
  hidden?: boolean
  labelClass?: string
  labelStyle?: CSSProperties
}) {
  const Icon = item.icon
  return (
    <>
      <span className="flex w-10 shrink-0 items-center justify-center">
        <Icon className="w-[18px] h-[18px] opacity-60" strokeWidth={1.75} />
      </span>
      <span
        aria-hidden={hidden}
        className={cn('hidden md:block pr-3 font-medium text-sm', labelClass)}
        style={labelStyle}
      >
        {item.label}
      </span>
    </>
  )
}
