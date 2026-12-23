import { render, screen } from '@testing-library/react'
import userEventLib from '@testing-library/user-event'
import AppPageError from '@/app/(app)/error'

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }))

test('a crashed page offers to load it again, and a way back', async () => {
  const logged = jest.spyOn(console, 'error').mockImplementation(() => {})
  const retry = jest.fn()
  render(<AppPageError error={Object.assign(new Error('boom'), { digest: 'abc123' })} retry={retry} />)

  expect(screen.getByRole('alert')).toHaveTextContent('Reference: abc123')
  expect(screen.getByRole('link', { name: 'Back to Library' })).toHaveAttribute('href', '/')
  await userEventLib.setup().click(screen.getByRole('button', { name: 'Try again' }))
  expect(retry).toHaveBeenCalledTimes(1)
  logged.mockRestore()
})
