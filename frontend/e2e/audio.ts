import { spawnSync } from 'node:child_process'
import ffmpeg from '@ffmpeg-installer/ffmpeg'

/** A WAV of a quiet tone: real sound, so ffmpeg can read it and a waveform can be made. */
export function wav(seconds: number, name = 'interview.wav') {
  const rate = 8000
  const samples = Math.round(seconds * rate)
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + samples * 2, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(rate, 24)
  buffer.writeUInt32LE(rate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) {
    buffer.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / rate) * (0.4 + 0.6 * Math.abs(Math.sin(i / rate)))), 44 + i * 2)
  }
  return { name, mimeType: 'audio/wav', buffer }
}

/** The same tone as a browser records it: Opus in a WebM that doesn't say how long it is. */
export function browserWebm(seconds: number, name = 'recording.webm') {
  // Written to a pipe, ffmpeg can't go back to fill in the length either.
  const { stdout, status, stderr } = spawnSync(ffmpeg.path, ['-loglevel', 'error', '-i', 'pipe:0', '-c:a', 'libopus', '-f', 'webm', 'pipe:1'], { input: wav(seconds).buffer })
  if (status !== 0) throw new Error(`ffmpeg could not make the WebM: ${stderr}`)
  return { name, mimeType: 'audio/webm', buffer: stdout }
}
