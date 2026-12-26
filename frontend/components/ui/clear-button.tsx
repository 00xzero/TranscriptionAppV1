/** Starts a search over, in Find & Replace and in Search. */
export function ClearButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Clear search"
      className="shrink-0 font-mono text-[11px] text-muted transition-colors hover:text-foreground"
    >
      Clear
    </button>
  )
}
