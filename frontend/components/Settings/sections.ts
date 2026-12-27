import { AudioLines, Bell, Mic, Palette, Shield, SquarePen, UserRound, type LucideIcon } from 'lucide-react'

/** The sections in the order they are listed. A new `group` starts after a thin line. */
export const SECTIONS = [
  { id: 'account', label: 'Account', icon: UserRound, group: 1 },
  { id: 'appearance', label: 'Appearance', icon: Palette, group: 2 },
  { id: 'notifications', label: 'Notifications', icon: Bell, group: 2 },
  { id: 'privacy', label: 'Privacy', icon: Shield, group: 2 },
  { id: 'transcription', label: 'Transcription', icon: AudioLines, group: 3 },
  { id: 'recording', label: 'Recording', icon: Mic, group: 3 },
  { id: 'editor', label: 'Editor', icon: SquarePen, group: 3 },
] as const satisfies readonly { id: string; label: string; icon: LucideIcon; group: number }[]

export type SectionId = (typeof SECTIONS)[number]['id']

interface SettingEntry {
  section: SectionId
  label: string
  /** Other words someone might search for. */
  keywords?: string
  /**
   * A placeholder: nothing behind it works yet. Its row shows "Coming soon" and
   * never a control (see `Row`). Take this off only once it works.
   */
  comingSoon?: true
}

/** Every row in Settings, by name. The rows and the search both read this. */
export const SETTINGS = {
  name: { section: 'account', label: 'Name' },
  changeName: { section: 'account', label: 'Change name', keywords: 'full rename profile', comingSoon: true },
  email: { section: 'account', label: 'Email', keywords: 'address' },
  changeEmail: { section: 'account', label: 'Change email address', keywords: 'new update', comingSoon: true },
  password: { section: 'account', label: 'Password', keywords: 'change reset link' },
  connectedAccounts: { section: 'account', label: 'Connected accounts', keywords: 'google microsoft linked social sign in log in', comingSoon: true },
  twoStep: { section: 'account', label: 'Two-step verification', keywords: '2fa mfa two-factor authenticator code security', comingSoon: true },
  thisBrowser: { section: 'account', label: 'This browser', keywords: 'sign out log out device session' },
  otherSessions: { section: 'account', label: 'Other sessions', keywords: 'devices sign out log out everywhere all', comingSoon: true },
  deleteAccount: { section: 'account', label: 'Delete account', keywords: 'remove close', comingSoon: true },
  theme: { section: 'appearance', label: 'Theme', keywords: 'dark light system mode colour' },
  dateFormat: { section: 'appearance', label: 'Date format', keywords: 'day month year iso american british' },
  timeFormat: { section: 'appearance', label: 'Time format', keywords: 'clock 12-hour 24-hour am pm' },
  textSize: { section: 'appearance', label: 'Text size', keywords: 'transcript font bigger smaller' },
  textFont: { section: 'appearance', label: 'Font', keywords: 'transcript typeface sans serif' },
  textWidth: { section: 'appearance', label: 'Width', keywords: 'transcript column narrow wide' },
  notifyReady: { section: 'notifications', label: 'Transcript ready', keywords: 'notify alert done', comingSoon: true },
  notifyFailed: { section: 'notifications', label: 'Transcription failed', keywords: 'notify alert error', comingSoon: true },
  audio: { section: 'privacy', label: 'Where your audio goes', keywords: 'deepgram soniox assemblyai elevenlabs speechmatics copy training eu us delete' },
  exportData: { section: 'privacy', label: 'Export your data', keywords: 'download everything zip backup', comingSoon: true },
  rememberOptions: { section: 'transcription', label: 'Remember last options', keywords: 'transcription previous defaults' },
  defaultEngine: { section: 'transcription', label: 'Default engine', keywords: 'deepgram soniox assemblyai elevenlabs speechmatics model whisper medical pharma universal scribe enhanced melia' },
  defaultLanguage: { section: 'transcription', label: 'Default language', keywords: 'english mixed languages' },
  detectSpeakers: { section: 'transcription', label: 'Detect speakers', keywords: 'default people voices' },
  fillerWords: { section: 'transcription', label: 'Keep filler words', keywords: 'default um uh' },
  maskProfanity: { section: 'transcription', label: 'Mask profanity', keywords: 'default swearing swear words' },
  defaultProject: { section: 'transcription', label: 'Default project', keywords: 'folder unfiled destination' },
  keyTerms: { section: 'transcription', label: 'Key terms to always include', keywords: 'default vocabulary names jargon words' },
  microphone: { section: 'recording', label: 'Microphone', keywords: 'input device test level' },
  startingSpeed: { section: 'editor', label: 'Starting speed', keywords: 'playback faster slower rate' },
  skip: { section: 'editor', label: 'J and L keys skip by', keywords: 'seconds back forward' },
  followAudio: { section: 'editor', label: 'Follow the audio', keywords: 'scroll playback sync' },
  look: { section: 'editor', label: 'Text size, font and width', keywords: 'appearance' },
  shortcuts: { section: 'editor', label: 'Keyboard shortcuts', keywords: 'keys space undo find' },
} as const satisfies Record<string, SettingEntry>

export type SettingId = keyof typeof SETTINGS

export const settingEntry = (id: SettingId): SettingEntry => SETTINGS[id]

/** The rows that match, best first: the one with exactly that name, then those with it in their name, then the rest. */
export function searchSettings(query: string): SettingId[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const phrase = words.join(' ')
  const rank = (id: SettingId) => {
    const label = settingEntry(id).label.toLowerCase()
    if (label === phrase) return 0
    return words.every((word) => label.includes(word)) ? 1 : 2
  }
  return (Object.keys(SETTINGS) as SettingId[])
    .filter((id) => {
      const { section, label, keywords = '' } = settingEntry(id)
      const text = `${label} ${section} ${keywords}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
    .sort((a, b) => rank(a) - rank(b))
}
