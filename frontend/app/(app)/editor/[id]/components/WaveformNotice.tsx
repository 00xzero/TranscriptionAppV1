import { useState } from 'react'
import { RotateCw } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { LoadingStatus } from '@/components/ui/loading-status'
import type { WaveformStatus } from '@/contracts/db'
import { cn } from '@/lib/utils'
import type { WaveformProblem } from '../hooks/useEditorData'

const PROBLEM_TEXT: Record<WaveformProblem, string> = {
  failed: "Couldn't make the waveform",
  unloaded: "Couldn't load the waveform",
  late: 'The waveform is taking longer than usual',
}
const WORKING_TEXT: Partial<Record<WaveformStatus, string>> = {
  pending: 'Making the waveform…',
  processing: 'Making the waveform…',
  ready: 'Loading the waveform…',
}

/**
 * Above the right end of the plain audio bar while there is no waveform: a
 * retry arrow that spins while one is being made or loaded and turns red when
 * it couldn't be. The words are in its tooltip, and read out to screen readers.
 * It stays the same button throughout, so pressing it keeps the keyboard's
 * place.
 */
export default function WaveformNotice({ status, problem, onRetry }: {
  status: WaveformStatus
  problem: WaveformProblem | null
  onRetry: () => void
}) {
  // Most waveforms are ready and load at once: the arrow waits a moment then.
  const [appearLate] = useState(status === 'ready')
  const text = problem ? PROBLEM_TEXT[problem] : WORKING_TEXT[status]
  if (!text) return null
  const making = !problem
  return (
    <div className={cn('absolute right-0 bottom-full mb-1', appearLate && 'animate-[fadeIn_150ms_ease-out_500ms_backwards]')}>
      <LoadingStatus message={text} />
      <IconButton
        label={problem ? `${text}. Try again` : text}
        ariaLabel="Retry waveform"
        aria-disabled={making}
        onClick={making ? undefined : onRetry}
        className={cn(
          'h-9 w-9 rounded-full',
          making && 'text-accent aria-disabled:cursor-default aria-disabled:opacity-100 hover:text-accent',
          problem && problem !== 'late' && 'text-destructive hover:text-destructive',
        )}
        icon={<RotateCw aria-hidden="true" strokeWidth={2.75} className={cn('h-5 w-5', making && 'animate-spin')} />}
      />
    </div>
  )
}
