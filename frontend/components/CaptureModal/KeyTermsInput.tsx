import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MAX_KEY_TERMS } from '@/contracts/api'
import { cn } from '@/lib/utils'

const DEFAULT_KEY_TERMS_INPUT_ID = 'capture-key-terms-input'

interface KeyTermsInputProps {
  keyTerms: string[]
  keyTermInput: string
  setKeyTermInput: (value: string) => void
  keyTermsError: string | null
  disabled: boolean
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
  onAddClick: () => void
  onRemoveTerm: (index: number) => void
  inputId?: string
  /** Leaves out the label and the line above, where a heading already says what this is. */
  bare?: boolean
  /** Why some or all of the terms won't be used, instead of the line on how to add them. */
  unused?: string
}

export default function KeyTermsInput({
  keyTerms,
  keyTermInput,
  setKeyTermInput,
  keyTermsError,
  disabled,
  onKeyDown,
  onAddClick,
  onRemoveTerm,
  inputId = DEFAULT_KEY_TERMS_INPUT_ID,
  bare = false,
  unused,
}: KeyTermsInputProps) {
  const keyTermsInputId = inputId
  return (
    <div className={cn('space-y-3', !bare && 'pt-2 border-t border-border')}>
      {!bare && <Label className="block text-[11px] font-mono uppercase tracking-wider text-muted dark:text-foreground/60 mt-4" htmlFor={keyTermsInputId}>Key Terms (Optional)</Label>}

      <div className="flex gap-2">
        <Input
          id={keyTermsInputId}
          type="text"
          value={keyTermInput}
          onChange={(e) => setKeyTermInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="e.g., PAS-X, Helsingborg, Move-X"
          disabled={disabled || keyTerms.length >= MAX_KEY_TERMS}
          aria-label="Add key terms for transcription"
          className="flex-1"
        />
        <Button
          variant="secondary"
          onClick={onAddClick}
          disabled={disabled || !keyTermInput.trim() || keyTerms.length >= MAX_KEY_TERMS}
          aria-label="Add key term"
          title="Add key term"
          className="h-auto w-auto px-3"
        >
          <svg className="w-4 h-4 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
        </Button>
      </div>

      <div className="flex justify-between items-center gap-3">
        <p className="text-[11px] text-muted wrap-anywhere">{unused ?? 'Add up to 100 terms. Separate with commas.'}</p>
        <p className="shrink-0 text-[11px] font-mono text-muted">{keyTerms.length} / {MAX_KEY_TERMS} terms</p>
      </div>

      {keyTermsError && (
        <p className="text-xs text-ember-red">{keyTermsError}</p>
      )}

      {keyTerms.length > 0 && (
        <div className={cn('scrollbar-thin flex flex-wrap gap-2', !bare && 'max-h-24 overflow-y-auto')}>
          {keyTerms.map((term, index) => (
            <span
              key={`${term}-${index}`}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-sm text-xs bg-trust-blue/10 text-trust-blue border border-trust-blue/20"
            >
              <span className="max-w-[150px] truncate">{term}</span>
              <button
                type="button"
                onClick={() => onRemoveTerm(index)}
                aria-label={`Remove term ${index + 1}: ${term}`}
                title={`Remove term ${term}`}
                disabled={disabled}
                className="ml-0.5 hover:text-ember-red transition-colors disabled:opacity-50"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
