/** @vitest-environment node */
import { describe, expect, test } from 'vitest'

import {
    acceptPrepared,
    CEILING_MARGIN_BYTES,
    RECORDING_AAC_BITS_PER_SECOND,
    decidePreparation,
    durationTolerance,
    MAX_OUTPUT_BYTES,
    pickAudioTracks,
    type AudioTrack,
    type TrackChoice,
    type SourceProbe,
} from '@/core/media/prepare-policy'

const MB = 1024 * 1024

function audio(overrides: Partial<SourceProbe> & { kbps?: number; minutes?: number; mb?: number }): SourceProbe {
    const { kbps = 128, minutes = 30, mb = 30, ...rest } = overrides
    return {
        formatName: null,
        audioStreamCount: 1,
        tracks: [0],
        trackRule: 'only_track',
        hasVideo: false,
        attachedPictureBytes: 0,
        audioCodec: 'aac',
        audioBitRate: kbps * 1000,
        channels: 2,
        sampleRate: 48_000,
        sizeBytes: Math.round(mb * MB),
        audioDurationSeconds: minutes * 60,
        ...rest,
    }
}

describe('decidePreparation on ten uploads as people make them', () => {
    // Shapes probed from real uploads on 2026-10-16.
    const recent: Array<[string, Partial<SourceProbe> & { kbps: number; minutes: number; mb: number }, string]> = [
        ['An hour of stereo (AAC stereo 130 kbps)', { kbps: 130, minutes: 61.1, mb: 58.55 }, 'transcode'],
        ['Two hours in mono (AAC mono 50 kbps)', { kbps: 50, minutes: 120.1, mb: 44.25, channels: 1 }, 'keep'],
        ['A low-rate MP3 (MP3 mono 45 kbps)', { kbps: 45, minutes: 22.1, mb: 7.07, channels: 1, audioCodec: 'mp3', sampleRate: 16_000 }, 'keep'],
        ['A short call (AAC stereo 130 kbps, under 10 MB)', { kbps: 130, minutes: 7.1, mb: 6.82 }, 'keep'],
        ['Half an hour (AAC stereo 130 kbps)', { kbps: 130, minutes: 35.5, mb: 33.97 }, 'transcode'],
        ['A shorter call (AAC stereo 130 kbps)', { kbps: 130, minutes: 25.5, mb: 24.46 }, 'transcode'],
        ['A daily call (MP3 mono 49 kbps)', { kbps: 49, minutes: 35.7, mb: 12.51, channels: 1, audioCodec: 'mp3', sampleRate: 16_000 }, 'keep'],
        ['A phone recording (Voice Memos AAC mono 64 kbps)', { kbps: 64, minutes: 76.3, mb: 37.74, channels: 1 }, 'keep'],
        ['Three quarters of an hour (AAC stereo 130 kbps)', { kbps: 130, minutes: 44.4, mb: 42.49 }, 'transcode'],
        ['Another daily call (MP3 mono 43 kbps)', { kbps: 43, minutes: 20.9, mb: 6.39, channels: 1, audioCodec: 'mp3', sampleRate: 16_000 }, 'keep'],
    ]

    test.each(recent)('%s → %s', (_name, probe, action) => {
        expect(decidePreparation(audio(probe)).action).toBe(action)
    })

    test('repacks four and keeps six', () => {
        const actions = recent.map(([, probe]) => decidePreparation(audio(probe)).action)
        expect(actions.filter((a) => a === 'transcode')).toHaveLength(4)
        expect(actions.filter((a) => a === 'keep')).toHaveLength(6)
    })

    test('keeps the source sample rate, capped at 48 kHz', () => {
        expect(decidePreparation(audio({ kbps: 256, sampleRate: 96_000 }))).toMatchObject({ action: 'transcode', sampleRate: 48_000 })
        expect(decidePreparation(audio({ kbps: 256, sampleRate: 44_100 }))).toMatchObject({ action: 'transcode', sampleRate: 44_100 })
    })
})

describe('pickAudioTracks', () => {
    const track = (overrides: Partial<AudioTrack> = {}): AudioTrack => ({ codec: 'aac', language: 'und', isDefault: false, ...overrides })
    const unreadable = track({ codec: 'unknown' })

    test.each<[string, AudioTrack[], number[], TrackChoice['trackRule']]>([
        ['one track is used', [track()], [0], 'only_track'],
        ["a track ffmpeg can't read is ignored, wherever it is", [unreadable, track()], [1], 'unreadable_ignored'],
        ['nothing readable', [unreadable, track({ codec: null })], [], 'none_readable'],
        ['readable tracks are all mixed', [track(), track({ codec: 'opus' }), unreadable], [0, 1], 'mixed'],
        ['one language is mixed, labelled on every track or not', [track({ language: 'eng' }), track({ language: 'eng' }), track({ language: null })], [0, 1, 2], 'mixed'],
        ['different languages use the default track', [track({ language: 'fra' }), track({ language: 'eng', isDefault: true })], [1], 'main_language'],
        ['different languages without a default use the first', [track({ language: 'fra' }), track({ language: 'eng' })], [0], 'main_language'],
        ["an unreadable track's language does not count", [track({ language: 'eng' }), track({ language: 'eng' }), { ...unreadable, language: 'fra' }], [0, 1], 'mixed'],
    ])('%s', (_name, all, tracks, trackRule) => {
        expect(pickAudioTracks(all)).toEqual({ tracks, trackRule })
    })
})

describe('decidePreparation rules', () => {
    test('several sound tracks become one, however small the file', () => {
        expect(decidePreparation(audio({ audioStreamCount: 2, tracks: [0, 1], kbps: 32, minutes: 1, mb: 0.5 })))
            .toMatchObject({ action: 'transcode' })
        expect(decidePreparation(audio({ audioStreamCount: 2, tracks: [0], kbps: 185, minutes: 90, mb: 375 })))
            .toMatchObject({ action: 'transcode' })
    })

    test('several tracks are kept when none can be read, or one would be over budget', () => {
        expect(decidePreparation(audio({ audioStreamCount: 2, tracks: [] })))
            .toEqual({ action: 'keep', reason: 'unreadable' })
        expect(decidePreparation(audio({ audioStreamCount: 2, tracks: [0, 1], minutes: 450, mb: 480 })))
            .toEqual({ action: 'keep', reason: 'over_budget' })
    })

    test('WAV and FLAC are repacked', () => {
        expect(decidePreparation(audio({ audioCodec: 'pcm_s16le', kbps: 1411, mb: 300 })).action).toBe('transcode')
        expect(decidePreparation(audio({ audioCodec: 'flac', kbps: 700, mb: 150 })).action).toBe('transcode')
    })

    test('a small lossless file is still repacked when it is worth it', () => {
        expect(decidePreparation(audio({ audioCodec: 'pcm_s16le', kbps: 256, minutes: 1, mb: 1.9 })).action).toBe('transcode')
    })

    test('a video with sensible AAC sound has its sound copied out', () => {
        expect(decidePreparation(audio({ hasVideo: true, kbps: 96, mb: 400 }))).toMatchObject({ action: 'copy-audio' })
    })

    test('a video with other sound has it repacked', () => {
        expect(decidePreparation(audio({ hasVideo: true, audioCodec: 'opus', kbps: 48, mb: 400 }))).toMatchObject({ action: 'transcode' })
        expect(decidePreparation(audio({ hasVideo: true, kbps: 160, mb: 400 }))).toMatchObject({ action: 'transcode' })
    })

    test('a file that cannot be read is kept', () => {
        expect(decidePreparation(null)).toEqual({ action: 'keep', reason: 'unreadable' })
        expect(decidePreparation(audio({ audioCodec: null }))).toEqual({ action: 'keep', reason: 'unreadable' })
        expect(decidePreparation(audio({ audioStreamCount: 0, audioCodec: null }))).toEqual({ action: 'keep', reason: 'no_audio' })
    })

    test('a file of unknown size is kept, with or without a duration', () => {
        expect(decidePreparation(audio({ audioCodec: 'pcm_s16le', kbps: 1411, sizeBytes: 0 })))
            .toEqual({ action: 'keep', reason: 'not_worth_it' })
        expect(decidePreparation(audio({ hasVideo: true, audioBitRate: null, audioDurationSeconds: null, sizeBytes: 0 })))
            .toEqual({ action: 'keep', reason: 'not_worth_it' })
    })

    test('without a duration nothing is predicted: the output check judges it', () => {
        // A browser-recorded WebM video: no track bitrate, no header duration.
        expect(decidePreparation(audio({ hasVideo: true, audioCodec: 'opus', audioBitRate: null, audioDurationSeconds: null, mb: 400 })))
            .toEqual({ action: 'transcode', predictedBytes: null, sampleRate: 48_000 })
        expect(decidePreparation(audio({ hasVideo: true, kbps: 96, audioDurationSeconds: null, mb: 400 })))
            .toEqual({ action: 'copy-audio', predictedBytes: null })
        // Oversized sound with a track bitrate still needs no duration to be recognised.
        expect(decidePreparation(audio({ kbps: 256, audioDurationSeconds: null, mb: 60 })).action).toBe('transcode')
        // Without either, lossy sound's bitrate is unknown.
        expect(decidePreparation(audio({ audioBitRate: null, audioDurationSeconds: null, mb: 60 })))
            .toEqual({ action: 'keep', reason: 'unknown_bitrate' })
    })

    test('without a stream bitrate, the file average decides', () => {
        // 60 MB over 30 minutes is about 280 kbps.
        expect(decidePreparation(audio({ audioBitRate: null, mb: 60 })).action).toBe('transcode')
        // 12 MB over 30 minutes is about 56 kbps.
        expect(decidePreparation(audio({ audioBitRate: null, mb: 12 })).action).toBe('keep')
    })

    test('Opus sound, as our own recordings are, is kept even above the repack line', () => {
        // A Chrome recording: no track bitrate, about 128 kbps on average.
        expect(decidePreparation(audio({ audioCodec: 'opus', audioBitRate: null, minutes: 15, mb: 14 })))
            .toEqual({ action: 'keep', reason: 'already_small' })
    })

    test("a video's AAC without a track bitrate is repacked to a known size, not judged by the video's average", () => {
        expect(decidePreparation(audio({ hasVideo: true, audioBitRate: null, mb: 300 }))).toMatchObject({ action: 'transcode' })
    })

    test('without a stream bitrate, cover art is taken out of the file average', () => {
        // 20 minutes of 64 kbps sound (about 9.6 MB) plus 8 MB of artwork: small.
        expect(decidePreparation(audio({ audioBitRate: null, attachedPictureBytes: 8 * MB, minutes: 20, mb: 17.6 })))
            .toEqual({ action: 'keep', reason: 'already_small' })
        // Three hours of 256 kbps sound (about 330 MB) plus 1 MB of artwork: oversized.
        expect(decidePreparation(audio({ audioBitRate: null, attachedPictureBytes: MB, minutes: 180, mb: 331 })).action)
            .toBe('transcode')
        // Artwork of unknown size leaves the bitrate unknown.
        expect(decidePreparation(audio({ audioBitRate: null, attachedPictureBytes: null, minutes: 180, mb: 331 })))
            .toEqual({ action: 'keep', reason: 'unknown_bitrate' })
        // With a track bitrate the artwork does not matter.
        expect(decidePreparation(audio({ kbps: 256, attachedPictureBytes: null, mb: 60 })).action).toBe('transcode')
    })

    test('our own AAC recordings are kept, even without a track bitrate', () => {
        // A Safari recording: fragmented MP4, an hour long, a few percent of container on top.
        const kbps = RECORDING_AAC_BITS_PER_SECOND / 1000
        const mb = (kbps * 1000 * 3600 * 1.05) / 8 / MB
        expect(decidePreparation(audio({ kbps, minutes: 60, mb })))
            .toEqual({ action: 'keep', reason: 'already_small' })
        expect(decidePreparation(audio({ audioBitRate: null, minutes: 60, mb })))
            .toEqual({ action: 'keep', reason: 'already_small' })
    })

    test('a repack predicted above 75% of the original is not worth it', () => {
        // 64 kbps for 60 min is about 27.5 MB; the file is 32 MB.
        expect(decidePreparation(audio({ audioCodec: 'pcm_s16le', kbps: 1411, minutes: 60, mb: 32 })))
            .toEqual({ action: 'keep', reason: 'not_worth_it' })
    })

    test('a repack predicted over the 200 MB budget is kept', () => {
        // 64 kbps for 7.5 h is about 206 MB.
        expect(decidePreparation(audio({ audioCodec: 'pcm_s16le', kbps: 1411, minutes: 450, mb: 480 })))
            .toEqual({ action: 'keep', reason: 'over_budget' })
    })
})

describe('acceptPrepared', () => {
    const source = audio({ kbps: 130, minutes: 60, mb: 57 })
    const sixtyMinutes = 3600

    test('accepts a matching, smaller file', () => {
        expect(acceptPrepared(source, { sizeBytes: 28 * MB, audioDurationSeconds: sixtyMinutes - 0.1 })).toEqual({ ok: true })
    })

    test('duration must match within 0.5 s + 0.05%', () => {
        const tolerance = durationTolerance(sixtyMinutes)
        expect(tolerance).toBeCloseTo(2.3)
        expect(acceptPrepared(source, { sizeBytes: 28 * MB, audioDurationSeconds: sixtyMinutes - tolerance + 0.01 })).toEqual({ ok: true })
        expect(acceptPrepared(source, { sizeBytes: 28 * MB, audioDurationSeconds: sixtyMinutes - tolerance - 0.01 }))
            .toEqual({ ok: false, reason: 'duration_mismatch' })
        expect(acceptPrepared(source, { sizeBytes: 28 * MB, audioDurationSeconds: null }))
            .toEqual({ ok: false, reason: 'duration_mismatch' })
    })

    test('the output must be at most 75% of the original', () => {
        expect(acceptPrepared(source, { sizeBytes: 57 * MB * 0.75, audioDurationSeconds: sixtyMinutes })).toEqual({ ok: true })
        expect(acceptPrepared(source, { sizeBytes: 57 * MB * 0.75 + 1, audioDurationSeconds: sixtyMinutes }))
            .toEqual({ ok: false, reason: 'not_worth_it' })
        // Several tracks made into one are worth having at any size.
        expect(acceptPrepared({ ...source, audioStreamCount: 2 }, { sizeBytes: 60 * MB, audioDurationSeconds: sixtyMinutes })).toEqual({ ok: true })
    })

    test('anything near the ceiling may have been cut off', () => {
        const big = audio({ audioCodec: 'pcm_s16le', kbps: 1411, minutes: 60, mb: 500 })
        const line = MAX_OUTPUT_BYTES - CEILING_MARGIN_BYTES
        expect(acceptPrepared(big, { sizeBytes: line - 1, audioDurationSeconds: sixtyMinutes })).toEqual({ ok: true })
        expect(acceptPrepared(big, { sizeBytes: line, audioDurationSeconds: sixtyMinutes }))
            .toEqual({ ok: false, reason: 'hit_ceiling' })
        expect(acceptPrepared(big, { sizeBytes: MAX_OUTPUT_BYTES + 4096, audioDurationSeconds: sixtyMinutes }))
            .toEqual({ ok: false, reason: 'hit_ceiling' })
    })
})
