/** Whether someone has gone to something else than what is `within` while they waited: then the cursor stays with them. */
export function hasMovedOn(within: Element | null | undefined) {
  const at = document.activeElement
  return Boolean(at && at !== document.body && !at.matches('[role="dialog"], :disabled') && !within?.contains(at))
}
