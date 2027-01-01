import { vi } from 'vitest'
/**
 * Shared test double for `@/lib/auth/AuthProvider`.
 *
 * Usage in a suite:
 *
 *   vi.mock('@/lib/auth/AuthProvider', async () => (await import('@/__tests__/helpers/auth')).authProviderMock)
 *   import { setTestAuth, resetTestAuth } from '@/__tests__/helpers/auth'
 *
 * `useAuth()` reads the current identity on every render, so a suite can call
 * `setTestAuth(...)` and then rerender to simulate an auth change.
 */
import type { ReactNode } from 'react'
import type { AppUser, AuthContextValue } from '@/lib/auth/AuthProvider'
import type { AccountChange } from '@/lib/auth/auth-policy'

export interface TestAuthIdentity {
  user?: AppUser | null
  userId: string | null
  ready: boolean
  accountChange?: AccountChange | null
}

const DEFAULT_IDENTITY: TestAuthIdentity = { user: null, userId: null, ready: false }

let currentIdentity: TestAuthIdentity = DEFAULT_IDENTITY

export const mockSignOut = vi.fn(async () => undefined)
export const mockShowName = vi.fn()

export function setTestAuth(identity: TestAuthIdentity): void {
  currentIdentity = identity
}

export function resetTestAuth(): void {
  currentIdentity = DEFAULT_IDENTITY
  mockSignOut.mockReset()
  mockSignOut.mockImplementation(async () => undefined)
  mockShowName.mockReset()
}

/** Minimal `AppUser` for account-name assertions. */
export function testUser(overrides: Partial<AppUser> = {}): AppUser {
  return { email: '', name: null, ...overrides }
}

export function useTestAuth(): AuthContextValue {
  return {
    user: currentIdentity.user ?? null,
    userId: currentIdentity.userId,
    ready: currentIdentity.ready,
    accountChange: currentIdentity.accountChange ?? null,
    hasStopped: () => Boolean(currentIdentity.accountChange),
    signOut: mockSignOut,
    showName: mockShowName,
  }
}

export const authProviderMock = {
  useAuth: useTestAuth,
  AuthProvider: ({ children }: { children: ReactNode }) => children,
}
