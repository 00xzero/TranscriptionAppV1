import React, { act } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { screen } from '@testing-library/react'
import LibraryView from '@/components/LibraryView'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ModalProvider } from '@/lib/ModalContext'
import { projectProviderData, transcriptProviderData } from './projects/fixtures'
import { setTestAuth, testUser } from './helpers/auth'

jest.mock('@/lib/auth/AuthProvider', () => require('@/__tests__/helpers/auth').authProviderMock)
jest.mock('@/lib/projects/ProjectsProvider', () => ({
  useProjectsData: () => projectProviderData([]),
  useTranscriptsData: () => transcriptProviderData([]),
}))

const page = (
  <ModalProvider>
    <TooltipProvider>
      <LibraryView />
    </TooltipProvider>
  </ModalProvider>
)

/** The page as the build prerenders it. react-dom/server needs these, which jsdom lacks. */
function prerender(): string {
  const { TextEncoder } = jest.requireActual<typeof import('util')>('util')
  const { MessageChannel } = jest.requireActual<typeof import('worker_threads')>('worker_threads')
  Object.assign(globalThis, { TextEncoder, MessageChannel })
  const { renderToString } = jest.requireActual<typeof import('react-dom/server')>('react-dom/server')
  return renderToString(page)
}

afterEach(() => {
  jest.useRealTimers()
  document.body.innerHTML = ''
})

test('a page built in the morning greets an evening reader without a hydration error, and follows the clock', async () => {
  setTestAuth({ userId: 'user-a', ready: true, user: testUser({ name: 'Ada Lovelace' }) })
  jest.useFakeTimers({ now: new Date(2026, 11, 1, 9, 0) })
  const html = prerender()
  expect(html).not.toContain('Good')

  jest.setSystemTime(new Date(2026, 11, 1, 16, 59))
  const container = document.body.appendChild(document.createElement('div'))
  container.innerHTML = html
  const heading = container.querySelector('h1')
  // The line is held, so nothing below moves when the words arrive.
  expect(heading?.textContent).toBe('\u00a0')

  const onRecoverableError = jest.fn()
  const root = await act(async () => hydrateRoot(container, page, { onRecoverableError }))
  expect(screen.getByRole('heading', { level: 1, name: 'Good afternoon, Ada.' })).toBe(heading)
  expect(onRecoverableError).not.toHaveBeenCalled()

  await act(async () => { await jest.advanceTimersByTimeAsync(60_000) })
  expect(heading).toHaveTextContent('Good evening, Ada.')
  await act(async () => root.unmount())
})
