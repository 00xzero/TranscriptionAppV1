/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { EventEmitter } from 'node:events'

// A fake ffprobe: answers a header probe with `probeJson`, a picture probe
// with `pictureJson` and a packet scan with `packetCsv`, as the real one
// prints them.
let probeJson: unknown = {}
let pictureJson: unknown = {}
let packetCsv = ''
const spawnMock = vi.fn((_path: string, args: string[]) => {
    const proc = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        killed: false,
        exitCode: null as number | null,
        kill: vi.fn(),
    })
    const output = args.includes('-show_packets')
        ? packetCsv
        : JSON.stringify(args.includes('-read_intervals') ? pictureJson : probeJson)
    setImmediate(() => {
        proc.stdout.emit('data', Buffer.from(output))
        proc.exitCode = 0
        proc.emit('close', 0)
    })
    return proc
})

vi.mock('node:child_process', () => ({ spawn: (...args: [string, string[]]) => spawnMock(...args) }))
vi.mock('@ffmpeg-installer/ffmpeg', () => ({ default: { path: 'ffmpeg' } }))
vi.mock('@ffprobe-installer/ffprobe', () => ({ default: { path: 'ffprobe' } }))

import { packetReadTimeoutMs, probeSourceMedia, scanAudioDuration, spawnPcmStream } from '@/lib/audio/ffmpeg'

// ffprobe prints most numbers as strings.
const aacTrack = {
    codec_type: 'audio',
    codec_name: 'aac',
    bit_rate: '128000',
    channels: 2,
    sample_rate: '44100',
    duration: '1800.500000',
    disposition: { attached_pic: 0 },
}

function callsWith(flag: string): number {
    return spawnMock.mock.calls.filter(([, args]) => args.includes(flag)).length
}

describe('probeSourceMedia', () => {
    beforeEach(() => {
        spawnMock.mockClear()
        packetCsv = ''
        pictureJson = {}
    })

    test('reads the first sound track and the file size from ffprobe\'s strings', async () => {
        probeJson = { streams: [aacTrack], format: { size: '30000000', duration: '1800.6', format_name: 'mov,mp4,m4a,3gp,3g2,mj2' } }

        expect(await probeSourceMedia('/tmp/call.m4a')).toEqual({
            audioStreamCount: 1,
            tracks: [0],
            trackRule: 'only_track',
            hasVideo: false,
            attachedPictureBytes: 0,
            audioCodec: 'aac',
            audioBitRate: 128_000,
            channels: 2,
            sampleRate: 44_100,
            sizeBytes: 30_000_000,
            formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
            audioDurationSeconds: 1800.5,
        })
    })

    test('cover art is not video; its size is only read when the track has no bitrate', async () => {
        const cover = { codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } }
        probeJson = { streams: [aacTrack, cover], format: { size: '38000000' } }

        expect(await probeSourceMedia('/tmp/podcast.m4a')).toMatchObject({ hasVideo: false, attachedPictureBytes: null })
        expect(callsWith('-read_intervals')).toBe(0)

        probeJson = { streams: [{ ...aacTrack, bit_rate: undefined }, cover, cover], format: { size: '38000000' } }
        pictureJson = { packets: [{ size: '24147' }, { size: '9504' }] }

        expect(await probeSourceMedia('/tmp/podcast.mp3')).toMatchObject({ attachedPictureBytes: 33_651 })
        expect(spawnMock.mock.calls.at(-1)![1]).toEqual(expect.arrayContaining(['-select_streams', 'v', '-read_intervals', '%+#2']))
    })

    test('cover art whose size ffprobe does not give is unknown', async () => {
        const cover = { codec_type: 'video', codec_name: 'png', disposition: { attached_pic: 1 } }
        probeJson = { streams: [{ ...aacTrack, bit_rate: undefined }, cover, cover], format: { size: '38000000' } }
        pictureJson = { packets: [{ size: '24147' }] }

        expect(await probeSourceMedia('/tmp/podcast.mp3')).toMatchObject({ attachedPictureBytes: null })
    })

    test('a picture track is video', async () => {
        probeJson = {
            streams: [{ codec_type: 'video', codec_name: 'h264', disposition: { attached_pic: 0 } }, aacTrack],
            format: { size: '400000000' },
        }

        expect(await probeSourceMedia('/tmp/meeting.mp4')).toMatchObject({ hasVideo: true, attachedPictureBytes: 0, audioCodec: 'aac' })
    })

    test("a Matroska track's DURATION tag is its duration, not the container's", async () => {
        // ffprobe's answer for an MKV whose sound ends three seconds before its picture.
        probeJson = {
            streams: [
                { codec_type: 'video', codec_name: 'mpeg4', tags: { DURATION: '00:00:10.023000000' } },
                { ...aacTrack, bit_rate: undefined, duration: undefined, tags: { 'DURATION-eng': '00:00:07.023000000' } },
            ],
            format: { size: '205000', duration: '10.023000' },
        }

        expect((await probeSourceMedia('/tmp/screen.mkv')).audioDurationSeconds).toBeCloseTo(7.023)
    })

    test("a video's container duration is not its sound's: without a track duration it is unknown", async () => {
        probeJson = {
            streams: [{ codec_type: 'video', codec_name: 'vp9' }, { codec_type: 'audio', codec_name: 'opus' }],
            format: { size: '400000000', duration: '3600.5' },
        }

        expect((await probeSourceMedia('/tmp/screen.webm')).audioDurationSeconds).toBeNull()
        expect(callsWith('-show_packets')).toBe(0)
    })

    test("a sound-only file falls back to the container's duration and never scans packets", async () => {
        probeJson = { streams: [{ ...aacTrack, duration: undefined }], format: { size: '30000000', duration: '1800.6' } }
        expect((await probeSourceMedia('/tmp/call.m4a')).audioDurationSeconds).toBeCloseTo(1800.6)

        probeJson = { streams: [{ codec_type: 'audio', codec_name: 'opus', channels: 1, sample_rate: '48000' }], format: { size: '14000000' } }
        expect(await probeSourceMedia('/tmp/recording.webm')).toMatchObject({ audioCodec: 'opus', audioDurationSeconds: null })
        expect(callsWith('-show_packets')).toBe(0)
    })

    test("scanAudioDuration takes the last packet's end", async () => {
        packetCsv = '0.000000,0.021333\n59.978667,0.021333\n'

        await expect(scanAudioDuration('/tmp/recording.webm', { tracks: [0], timeoutMs: 1000 })).resolves.toBeCloseTo(60)
    })

    test('scanAudioDuration stops when aborted', async () => {
        const controller = new AbortController()
        controller.abort()

        await expect(scanAudioDuration('/tmp/recording.webm', { tracks: [0], timeoutMs: 1000, signal: controller.signal })).rejects.toThrow('aborted')
        expect(callsWith('-show_packets')).toBe(0)
    })

    test('several tracks: the facts are those of the ones used, and the length runs to the end of the last', async () => {
        const spatial = { ...aacTrack, codec_name: 'unknown', bit_rate: '384000', channels: 4 }
        probeJson = { streams: [spatial, aacTrack], format: { size: '390000000', duration: '1900' } }
        expect(await probeSourceMedia('/tmp/spatial.m4a')).toMatchObject({
            audioStreamCount: 2, tracks: [1], audioCodec: 'aac', audioBitRate: 128_000, audioDurationSeconds: 1800.5,
        })

        const late = { ...aacTrack, start_time: '101.4', duration: '1750' }
        probeJson = { streams: [{ ...aacTrack, start_time: '1.4' }, late], format: { size: '60000000', start_time: '1.4' } }
        expect(await probeSourceMedia('/tmp/call.ts')).toMatchObject({ tracks: [0, 1], audioDurationSeconds: 1850 })
    })

    test("a container's length is not used when a track is left out", async () => {
        const noLength = { ...aacTrack, duration: undefined }
        probeJson = { streams: [noLength, { ...noLength, codec_name: 'unknown' }], format: { size: '1000', duration: '1900' } }
        expect(await probeSourceMedia('/tmp/spatial.m4a')).toMatchObject({ tracks: [0], audioDurationSeconds: null })
    })

    test('a failed probe never reports the signed link it was given', async () => {
        const answer = spawnMock.getMockImplementation()!
        spawnMock.mockImplementationOnce((path, args) => {
            const proc = answer(path, args)
            // Before the usual answer, once it is being listened to.
            queueMicrotask(() => {
                proc.stderr.emit('data', Buffer.from(`https://storage.test/media/a.webm?token=${'signed'.repeat(100)}: Server returned 403 Forbidden`))
                proc.emit('close', 1)
            })
            return proc
        })
        const said = probeSourceMedia('/tmp/a.webm').catch((error: Error) => error.message)
        await expect(said).resolves.toBe('ffprobe exited with code 1: storage.test/… Server returned 403 Forbidden')
    })

    test('a file with no sound has no track facts, and an unknown size is 0', async () => {
        probeJson = { streams: [{ codec_type: 'video', codec_name: 'h264' }], format: {} }

        expect(await probeSourceMedia('/tmp/silent.mp4')).toEqual({
            audioStreamCount: 0,
            tracks: [],
            trackRule: 'only_track',
            hasVideo: true,
            attachedPictureBytes: 0,
            audioCodec: null,
            audioBitRate: null,
            channels: null,
            sampleRate: null,
            sizeBytes: 0,
            formatName: null,
            audioDurationSeconds: null,
        })
    })
})

describe('spawnPcmStream', () => {
    test('decodes the first sound track, never whichever ffmpeg would pick', async () => {
        await spawnPcmStream('/tmp/spatial.m4a')

        const [path, args] = spawnMock.mock.calls.at(-1)!
        expect(path).toBe('ffmpeg')
        expect(args.filter((arg) => arg === '-map')).toHaveLength(1)
        expect(args[args.indexOf('-map') + 1]).toBe('0:a:0')
        expect(args.indexOf('-map')).toBeGreaterThan(args.indexOf('-i'))
    })
})

describe('packetReadTimeoutMs', () => {
    const MB = 1024 * 1024
    const saved = process.env.FFPROBE_TIMEOUT_MS
    afterEach(() => {
        if (saved === undefined) delete process.env.FFPROBE_TIMEOUT_MS
        else process.env.FFPROBE_TIMEOUT_MS = saved
    })

    test.each([
        ['a size ffprobe does not give', undefined, 15_000],
        ['a small file', String(4 * MB), 16_000],
        ['a two-hour recording', String(100 * MB), 35_000],
        ['a huge one, at most', String(5000 * MB), 120_000],
    ])('%s', (_case, size, expected) => {
        delete process.env.FFPROBE_TIMEOUT_MS
        expect(packetReadTimeoutMs(size)).toBe(expected)
    })

    test('the environment setting wins', () => {
        process.env.FFPROBE_TIMEOUT_MS = '7000'
        expect(packetReadTimeoutMs(String(100 * MB))).toBe(7000)
    })
})
