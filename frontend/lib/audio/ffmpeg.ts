/**
 * Server-side ffmpeg / ffprobe wrappers for waveform peaks and media preparation.
 *
 * - probeMedia: returns total sample count + duration for bucket sizing
 * - spawnPcmStream: spawns ffmpeg, returns ChildProcess; caller pipes stdout
 * - probeSourceMedia / scanAudioDuration / prepareAudioFile: probe an upload,
 *   measure its sound, copy or repack it
 *
 * All accept HTTP(S) URLs as input — ffmpeg fetches lazily over the network,
 * preserving end-to-end streaming. Never download the media into a Buffer.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg'
import ffprobeInstaller from '@ffprobe-installer/ffprobe'
import { pickAudioTracks, TARGET_KBPS, type SourceProbe } from '@/core/media/prepare-policy'
import { withoutAddresses } from '@/core/transcription/diagnosis'
import { readPositiveIntEnv } from '@/lib/env'

export const FFMPEG_PATH = ffmpegInstaller.path
export const FFPROBE_PATH = ffprobeInstaller.path

export const PEAK_SAMPLE_RATE = 8000
const DEFAULT_FFPROBE_TIMEOUT_MS = 15_000
// Finding the length of a file whose header has none means reading all of it.
const PACKET_READ_BYTES_PER_SECOND = 5 * 1024 * 1024
const MAX_PACKET_READ_TIMEOUT_MS = 120_000
const DEFAULT_FFMPEG_TIMEOUT_MS = 6 * 60 * 60 * 1000

function firstPositiveNumber(...values: unknown[]): number | null {
    for (const value of values) {
        const numeric = Number(value)
        if (Number.isFinite(numeric) && numeric > 0) {
            return numeric
        }
    }
    return null
}

export class ProcessTimeoutError extends Error {
    constructor(command: string, timeoutMs: number) {
        super(`${command} timed out after ${timeoutMs}ms`)
        this.name = 'ProcessTimeoutError'
    }
}

function armProcessTimeout(
    proc: ChildProcessWithoutNullStreams,
    command: string,
    timeoutMs: number,
    onTimeout?: (error: ProcessTimeoutError) => void
): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
        const error = new ProcessTimeoutError(command, timeoutMs)
        onTimeout?.(error)
        if (!proc.killed && proc.exitCode === null) {
            proc.kill('SIGKILL')
        }
    }, timeoutMs)
}

// The bundled ffmpeg/ffprobe binaries are statically linked and bypass NSS, so
// they can't resolve Docker's `host.docker.internal`. Pre-resolve via Node DNS
// for that one local-dev hostname only; never touch production URLs (TLS/SNI).
async function resolveUrlHost(url: string): Promise<string> {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return url
    }
    if (parsed.hostname !== 'host.docker.internal' || parsed.protocol !== 'http:') {
        return url
    }
    try {
        const { address } = await lookup(parsed.hostname, { family: 4 })
        parsed.hostname = address
        return parsed.toString()
    } catch (err) {
        console.warn(`[ffmpeg] Pre-resolution failed for ${parsed.hostname}, passing original URL:`, err instanceof Error ? err.message : err)
        return url
    }
}

type ProcessOutcome = { code: number | null; stdout: string; stderr: string }

// ffmpeg can log an error per broken frame of a long file; only the start of
// stderr is ever reported. stdout is ffprobe's JSON, small and parsed whole.
const STDERR_KEEP_CHARS = 64 * 1024

/**
 * Run a process to exit. stdout is collected whole, or, with `onStdout`,
 * handed over chunk by chunk and not kept. Aborting `signal` kills it.
 */
function runToCompletion(
    command: string,
    path: string,
    args: string[],
    timeoutMs: number,
    opts: { onStdout?: (chunk: string) => void; signal?: AbortSignal } = {}
): Promise<ProcessOutcome> {
    const { onStdout, signal } = opts
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error(`${command} aborted`))
            return
        }
        const proc = spawn(path, args)
        let settled = false
        const onAbort = () => {
            if (settled) return
            settled = true
            clearTimeout(timeout)
            if (!proc.killed && proc.exitCode === null) proc.kill('SIGKILL')
            reject(new Error(`${command} aborted`))
        }
        const timeout = armProcessTimeout(proc, command, timeoutMs, (error) => {
            if (settled) return
            settled = true
            signal?.removeEventListener('abort', onAbort)
            reject(error)
        })
        signal?.addEventListener('abort', onAbort, { once: true })
        let stdout = ''
        let stderr = ''
        proc.stdout.on('data', (chunk) => {
            if (onStdout) onStdout(chunk.toString())
            else stdout += chunk.toString()
        })
        proc.stderr.on('data', (chunk) => {
            if (stderr.length < STDERR_KEEP_CHARS) stderr = (stderr + chunk.toString()).slice(0, STDERR_KEEP_CHARS)
        })
        proc.on('error', (err) => {
            if (settled) return
            settled = true
            clearTimeout(timeout)
            signal?.removeEventListener('abort', onAbort)
            reject(err)
        })
        proc.on('close', (code) => {
            if (settled) return
            settled = true
            clearTimeout(timeout)
            signal?.removeEventListener('abort', onAbort)
            resolve({ code, stdout, stderr })
        })
    })
}

/** What the program said, for an error. It quotes the address it was given, which can be a signed link. */
const reported = (stderr: string) => withoutAddresses(stderr).slice(0, 500)

type FfprobeJson = {
    streams?: Array<Record<string, unknown>>
    format?: Record<string, unknown>
    packets?: Array<Record<string, unknown>>
}

/** Run ffprobe with JSON output on an already resolved input, and parse it. */
async function runFfprobeJson(resolved: string, args: string[], timeoutMs: number): Promise<FfprobeJson> {
    const { code, stdout, stderr } = await runToCompletion(
        'ffprobe',
        FFPROBE_PATH,
        ['-v', 'error', '-print_format', 'json', ...args, resolved],
        timeoutMs
    )
    if (code !== 0) {
        throw new Error(`ffprobe exited with code ${code}: ${reported(stderr)}`)
    }
    try {
        return JSON.parse(stdout)
    } catch (err) {
        throw new Error(`ffprobe output parse failed: ${err instanceof Error ? err.message : String(err)}`)
    }
}

export type ProbeResult = {
    totalSamples: number
    durationSeconds: number
    sampleRate: number
}

async function probeDurationFromPackets(
    resolvedUrl: string,
    timeoutMs = readPositiveIntEnv('FFPROBE_TIMEOUT_MS', DEFAULT_FFPROBE_TIMEOUT_MS),
    signal?: AbortSignal,
    streams = 'a:0'
): Promise<number> {
    let buffered = ''
    let lastDurationEnd = 0

    const ingestLine = (line: string) => {
        const [ptsRaw, durationRaw] = line.trim().split(',')
        const pts = Number(ptsRaw)
        const duration = Number(durationRaw)
        if (!Number.isFinite(pts) || !Number.isFinite(duration)) return
        const packetEnd = pts + duration
        if (packetEnd > lastDurationEnd) {
            lastDurationEnd = packetEnd
        }
    }

    const { code, stderr } = await runToCompletion(
        'ffprobe-packets',
        FFPROBE_PATH,
        [
            '-v', 'error',
            '-select_streams', streams,
            '-show_packets',
            '-show_entries', 'packet=pts_time,duration_time',
            '-of', 'csv=p=0',
            resolvedUrl,
        ],
        timeoutMs,
        {
            signal,
            onStdout: (chunk) => {
                buffered += chunk
                const lines = buffered.split('\n')
                buffered = lines.pop() ?? ''
                for (const line of lines) ingestLine(line)
            },
        }
    )
    if (buffered) ingestLine(buffered)
    if (code !== 0) {
        throw new Error(`ffprobe packets exited with code ${code}: ${reported(stderr)}`)
    }
    if (!Number.isFinite(lastDurationEnd) || lastDurationEnd <= 0) {
        throw new Error('ffprobe packets returned no usable duration')
    }
    return lastDurationEnd
}

/** Time to read the whole file: longer for a bigger one, since long recordings carry no length. */
export function packetReadTimeoutMs(sizeBytes: unknown): number {
    const size = firstPositiveNumber(sizeBytes) ?? 0
    const allowed = DEFAULT_FFPROBE_TIMEOUT_MS + Math.ceil(size / PACKET_READ_BYTES_PER_SECOND) * 1000
    return readPositiveIntEnv('FFPROBE_TIMEOUT_MS', Math.min(allowed, MAX_PACKET_READ_TIMEOUT_MS))
}

export async function probeMedia(url: string): Promise<ProbeResult> {
    const resolved = await resolveUrlHost(url)
    const parsed = await runFfprobeJson(
        resolved,
        ['-show_format', '-show_streams', '-select_streams', 'a:0'],
        readPositiveIntEnv('FFPROBE_TIMEOUT_MS', DEFAULT_FFPROBE_TIMEOUT_MS)
    )
    const stream = parsed.streams?.[0]
    const format = parsed.format
    if (!stream || !format) {
        throw new Error('ffprobe returned no audio stream')
    }

    // MediaRecorder-produced WebM can omit container duration even though
    // packet timestamps are valid. Fall back to the final audio packet end so
    // waveform generation still works.
    let durationSeconds = firstPositiveNumber(format.duration, stream.duration)
    if (durationSeconds == null) {
        durationSeconds = await probeDurationFromPackets(resolved, packetReadTimeoutMs(format.size)).catch((packetErr) => {
            throw new Error(
                `ffprobe returned invalid duration: ${format.duration}; packet fallback failed: ${
                    packetErr instanceof Error ? packetErr.message : String(packetErr)
                }`
            )
        })
    }

    return {
        // Computed against the target decode rate, not the source rate.
        totalSamples: Math.floor(durationSeconds * PEAK_SAMPLE_RATE),
        durationSeconds,
        sampleRate: PEAK_SAMPLE_RATE,
    }
}

export async function spawnPcmStream(url: string): Promise<ChildProcessWithoutNullStreams> {
    const resolved = await resolveUrlHost(url)
    const args = [
        '-v', 'error',
        '-i', resolved,
        // The first sound track, the one probeMedia measured. Left to choose,
        // ffmpeg takes the one with most channels, which on Apple recordings
        // can be a spatial audio track it can't decode.
        '-map', '0:a:0',
        '-ac', '1',
        '-ar', String(PEAK_SAMPLE_RATE),
        '-f', 's16le',
        '-acodec', 'pcm_s16le',
        'pipe:1',
    ]
    const proc = spawn(FFMPEG_PATH, args)
    const timeout = armProcessTimeout(
        proc,
        'ffmpeg',
        readPositiveIntEnv('FFMPEG_TIMEOUT_MS', DEFAULT_FFMPEG_TIMEOUT_MS)
    )
    proc.once('close', () => clearTimeout(timeout))
    proc.once('error', () => clearTimeout(timeout))
    return proc
}

// ---------------------------------------------------------------------------
// Media preparation: one probe of the upload, and the copy/repack to .m4a.
// ---------------------------------------------------------------------------

/** A Matroska/WebM `DURATION` tag ("01:02:03.456000000"), in seconds. */
function tagDurationSeconds(tags: unknown): number | null {
    if (!tags || typeof tags !== 'object') return null
    for (const [key, value] of Object.entries(tags as Record<string, unknown>)) {
        if (!/^DURATION(-\w+)?$/i.test(key) || typeof value !== 'string') continue
        const match = /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(value.trim())
        if (!match) continue
        const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
        if (seconds > 0) return seconds
    }
    return null
}

/** The bytes of a file's first `count` cover pictures, or null if ffprobe can't say. */
async function probePictureBytes(resolved: string, count: number, timeoutMs: number): Promise<number | null> {
    // Cover art is read with the header, so reading `count` picture packets
    // stops long before the sound.
    const parsed = await runFfprobeJson(
        resolved,
        ['-select_streams', 'v', '-show_entries', 'packet=size', '-read_intervals', `%+#${count}`],
        timeoutMs
    )
    const sizes = (parsed.packets ?? []).map((p) => firstPositiveNumber(p.size))
    if (sizes.length !== count || sizes.some((size) => size === null)) return null
    return sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0)
}

/**
 * One ffprobe of every stream in the upload, for the preparation policy. The
 * sound's facts are those of the track or tracks the policy picks.
 * Accepts a URL or a local path. It reads headers only: the sound's duration
 * is its track's own (or its Matroska tag), and only a sound-only file falls
 * back to the container's, since a video's may be its picture's. Without one
 * it is null; scanAudioDuration measures it. The size is ffprobe's own count
 * of the input's bytes; when it can't tell, 0, which the policy treats as
 * "keep".
 */
export async function probeSourceMedia(input: string): Promise<SourceProbe> {
    const resolved = await resolveUrlHost(input)
    const timeoutMs = readPositiveIntEnv('FFPROBE_TIMEOUT_MS', DEFAULT_FFPROBE_TIMEOUT_MS)
    const parsed = await runFfprobeJson(resolved, ['-show_format', '-show_streams'], timeoutMs)
    const streams = parsed.streams ?? []
    const audio = streams.filter((s) => s.codec_type === 'audio')
    // Cover art in an m4a or mp3 is a "video" stream with attached_pic set; it is not video.
    const isAttachedPicture = (s: Record<string, unknown>) =>
        !!s.disposition && (s.disposition as Record<string, unknown>).attached_pic === 1
    const hasVideo = streams.some((s) => s.codec_type === 'video' && !isAttachedPicture(s))
    const pictureCount = streams.filter((s) => s.codec_type === 'video' && isAttachedPicture(s)).length
    const { tracks, trackRule } = pickAudioTracks(audio.map((s) => {
        const language = (s.tags as Record<string, unknown> | undefined)?.language
        return {
            codec: typeof s.codec_name === 'string' ? s.codec_name : null,
            language: typeof language === 'string' ? language.toLowerCase() : null,
            isDefault: (s.disposition as Record<string, unknown> | undefined)?.default === 1,
        }
    }))
    const first = audio[tracks[0] ?? 0]
    const audioBitRate = first ? firstPositiveNumber(first.bit_rate) : null
    // Mixed tracks may start apart, so the mix lasts until the last one ends.
    const containerStart = Number(parsed.format?.start_time) || 0
    const ends = tracks.map((index) => {
        const { duration, start_time, tags } = audio[index]
        const own = firstPositiveNumber(duration)
        if (own === null) return tagDurationSeconds(tags)
        return tracks.length === 1 ? own : own + Math.max(0, (Number(start_time) || 0) - containerStart)
    })
    // The container's length may be that of a track left out.
    const containerIsSound = !hasVideo && (tracks.length === audio.length || tracks.length === 0)
    const audioDurationSeconds = first
        ? (ends.length > 0 && ends.every((end) => end !== null) ? Math.max(...ends as number[]) : null) ??
          (containerIsSound ? firstPositiveNumber(parsed.format?.duration) : null)
        : null
    // Cover art only matters to a sound-only file without a track bitrate,
    // whose bitrate is then its average less the pictures.
    let attachedPictureBytes: number | null = pictureCount === 0 ? 0 : null
    if (pictureCount > 0 && first && !hasVideo && audioBitRate === null) {
        attachedPictureBytes = await probePictureBytes(resolved, pictureCount, timeoutMs).catch(() => null)
    }
    const formatName = parsed.format?.format_name
    return {
        formatName: typeof formatName === 'string' ? formatName : null,
        audioStreamCount: audio.length,
        tracks,
        trackRule,
        hasVideo,
        attachedPictureBytes,
        audioCodec: typeof first?.codec_name === 'string' ? first.codec_name : null,
        audioBitRate,
        channels: first ? firstPositiveNumber(first.channels) : null,
        sampleRate: first ? firstPositiveNumber(first.sample_rate) : null,
        sizeBytes: firstPositiveNumber(parsed.format?.size) ?? 0,
        audioDurationSeconds,
    }
}

/**
 * The length of the sound in `tracks`, from the end of its last packet. Reads the
 * whole input, so it runs only when the header has no duration (MediaRecorder
 * WebM), and alongside the conversion that reads it anyway.
 */
export async function scanAudioDuration(
    input: string,
    opts: { tracks: number[]; timeoutMs: number; signal?: AbortSignal }
): Promise<number> {
    // ffprobe reads one track or all of them. A longer track that is not in the
    // mix makes the lengths differ, and the upload is then kept.
    const streams = opts.tracks.length > 1 ? 'a' : `a:${opts.tracks[0] ?? 0}`
    return probeDurationFromPackets(await resolveUrlHost(input), opts.timeoutMs, opts.signal, streams)
}

export type PrepareMode =
    | { kind: 'copy-audio' }
    | { kind: 'transcode'; sampleRate: number }

/**
 * Mix sound tracks into one mono track, each at its own place in time.
 * amix divides by the number of tracks, which would leave each voice quiet:
 * the volume brings most of that back and the limiter catches the peaks. The
 * long transition stops amix from turning the rest up when one track ends.
 */
function mixFilter(tracks: number[], sampleRate: number): string {
    const inputs = tracks.map((track, i) =>
        `[0:a:${track}]aresample=${sampleRate}:async=1:first_pts=0,aformat=channel_layouts=mono[t${i}]`)
    const labels = tracks.map((_, i) => `[t${i}]`).join('')
    return [
        ...inputs,
        `${labels}amix=inputs=${tracks.length}:duration=longest:dropout_transition=1000000,` +
            `volume=${Math.sqrt(tracks.length).toFixed(3)},alimiter=limit=0.95:level=0[mix]`,
    ].join(';')
}

/**
 * Write the sound in `tracks` to `outPath` as .m4a: one track copied untouched,
 * or one or several (mixed) repacked to mono AAC at TARGET_KBPS. `-fs` stops ffmpeg near `maxBytes`
 * (it may overshoot slightly; the caller checks the real size). Killed after
 * `timeoutMs`, rejecting with ProcessTimeoutError.
 */
export async function prepareAudioFile(
    input: string,
    outPath: string,
    mode: PrepareMode,
    opts: { tracks: number[]; timeoutMs: number; maxBytes: number }
): Promise<void> {
    const resolved = await resolveUrlHost(input)
    const codecArgs = mode.kind === 'copy-audio'
        ? ['-c:a', 'copy']
        : ['-ac', '1', '-ar', String(mode.sampleRate), '-c:a', 'aac', '-b:a', `${TARGET_KBPS}k`]
    const source = mode.kind === 'transcode' && opts.tracks.length > 1
        ? ['-filter_complex', mixFilter(opts.tracks, mode.sampleRate), '-map', '[mix]']
        : ['-map', `0:a:${opts.tracks[0] ?? 0}`]
    const args = [
        '-v', 'error',
        '-nostdin',
        '-y',
        '-i', resolved,
        ...source,
        '-vn', '-sn', '-dn',
        ...codecArgs,
        '-fs', String(opts.maxBytes),
        '-movflags', '+faststart',
        '-f', 'mp4',
        outPath,
    ]
    const { code, stderr } = await runToCompletion('ffmpeg-prepare', FFMPEG_PATH, args, opts.timeoutMs)
    if (code !== 0) {
        throw new Error(`ffmpeg exited with code ${code}: ${reported(stderr)}`)
    }
}
