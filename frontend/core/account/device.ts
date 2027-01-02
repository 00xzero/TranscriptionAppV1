export interface Device {
  browser: string | null
  system: string | null
  /** A phone or a tablet. */
  handheld: boolean
}

// In this order: most browsers also claim to be Chrome, Safari or both.
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\b(OPR|OPiOS|OPT)\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|HeadlessChrome|CriOS|Chromium)\//, 'Chrome'],
  [/\bVersion\/.*\bSafari\//, 'Safari'],
]

// Android says Linux, and an iPhone "like Mac OS X", so the phones come first.
const SYSTEMS: [RegExp, string, boolean][] = [
  [/\biPhone\b/, 'iPhone', true],
  [/\biPad\b/, 'iPad', true],
  [/\bAndroid\b/, 'Android', true],
  [/\bMacintosh\b/, 'Mac', false],
  [/\bWindows\b/, 'Windows', false],
  [/\bCrOS\b/, 'Chromebook', false],
  [/\bLinux\b/, 'Linux', false],
]

/** The browser and device a `User-Agent` names. Safari on an iPad says it is a Mac, and can't be told from one. */
export function readDevice(userAgent: string | null): Device {
  const agent = userAgent ?? ''
  const browser = BROWSERS.find(([pattern]) => pattern.test(agent))
  const system = SYSTEMS.find(([pattern]) => pattern.test(agent))
  return { browser: browser?.[1] ?? null, system: system?.[1] ?? null, handheld: system?.[2] ?? false }
}

/** "Chrome on Mac", or as much of it as is known. */
export function deviceName({ browser, system }: Pick<Device, 'browser' | 'system'>): string {
  if (browser && system) return `${browser} on ${system}`
  return browser ?? system ?? 'Unknown device'
}
