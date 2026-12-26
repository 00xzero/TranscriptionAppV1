'use client'

import { useSearch } from '@/lib/search/useSearch'
import { SearchDialog } from './SearchDialog'

/**
 * Search once it has been opened. It stays when the dialog closes, which is
 * how the words, the filters and the place in the list are still there.
 */
export default function SearchHost({ open, visit, onClose }: { open: boolean; visit: number; onClose: () => void }) {
  const search = useSearch({ open, visit })
  return <SearchDialog search={search} open={open} onClose={onClose} />
}
