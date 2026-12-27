import type { ReactNode } from 'react'

export default function ProjectsLayout({ children }: { children: ReactNode }) {
  return <div className="px-6 pb-10 pt-(--page-top) md:px-10">{children}</div>
}
