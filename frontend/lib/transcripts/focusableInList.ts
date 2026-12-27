/**
 * Where the keyboard goes once what it was on has gone, such as a row that was
 * moved or deleted, or the bar: the box that ticks every row, or, where there
 * is none, the first thing in a table that can be pressed. With the last row
 * gone there is no table either, so it is the header's search.
 */
export const focusableInList = () =>
  document.querySelector<HTMLElement>('[data-tick-all]:not(:disabled)')
  ?? document.querySelector<HTMLElement>('[role="table"] button:not(:disabled)')
  ?? document.querySelector<HTMLElement>('main header button[aria-label="Search"]')
