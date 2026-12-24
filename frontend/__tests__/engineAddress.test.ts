import { afterEach, describe, expect, test } from 'vitest'
import { engineAddress } from '@/infra/engine-address'

const REAL = 'https://api.deepgram.com/v1'

describe('engineAddress', () => {
  const before = { ...process.env }
  afterEach(() => { process.env = { ...before } })

  test('is the real engine unless a test points it at this machine', () => {
    delete process.env.VERCEL_ENV
    delete process.env.DEEPGRAM_API_URL
    expect(engineAddress('DEEPGRAM_API_URL', REAL)).toBe(REAL)
    process.env.DEEPGRAM_API_URL = 'http://127.0.0.1:3101/deepgram/'
    expect(engineAddress('DEEPGRAM_API_URL', REAL)).toBe('http://127.0.0.1:3101/deepgram')
  })

  test('refuses any other address, so audio and keys go nowhere else', () => {
    delete process.env.VERCEL_ENV
    process.env.DEEPGRAM_API_URL = 'https://elsewhere.example'
    expect(() => engineAddress('DEEPGRAM_API_URL', REAL)).toThrow('only for tests')
  })

  test.each(['production', 'preview'])('refuses even this machine on a %s deployment', (deployment) => {
    process.env.VERCEL_ENV = deployment
    process.env.DEEPGRAM_API_URL = 'http://127.0.0.1:3101'
    expect(() => engineAddress('DEEPGRAM_API_URL', REAL)).toThrow('only for tests')
  })
})
