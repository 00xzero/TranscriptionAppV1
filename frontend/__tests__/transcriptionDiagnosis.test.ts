/** @vitest-environment node */
import { describe, expect, test } from 'vitest'

import { diagnose, withoutAddresses, type EngineReport, type JobFacts } from '@/core/transcription/diagnosis'

const running: JobFacts = {
  engine: 'deepgram', status: 'processing', requestId: 'req-1', linked: false, stored: false, cause: null,
}
const known = (
  callback: Partial<Extract<EngineReport, { kind: 'known' }>['callback']>,
  status: 'running' | 'completed' | 'error' = 'completed',
  error: string | null = null
): EngineReport => ({ kind: 'known', status, error, callback: { attempts: null, code: null, delivered: null, ...callback } })

describe('why a transcription has not come back', () => {
  test('a Deepgram callback given up on says what we answered, and that the result is lost', () => {
    const answer = diagnose(running, known({ attempts: 10, code: 500, delivered: false }))
    expect(answer).toContain('never got through after 10 tries: we answered 500')
    expect(answer).toContain('Deepgram keeps no copy')
  })

  test('one Deepgram may still be trying is not called lost', () => {
    const answer = diagnose(running, known({ attempts: 3, code: 502, delivered: false }))
    expect(answer).toContain('may still be trying')
    expect(answer).not.toContain('keeps no copy')
  })

  test('a callback nothing answered', () => {
    expect(diagnose(running, known({ attempts: 10, delivered: false }))).toContain('nothing answered it')
  })

  test.each([[401, 'secret did not match'], [403, 'in front of the app'], [404, 'tunnel was down'], [413, 'too large']])(
    'our answer %i is explained', (code, reason) => {
      expect(diagnose(running, known({ attempts: 10, code, delivered: false }))).toContain(reason)
    }
  )

  test.each(['soniox', 'assemblyai'] as const)('%s keeps the result, so a lost callback is recovered', (engine) => {
    const answer = diagnose({ ...running, engine }, known({ code: 500 }))
    expect(answer).toContain('never got through')
    expect(answer).toContain('the timeout job fetches it')
  })

  test('Speechmatics names only the tries that failed, so its callback is not called lost', () => {
    const answer = diagnose({ ...running, engine: 'speechmatics' }, known({ code: 404 }))
    expect(answer).toContain('At least one try at its callback failed')
    expect(answer).not.toContain('never got through')
    expect(answer).toContain('the timeout job fetches it')
  })

  test('an engine that does not say whether it called back is not accused of either', () => {
    expect(diagnose({ ...running, engine: 'soniox' }, known({}))).toContain('does not say whether it called us back')
    const answer = diagnose({ ...running, engine: 'assemblyai' }, known({}))
    expect(answer).toContain('got through, or it is still trying')
    expect(answer).not.toContain('never got through')
  })

  test('a callback that reached us points at our side', () => {
    expect(diagnose(running, known({ attempts: 1, code: 200, delivered: true }))).toContain('reached us after 1 try, but the job did not move on')
    expect(diagnose({ ...running, engine: 'soniox' }, known({ code: 200 }))).toContain('reached us, but the job did not move on')
  })

  test('the engine still working, or refusing the audio', () => {
    expect(diagnose(running, known({}, 'running'))).toContain('still working')
    expect(diagnose(running, known({ code: 200, delivered: true, attempts: 1 }, 'error', 'bad audio'))).toContain('could not transcribe it: bad audio')
  })

  test('a job that failed is not said to be stuck when its callback arrived', () => {
    const failed: JobFacts = { ...running, status: 'error', cause: 'bad audio.' }
    const arrived = { attempts: 1, code: 200, delivered: true }
    expect(diagnose(failed, known(arrived, 'error'))).toBe('The engine could not transcribe it: bad audio.')
    expect(diagnose({ ...failed, cause: 'Inngest gave up' }, known(arrived))).toContain('but the job failed: Inngest gave up.')
  })

  test('a job no engine was asked for says where it stopped', () => {
    const none: EngineReport = { kind: 'unknown' }
    expect(diagnose({ ...running, status: 'queued', requestId: null }, none)).toContain('No engine has been asked yet')
    expect(diagnose({ ...running, status: 'error', requestId: null, cause: 'refused key' }, none)).toContain('we never saved an engine\'s id for it: refused key')
  })

  test('a start whose answer was lost is found through the engine\'s own log', () => {
    const answer = diagnose({ ...running, status: 'error', requestId: null }, known({ attempts: 10, code: 503, delivered: false }))
    expect(answer).toContain('never saved this request\'s id')
  })

  test('our own records settle it before the engine\'s do', () => {
    const lost = known({ attempts: 10, code: 500, delivered: false })
    expect(diagnose({ ...running, status: 'completed', linked: true }, lost)).toContain('Finished')
    expect(diagnose({ ...running, linked: true }, lost)).toContain('Processing it has not finished')
    expect(diagnose({ ...running, status: 'error', linked: true, cause: 'bad words' }, lost)).toContain('processing it failed: bad words')
    expect(diagnose({ ...running, requestId: 'reused:job-1' }, { kind: 'unknown' })).toContain('earlier attempt\'s result')
  })

  test('a stored result that was never linked is not reported as lost', () => {
    const answer = diagnose({ ...running, status: 'error', stored: true }, known({ attempts: 10, code: 500, delivered: false }))
    expect(answer).toContain('starting the transcript again uses it')
    expect(answer).not.toContain('keeps no copy')
  })

  test('an engine that could not be asked, or has no record, is said to be so', () => {
    expect(diagnose(running, { kind: 'unasked', why: 'no key' })).toContain('could not be asked (no key)')
    expect(diagnose({ ...running, cause: 'timed out' }, { kind: 'unknown' })).toMatch(/no record.*timed out/)
  })
})

test('addresses lose everything but their host, since they hold file names and signatures', () => {
  expect(withoutAddresses('Could not fetch "https://user:pw@files.test/u/t/Board_meeting.m4a?token=abc": 404'))
    .toBe('Could not fetch "files.test/…": 404')
})
