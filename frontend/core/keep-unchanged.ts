/** Whether two flat rows hold the same values. */
function sameRow<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[]
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is(a[key], b[key]))
}

/**
 * A list just read, keeping what it shares with the one before: a row whose
 * every field is equal stays the same object, and with every row and their
 * order the same, so does the list. What is drawn from an unchanged row then
 * has no reason to draw again. Rows must be flat.
 */
export function keepUnchanged<List extends readonly object[]>(
  previous: List,
  next: List,
  keyOf: (row: List[number]) => string
): List {
  let byKey: Map<string, List[number]> | undefined
  let same = previous.length === next.length
  const rows = next.map((row, index) => {
    // Most reads find most rows where they were.
    const inPlace = previous[index]
    if (inPlace && sameRow(inPlace, row)) return inPlace
    same = false
    byKey ??= new Map(previous.map((entry) => [keyOf(entry), entry]))
    const before = byKey.get(keyOf(row))
    return before && sameRow(before, row) ? before : row
  })
  return same ? previous : rows as readonly object[] as List
}
