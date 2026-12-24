import { vi } from 'vitest'
/**
 * Test double for `@workos-inc/authkit-nextjs/components`. Mapped in
 * vitest.config.mts. Signed out and settled by default. Suites change the
 * session with `setAuthKitState(...)`, which rerenders every `useAuth()`
 * consumer, as a real sign-in, sign-out or account switch would.
 */
import { useSyncExternalStore, type ReactNode } from 'react'

export interface MockWorkosUser {
  id: string
  email: string
  firstName: string | null
  lastName: string | null
}

interface AuthKitState {
  user: MockWorkosUser | null
  loading: boolean
  /** AuthKit's last failed token request. */
  tokenError: Error | null
}

const SIGNED_OUT: AuthKitState = { user: null, loading: false, tokenError: null }

let state: AuthKitState = SIGNED_OUT
const listeners = new Set<() => void>()

export function setAuthKitState(next: Partial<AuthKitState>): void {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}

export function resetAuthKitState(): void {
  state = SIGNED_OUT
  mockSignOut.mockReset()
  mockSignOut.mockResolvedValue(undefined)
  mockGetAccessToken.mockReset()
  mockGetAccessToken.mockImplementation(async () => state.user ? accessTokenFor(state.user.id) : undefined)
  mockRefreshAuth.mockReset()
  mockRefreshAuth.mockResolvedValue(undefined)
}

/** A WorkOS user for `setAuthKitState({ user })`. */
export function workosUser(id: string, overrides: Partial<MockWorkosUser> = {}): MockWorkosUser {
  return { id, email: '', firstName: null, lastName: null, ...overrides }
}

export const mockSignOut = vi.fn(async (_options?: { returnTo?: string }) => undefined)
export const mockGetAccessToken = vi.fn(async (): Promise<string | undefined> => undefined)
/** AuthKit re-reads the session's user; a suite makes it land with `setAuthKitState`. */
export const mockRefreshAuth = vi.fn(async (): Promise<void> => undefined)

/** A JWT-shaped access token for `sub` (unsigned: only its subject is read). */
export function accessTokenFor(sub: string): string {
  const encode = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '')
  return `${encode({ alg: 'none' })}.${encode({ sub })}.signature`
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const AuthKitProvider = ({ children }: { children: ReactNode }) => children

export function useAuth() {
  const { user, loading } = useSyncExternalStore(subscribe, () => state, () => state)
  return { user, loading, signOut: mockSignOut, refreshAuth: mockRefreshAuth }
}

export function useAccessToken() {
  const { tokenError } = useSyncExternalStore(subscribe, () => state, () => state)
  return { getAccessToken: mockGetAccessToken, error: tokenError }
}
