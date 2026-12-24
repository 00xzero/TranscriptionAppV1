/** @vitest-environment node */
// Media preparation replaces the upload, so what it drops is gone for good.
// These run the real ffmpeg on files it makes itself.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { FFMPEG_PATH, prepareAudioFile, probeSourceMedia } from '@/lib/audio/ffmpeg'

const RATE = 8000
const [LOW, HIGH, NEITHER] = [440, 1300, 900]
let folder = ''

function ffmpeg(...args: string[]): Buffer {
  const { status, stdout, stderr } = spawnSync(FFMPEG_PATH, ['-v', 'error', '-y', ...args], { maxBuffer: 16 * 1024 * 1024 })
  if (status !== 0) throw new Error(String(stderr))
  return stdout
}
const tone = (hertz: number) => ['-f', 'lavfi', '-i', `sine=frequency=${hertz}:duration=3`]

/** How loud one pitch is in a file, from 0 to 1 (Goertzel's algorithm). */
function loudness(file: string, hertz: number): number {
  const pcm = ffmpeg('-i', file, '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1')
  const samples = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length - (pcm.length % 2)))
  const turn = 2 * Math.cos((2 * Math.PI * hertz) / RATE)
  let [last, before] = [0, 0]
  for (const sample of samples) [last, before] = [sample / 32768 + turn * last - before, last]
  return (2 * Math.sqrt(last ** 2 + before ** 2 - turn * last * before)) / samples.length
}

beforeAll(() => { folder = mkdtempSync(path.join(tmpdir(), 'prepare-audio-')) })
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const at = (name: string) => path.join(folder, name)

test('two voices on separate tracks are both kept', async () => {
  ffmpeg(...tone(LOW), ...tone(HIGH), '-map', '0:a', '-map', '1:a', '-c:a', 'aac', at('call.m4a'))
  const { tracks } = await probeSourceMedia(at('call.m4a'))
  expect(tracks).toEqual([0, 1])

  await prepareAudioFile(at('call.m4a'), at('mixed.m4a'), { kind: 'transcode', sampleRate: 48_000 }, { tracks, timeoutMs: 15_000, maxBytes: 1_000_000 })

  expect((await probeSourceMedia(at('mixed.m4a'))).audioStreamCount).toBe(1)
  const silence = loudness(at('mixed.m4a'), NEITHER)
  for (const voice of [LOW, HIGH]) {
    expect(loudness(at('mixed.m4a'), voice), `${voice} Hz`).toBeGreaterThan(0.03)
    expect(loudness(at('mixed.m4a'), voice), `${voice} Hz`).toBeGreaterThan(silence * 10)
  }
})

test('a video keeps all its sound and loses its picture', async () => {
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=duration=3:size=160x120:rate=10', ...tone(LOW), '-c:v', 'mpeg4', '-c:a', 'aac', at('clip.mp4'))
  const source = await probeSourceMedia(at('clip.mp4'))
  expect(source).toMatchObject({ hasVideo: true, audioStreamCount: 1 })

  await prepareAudioFile(at('clip.mp4'), at('sound.m4a'), { kind: 'copy-audio' }, { tracks: source.tracks, timeoutMs: 15_000, maxBytes: 1_000_000 })

  const kept = await probeSourceMedia(at('sound.m4a'))
  expect(kept).toMatchObject({ hasVideo: false, audioStreamCount: 1 })
  expect(kept.audioDurationSeconds).toBeCloseTo(source.audioDurationSeconds!, 1)
  expect(loudness(at('sound.m4a'), LOW)).toBeGreaterThan(0.03)
})
