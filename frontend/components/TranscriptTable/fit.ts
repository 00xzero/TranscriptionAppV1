import type { TranscriptColumn } from '@/contracts/preferences'

export type { TranscriptColumn }

/** How the columns share a width. */
export type ColumnFit = {
  /** The columns with room, in order. */
  shown: readonly TranscriptColumn[]
  /** Those left out. A compact row writes what it can of them under the title. */
  lost: readonly TranscriptColumn[]
  /** `grid-template-columns` for every row. */
  template: string
  /** How many tags to show before "+N". */
  tags: 1 | 2
  /** Two lines to a row: the title, then its status and the lost columns. */
  compact: boolean
}

/** What a compact row writes under the title when its column has no room. */
export const UNDER_TITLE: readonly TranscriptColumn[] = ['date', 'project', 'duration']

const ACTIONS = 48
/** The column of tick boxes, on a phone and wider. */
const TICKS = { compact: 38, other: 44 }
const ONE_TAG = 168
/** The least a title keeps beside two tags, one tag, and any other column. */
const TITLE = { twoTags: 400, oneTag: 300, added: 260, other: 216, otherCompact: 178 }
/** What goes first when there is no room. */
const LEAVE_ORDER = ['tags', 'added', 'duration', 'project', 'date'] as const

/**
 * Gives titles the room first: Tags shrinks to one tag, then goes, and then
 * the other columns, Date last, until the title has what it needs. `width` is the whole
 * row's, in pixels. `ticks`: every row starts with a tick box.
 */
export function fitColumns(width: number, wanted: readonly TranscriptColumn[], ticks = false): ColumnFit {
  const roomy = width > 960
  const compact = width < 430
  const tickBox = !ticks ? 0 : compact ? TICKS.compact : TICKS.other
  const widths = roomy
    ? { date: 122, project: 160, duration: 112, tags: 250, added: 128 }
    : { date: 112, project: 140, duration: 104, tags: 236, added: 116 }
  let shown = [...wanted]
  let tags: ColumnFit['tags'] = 2
  const title = () => width - tickBox - ACTIONS - shown.reduce((sum, column) => sum + widths[column], 0)

  if (shown.includes('tags') && title() < TITLE.twoTags) {
    tags = 1
    widths.tags = ONE_TAG
  }
  const other = compact ? TITLE.otherCompact : TITLE.other
  for (const column of LEAVE_ORDER) {
    const least = column === 'tags' ? TITLE.oneTag : column === 'added' ? TITLE.added : other
    if (title() < least) shown = shown.filter((entry) => entry !== column)
  }

  return {
    shown,
    lost: wanted.filter((column) => !shown.includes(column)),
    template: [
      ...(ticks ? [`${tickBox}px`] : []),
      'minmax(0, 1fr)',
      ...shown.map((column) => `${widths[column]}px`),
      `${ACTIONS}px`,
    ].join(' '),
    tags,
    compact,
  }
}
