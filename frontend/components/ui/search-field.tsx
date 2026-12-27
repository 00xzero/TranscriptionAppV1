import { Search, X } from 'lucide-react'
import { useRef } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** A search box with a magnifying glass, and a cross that empties it. */
export function SearchField({ label, value, onChange, className }: {
  /** Its accessible name and its placeholder. */
  label: string
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className={cn('relative', className)}>
      <Input
        ref={input}
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        // Safari on a phone zooms the whole page into a field with text under 16px.
        className="h-[34px] text-ellipsis px-8 py-0 pointer-coarse:text-base"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-sm text-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-trust-blue/60"
          onClick={() => { onChange(''); input.current?.focus() }}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
