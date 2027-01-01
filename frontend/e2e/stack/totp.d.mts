export function stepNow(): number
export function totp(key: string, step?: number): string
export function newKey(random: (bytes: number) => Uint8Array): string
