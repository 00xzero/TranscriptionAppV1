import type { ReactNode } from 'react'
import { PeopleShell } from '@/components/People/PeopleShell'

/** The same page padding as All Transcripts. */
export default function PeopleLayout({ children }: { children: ReactNode }) {
  return (
    <div className="px-3.5 pb-10 pt-(--page-top) md:px-6 xl:px-10">
      <PeopleShell>{children}</PeopleShell>
    </div>
  )
}
