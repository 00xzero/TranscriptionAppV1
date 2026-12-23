/** @jest-environment node */

const ENV = { ...process.env }

/** The mode the shared client starts in with these settings. */
function modeWith(env: Record<string, string>) {
  process.env = { ...ENV, ...env } as NodeJS.ProcessEnv
  let mode: string | undefined
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mode = (require('@/infra/inngest/client') as { inngest: { mode: string } }).inngest.mode
  })
  return mode
}

afterEach(() => {
  process.env = ENV
})

describe('Inngest dev mode', () => {
  test('is on locally with INNGEST_DEV=1', () => {
    expect(modeWith({ INNGEST_DEV: '1', VERCEL_ENV: '' })).toBe('dev')
  })

  test.each(['production', 'preview'])('is never on in a %s deployment, whose endpoint must check signatures', (VERCEL_ENV) => {
    expect(modeWith({ INNGEST_DEV: '1', VERCEL_ENV })).toBe('cloud')
  })
})
