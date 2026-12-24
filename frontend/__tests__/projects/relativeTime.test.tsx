import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { ListRow } from '@/components/Projects/ProjectList'
import { RelativeTime } from '@/components/Projects/RelativeTime'

const START = Date.parse('2026-12-01T12:00:00Z')
const at = (ms: number) => new Date(START + ms).toISOString()
const MINUTE = 60_000

beforeEach(() => { vi.useFakeTimers({ now: START }) })
afterEach(() => { vi.useRealTimers() })

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

test('a row left open for hours shows the right age, through reloads that change nothing', async () => {
  const body = vi.fn(() => 'Alpha')
  const Body = React.memo(function Body() { return <>{body()}</> })
  const Row = React.memo(function Row({ updatedAt }: { updatedAt: string }) {
    return <ListRow testId="row" updatedAt={updatedAt}><Body /></ListRow>
  })
  const { rerender } = render(<Row updatedAt={at(-5 * MINUTE)} />)
  expect(screen.getByText('5m ago')).toBeInTheDocument()

  await pass(MINUTE)
  expect(screen.getByText('6m ago')).toBeInTheDocument()
  rerender(<Row updatedAt={at(-5 * MINUTE)} />)
  await pass(3 * 60 * MINUTE)
  expect(screen.getByText('3h ago')).toBeInTheDocument()
  expect(body).toHaveBeenCalledTimes(1)
})

test('returning to the tab puts it right at once, and only words that changed redraw', async () => {
  const drawn = vi.fn()
  render(
    <>
      <React.Profiler id="recent" onRender={drawn}><RelativeTime date={at(-MINUTE)} /></React.Profiler>
      <React.Profiler id="old" onRender={drawn}><RelativeTime date={at(-3 * 24 * 60 * MINUTE)} /></React.Profiler>
    </>
  )
  drawn.mockClear()
  // The computer slept: time passed, but no timer ran.
  vi.setSystemTime(START + 30 * MINUTE)
  act(() => { window.dispatchEvent(new Event('focus')) })
  expect(screen.getByText(/31m ago/)).toBeInTheDocument()
  expect(drawn.mock.calls.map(([id]) => id)).toEqual(['recent'])
})

test('one timer serves every time on screen, and stops with the last of them', () => {
  const one = render(<RelativeTime date={at(0)} />)
  const two = render(<RelativeTime date={at(0)} />)
  expect(vi.getTimerCount()).toBe(1)
  one.unmount()
  expect(vi.getTimerCount()).toBe(1)
  two.unmount()
  expect(vi.getTimerCount()).toBe(0)
})
