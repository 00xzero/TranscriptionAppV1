import { render, screen } from '@testing-library/react'
import { usePathname } from 'next/navigation'
import { PeopleShell } from '@/components/People/PeopleShell'

jest.mock('next/navigation', () => ({ usePathname: jest.fn() }))
jest.mock('@/lib/people/PeopleDirectoryContext', () => ({
  PeopleDirectoryProvider: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/People/PeopleListView', () => ({
  PeopleListSkeleton: () => null,
  PeopleListView: () => <p>The list</p>,
}))

const at = (pathname: string) => (usePathname as jest.Mock).mockReturnValue(pathname)

it('starts at the top on arriving, and keeps its place while a person opens and closes', () => {
  // Newer browsers answer with a promise, which React would take for a clean-up and crash on.
  const scroll = jest.spyOn(HTMLElement.prototype, 'scrollIntoView')
    .mockImplementation((() => Promise.resolve()) as () => void)
  at('/people')
  const { rerender, unmount } = render(<PeopleShell>{null}</PeopleShell>)
  expect(scroll).toHaveBeenCalledTimes(1)
  expect(scroll.mock.contexts[0]).toContainElement(screen.getByText('The list'))

  at('/people/p1')
  rerender(<PeopleShell><p>A person</p></PeopleShell>)
  at('/people')
  rerender(<PeopleShell>{null}</PeopleShell>)
  expect(scroll).toHaveBeenCalledTimes(1)
  expect(unmount).not.toThrow()
  scroll.mockRestore()
})
