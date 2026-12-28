const transcripts = (count: number) => `${count} transcript${count === 1 ? '' : 's'}`

/** What deleting came to, in words, or null when there is nothing to say: what went wrong is said on its own. */
export function deleteReport({ deleted, kept }: { deleted: readonly { title: string }[]; kept: number }): string | null {
  if (kept > 0) return `Stopped. ${deleted.length > 0 ? `Deleted ${deleted.length}, kept ${kept}` : `Kept ${kept}`}.`
  if (deleted.length === 0) return null
  return `Deleted ${deleted.length === 1 ? `“${deleted[0].title}”` : transcripts(deleted.length)}`
}
