/** @vitest-environment node */
import { describe, expect, test, vi } from 'vitest'

import { EventEmitter } from 'node:events'

const spawnMock = vi.fn((_path: string, _args: string[]) => {
    const proc = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), killed: false, exitCode: 0 })
    setImmediate(() => proc.emit('close', 0))
    return proc
})

vi.mock('node:child_process', () => ({ spawn: (...args: [string, string[]]) => spawnMock(...args) }))
vi.mock('@ffmpeg-installer/ffmpeg', () => ({ default: { path: 'ffmpeg' } }))
vi.mock('@ffprobe-installer/ffprobe', () => ({ default: { path: 'ffprobe' } }))

import { prepareAudioFile } from '@/lib/audio/ffmpeg'

describe('prepareAudioFile', () => {
    const opts = { timeoutMs: 1000, maxBytes: 1000 }
    const argsFor = async (tracks: number[]) => {
        await prepareAudioFile('/tmp/in.m4a', '/tmp/out.m4a', { kind: 'transcode', sampleRate: 48_000 }, { ...opts, tracks })
        return spawnMock.mock.calls.at(-1)![1]
    }

    test('one track is taken as it is, several are mixed', async () => {
        const one = await argsFor([1])
        expect(one[one.indexOf('-map') + 1]).toBe('0:a:1')
        expect(one).not.toContain('-filter_complex')

        const several = await argsFor([0, 2])
        expect(several[several.indexOf('-map') + 1]).toBe('[mix]')
        expect(several[several.indexOf('-filter_complex') + 1]).toMatch(/^\[0:a:0\].*\[0:a:2\].*amix=inputs=2:duration=longest/)
    })
})
