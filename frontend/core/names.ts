// Matching user-chosen names (organisations, tags) the way the database tells
// them apart: trimmed and without case. Case is folded the same in every
// browser language (toLowerCase, not toLocaleLowerCase), as the database does.

// One for every comparison: making one is what makes sorting names slow.
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** The order names are listed in: without case, and "Session 9" before "Session 10". */
export const compareNames: (a: string, b: string) => number = collator.compare

/** Names equal once trimmed and compared without case. */
export function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

/** Entries whose name contains the query, for a type-ahead; all of them for a blank query. */
export function matchByName<T extends { name: string }>(entries: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...entries]
  return entries.filter((entry) => entry.name.toLowerCase().includes(needle))
}

/** The entry already called `name`, ignoring case, which the database would reuse. */
export function exactByName<T extends { name: string }>(entries: readonly T[], name: string): T | undefined {
  if (!name.trim()) return undefined
  return entries.find((entry) => sameName(entry.name, name))
}

/** Characters as the database counts them, so an emoji is one. */
export function nameLength(name: string): number {
  return Array.from(name.trim()).length
}

/** What is wrong with a person's, organisation's or tag's name, or null. */
export function nameProblem(name: string, maxLength: number): string | null {
  if (nameLength(name) === 0) return 'Enter a name.'
  if (nameLength(name) > maxLength) return `Names must be ${maxLength} characters or fewer.`
  return null
}
