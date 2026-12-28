import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { PeopleTable } from '@/components/People/PeopleTable'
import { PersonRow } from '@/components/People/PersonRow'

vi.mock('@/lib/recording/guardedNavigation', () => ({
  GuardedLink: ({ prefetch, ...props }: ComponentProps<'a'> & { prefetch?: boolean }) => (
    <a data-prefetch={String(prefetch)} {...props} />
  ),
}))

const person = {
  id: 'person-a',
  name: 'Ada Lovelace',
  preferred_color: '#123456',
  organisation_name: null,
  hidden: false,
  transcript_count: 1,
  last_meeting_date: null, last_undated_at: null,
  user_id: 'u1', organisation_id: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
}

describe.each([
  ['a row of the People table', <PeopleTable key="table" people={[person]} from={null} openPersonId={null} onOpen={vi.fn()} empty={null} />],
  ['PersonRow', <PersonRow key="row" person={person} href="/people/person-a" onOpen={vi.fn()} />],
])('the link of %s', (_name, element) => {
  const renderRow = () => {
    render(element)
    return screen.getByRole('link')
  }

  it('fetches nothing ahead just for being on screen', () => {
    expect(renderRow()).toHaveAttribute('data-prefetch', 'false')
  })

  it.each([
    ['the pointer reaches it', fireEvent.pointerEnter],
    ['it takes keyboard focus', fireEvent.focus],
  ])('fetches the page ahead once %s', (_when, act) => {
    const row = renderRow()
    act(row)
    expect(row).toHaveAttribute('data-prefetch', 'true')
  })
})
