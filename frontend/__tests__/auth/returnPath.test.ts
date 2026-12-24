import { describe, expect, test } from 'vitest'
import { safeReturnPath } from '@/lib/auth/return-path'

describe('safeReturnPath', () => {
  test('keeps a path within the app, with its query', () => {
    expect(safeReturnPath('/editor/abc?t=12')).toBe('/editor/abc?t=12')
    expect(safeReturnPath('/projects/p1')).toBe('/projects/p1')
  })

  test('falls back to the Library for anything off-site, odd or missing', () => {
    for (const path of [null, undefined, '', 'editor', '//evil.test/x', '/\\evil.test', 'https://evil.test/x', 'javascript:alert(1)']) {
      expect(safeReturnPath(path)).toBe('/')
    }
  })

  test('stays on this site once the browser has resolved the path', () => {
    const site = 'https://app.test'
    const paths = ['/..//evil.test', '/.//evil.test/x', '/a/..//evil.test', '/%2e%2e//evil.test', '/..\\/evil.test', '/\t/evil.test', '/..///evil.test']
    for (const path of paths) {
      const safe = safeReturnPath(path)
      expect(new URL(safe, site).origin).toBe(site)
      expect(safe).toBe('/')
    }
    // Dots and doubled slashes that stay on this site are left to work.
    expect(safeReturnPath('/projects/../editor/abc')).toBe('/editor/abc')
    expect(safeReturnPath('/transcripts?q=//evil.test')).toBe('/transcripts?q=//evil.test')
  })

  test('drops a path too long to carry, measured as it is encoded', () => {
    const longest = `/transcripts?q=${'a'.repeat(485)}`
    expect(safeReturnPath(longest)).toBe(longest)
    expect(safeReturnPath(`${longest}a`)).toBe('/')
    expect(safeReturnPath(`/transcripts?q=${'é'.repeat(200)}`)).toBe('/')
  })

  test('never sends anyone back into sign-in', () => {
    for (const path of ['/auth', '/auth?next=/x', '/auth/callback?code=c', '/auth/finish?to=/']) {
      expect(safeReturnPath(path)).toBe('/')
    }
  })
})
