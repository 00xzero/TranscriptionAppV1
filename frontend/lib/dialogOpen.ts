/** Whether a dialog covers the page, so a page's shortcuts must wait. Popovers and menus don't count. */
export function dialogOpen(): boolean {
  return document.querySelector('[data-slot$="dialog-overlay"][data-state="open"]') !== null
}
