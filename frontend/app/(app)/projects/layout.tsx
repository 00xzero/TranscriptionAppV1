import type { ReactNode } from 'react'

export default function ProjectsLayout({ children }: { children: ReactNode }) {
  return <div className="px-3.5 pb-10 pt-(--page-top) md:px-6 xl:px-10">{children}</div>
}
