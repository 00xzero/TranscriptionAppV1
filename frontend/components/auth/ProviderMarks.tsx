import { useId } from 'react'

// The providers' own logos, in their own colours.

export function GoogleMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.77.43 3.45 1.18 4.94l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.96 10.96 0 0 0 12 1 11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
    </svg>
  )
}

export function MicrosoftMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
      <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
      <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
      <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
    </svg>
  )
}

// Their authenticator apps' icons, as the app stores show them: on white, whatever the theme.

export function GoogleAuthenticatorMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" className={className}>
      <path fill="#fff" d="M0 0h512v512H0z" />
      <g fill="none" strokeWidth="64" strokeLinecap="round">
        <path stroke="#FBBC04" d="M176 117.5l80 138.5" />
        <path stroke="#34A853" d="M96 256h160" />
        <path stroke="#EA4335" d="M176 394.5l80-138.5 80 138.5" />
        <path stroke="#1A73E8" d="M336 117.5l-80 138.5h160" />
      </g>
      <path fill="#174EA6" d="M256 192l55.4 96H200.6z" />
    </svg>
  )
}

export function MicrosoftAuthenticatorMark({ className }: { className?: string }) {
  const id = useId()
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id={`${id}-lock`} x1="0" y1="164" x2="0" y2="435" gradientUnits="userSpaceOnUse">
          <stop stopColor="#0078D4" />
          <stop offset="1" stopColor="#1B4B8A" />
        </linearGradient>
        <linearGradient id={`${id}-person`} x1="0" y1="0" x2="0" y2="1">
          <stop offset=".2" stopColor="#41C7F8" />
          <stop offset="1" stopColor="#0F9AE6" />
        </linearGradient>
        <clipPath id={`${id}-shape`}>
          <path d="M109 233c0-29 19-54 47-61 60-11 140-11 200 0 27 7 46 32 46 61 0 88-62 160-118 194-18 11-40 11-58 0-55-34-117-106-117-194z" />
        </clipPath>
      </defs>
      <path fill="#fff" d="M0 0h512v512H0z" />
      <path fill="none" stroke="#225694" strokeWidth="42" d="M174.5 178a81 81 0 0 1 162 0" />
      <g clipPath={`url(#${id}-shape)`}>
        <path fill={`url(#${id}-lock)`} d="M100 150h312v300H100z" />
        <circle cx="256.5" cy="243" r="49" fill={`url(#${id}-person)`} />
        <circle cx="256.5" cy="407" r="99" fill={`url(#${id}-person)`} />
      </g>
    </svg>
  )
}
