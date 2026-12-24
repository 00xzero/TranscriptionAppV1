import { describe, expect, test, vi } from 'vitest'
import { engineAddress } from '@/infra/engine-address'

const REAL = 'https://api.deepgram.com/v1'

describe('engineAddress', () => {
  test('is the real engine unless a test points it at this machine', () => {
    vi.stubEnv('VERCEL_ENV', undefined)
    vi.stubEnv('DEEPGRAM_API_URL', undefined)
    expect(engineAddress('DEEPGRAM_API_URL', REAL)).toBe(REAL)
    vi.stubEnv('DEEPGRAM_API_URL', 'http://127.0.0.1:3101/deepgram/')
    expect(engineAddress('DEEPGRAM_API_URL', REAL)).toBe('http://127.0.0.1:3101/deepgram')
  })

  test('refuses any other address, so audio and keys go nowhere else', () => {
    vi.stubEnv('VERCEL_ENV', undefined)
    vi.stubEnv('DEEPGRAM_API_URL', 'https://elsewhere.example')
    expect(() => engineAddress('DEEPGRAM_API_URL', REAL)).toThrow('only for tests')
  })

  test.each(['production', 'preview'])('refuses even this machine on a %s deployment', (deployment) => {
    vi.stubEnv('VERCEL_ENV', deployment)
    vi.stubEnv('DEEPGRAM_API_URL', 'http://127.0.0.1:3101')
    expect(() => engineAddress('DEEPGRAM_API_URL', REAL)).toThrow('only for tests')
  })
})
