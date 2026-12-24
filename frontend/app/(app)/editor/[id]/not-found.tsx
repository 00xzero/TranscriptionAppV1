import { ErrorFallback } from '@/components/ErrorFallback'

export default function TranscriptNotFound() {
  return (
    <ErrorFallback
      eyebrow="404"
      title="Transcript not found"
      description="This transcript doesn't exist or isn't available to your account."
      primary={{ kind: 'link', label: 'View transcripts', href: '/transcripts' }}
      secondary={{ kind: 'link', label: 'Go home', href: '/' }}
    />
  )
}
