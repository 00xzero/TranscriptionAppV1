// What an authenticator app shows for a key: RFC 6238 with SHA-1, 6 digits and
// 30 seconds, as WorkOS sets it up.
import { createHmac } from 'node:crypto'

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export const stepNow = () => Math.floor(Date.now() / 30_000)

export function totp(key, step = stepNow()) {
  const bits = [...key.replace(/\s/g, '')].map((letter) => ALPHABET.indexOf(letter).toString(2).padStart(5, '0')).join('')
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const hash = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)))).update(counter).digest()
  const at = hash[19] & 15
  return String((hash.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** A new key, as WorkOS makes them: 32 letters and digits. */
export const newKey = (random) => [...random(32)].map((byte) => ALPHABET[byte % 32]).join('')
