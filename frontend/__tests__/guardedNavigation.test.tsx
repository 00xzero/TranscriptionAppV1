import { beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { fireEvent, render, renderHook, screen } from '@testing-library/react'
import { GuardedLink, useGuardedNavigate } from '@/lib/recording/guardedNavigation'
import { setLeaveGuard } from '@/lib/editor/leaveGuard'
import { holdDeletes } from '@/__tests__/helpers/deletes'
import { deleteQueue } from '@/lib/transcripts/deleteQueue'
import { toast } from '@/components/ui/toaster'

vi.mock('@/components/ui/toaster', () => ({ toast: vi.fn() }))

const routerPushMock = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: routerPushMock, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}))
// Next's Link navigates by itself unless onNavigate prevents it.
const linkNavigateMock = vi.fn()
vi.mock('next/link', () => {
  function MockNextLink({ children, href, onNavigate }: {
    children: React.ReactNode; href: string; onNavigate?: (event: { preventDefault(): void }) => void
  }) {
    return (
      <a href={href} onClick={(e) => {
        e.preventDefault()
        let prevented = false
        onNavigate?.({ preventDefault: () => { prevented = true } })
        if (!prevented) linkNavigateMock(href)
      }}>{children}</a>
    )
  }
  return { __esModule: true, default: MockNextLink }
})

describe('guarded navigation', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('navigates at once when no editor holds it', () => {
    const { result } = renderHook(() => useGuardedNavigate())
    result.current.push('/people')
    expect(routerPushMock).toHaveBeenCalledWith('/people')

    render(<GuardedLink href="/projects">Projects</GuardedLink>)
    fireEvent.click(screen.getByText('Projects'))
    expect(linkNavigateMock).toHaveBeenCalledWith('/projects')
  })

  it('hands the navigation to an editor with work not saved, which goes when it may', () => {
    const leave = vi.fn()
    const remove = setLeaveGuard({ pending: () => true, leave, unsavedTexts: () => [] })
    try {
      const { result } = renderHook(() => useGuardedNavigate())
      result.current.push('/people')
      expect(routerPushMock).not.toHaveBeenCalled()
      leave.mock.calls[0][0]()
      expect(routerPushMock).toHaveBeenCalledWith('/people')

      // A link's destination goes to the editor, which navigates there itself.
      render(<GuardedLink href="/projects" replace>Projects</GuardedLink>)
      fireEvent.click(screen.getByText('Projects'))
      expect(linkNavigateMock).not.toHaveBeenCalled()
      expect(leave).toHaveBeenLastCalledWith({ href: '/projects', replace: true, scroll: undefined })
    } finally {
      remove()
    }
  })

  it('doesn’t open a transcript that this tab is deleting, and says why', () => {
    holdDeletes('t1')
    try {
      const { result } = renderHook(() => useGuardedNavigate())
      result.current.push('/editor/t1?at=3')
      render(<><GuardedLink href="/editor/t1">One</GuardedLink><GuardedLink href="/editor/t2">Two</GuardedLink></>)
      fireEvent.click(screen.getByText('One'))
      expect(routerPushMock).not.toHaveBeenCalled()
      expect(linkNavigateMock).not.toHaveBeenCalled()
      expect(vi.mocked(toast).mock.calls).toEqual(Array(2).fill([{ title: 'That transcript is being deleted' }]))
      fireEvent.click(screen.getByText('Two'))
      expect(linkNavigateMock).toHaveBeenCalledWith('/editor/t2')
    } finally {
      deleteQueue.close()
    }
  })

  it('asks the editor nothing for a link that stopped itself', () => {
    const leave = vi.fn()
    const remove = setLeaveGuard({ pending: () => true, leave, unsavedTexts: () => [] })
    try {
      render(<GuardedLink href="/projects" onNavigate={(event) => event.preventDefault()}>Projects</GuardedLink>)
      fireEvent.click(screen.getByText('Projects'))
      expect(linkNavigateMock).not.toHaveBeenCalled()
      expect(leave).not.toHaveBeenCalled()
    } finally {
      remove()
    }
  })

  it('lets navigation through once the editor has nothing waiting', () => {
    const remove = setLeaveGuard({ pending: () => false, leave: vi.fn(), unsavedTexts: () => [] })
    try {
      const { result } = renderHook(() => useGuardedNavigate())
      result.current.push('/people')
      expect(routerPushMock).toHaveBeenCalledWith('/people')
    } finally {
      remove()
    }
  })
})
