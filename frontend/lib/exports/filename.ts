/** Keep readable Unicode names without path separators or header punctuation. */
export function normalizeDownloadTitle(title: string): string {
  const normalized = title.normalize('NFC')
    // A dropped character takes its marks with it: an emoji's is invisible, and would be the whole name.
    .replace(/[^\p{L}\p{N}\p{M}\s_-]\p{M}*/gu, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
  return Array.from(normalized).slice(0, 100).join('') || 'Transcript'
}

/** Prefer the UTF-8 name, while accepting older servers and malformed headers. */
export function getDownloadFilename(contentDisposition: string | null): string | null {
  if (!contentDisposition) return null
  const encoded = contentDisposition.match(/(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]*)/i)
  if (encoded) {
    try {
      const filename = decodeURIComponent(encoded[1].trim())
      if (filename) return filename
    } catch {
      // A malformed extended name must not prevent an otherwise valid download.
    }
  }
  const plain = contentDisposition.match(/(?:^|;)\s*filename\s*=\s*(?:"([^"\r\n]*)"|([^;\r\n]*))/i)
  return (plain?.[1] ?? plain?.[2])?.trim() || null
}

/**
 * A name not in `taken`, which it then joins: "Notes.txt", then "Notes (2).txt".
 * Two names apart only by their capitals would be one file on a Mac or Windows.
 */
export function uniqueFilename(name: string, taken: Set<string>): string {
  const dot = name.lastIndexOf('.')
  const [stem, ending] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  let unique = name
  for (let count = 2; taken.has(unique.toLowerCase()); count++) unique = `${stem} (${count})${ending}`
  taken.add(unique.toLowerCase())
  return unique
}
