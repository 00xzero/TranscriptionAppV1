'use client'

import { RotateCw } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Button } from '@/components/ui/button'
import { PLAYBACK_RATES } from '@/contracts/preferences'
import { cn, formatClockTime } from '@/lib/utils'

interface FloatingPlayerDeckProps {
  currentTime: number
  duration: number
  playing: boolean
  /** Without audio, Play becomes a retry arrow, which spins during a retry. */
  audioState?: 'available' | 'failed' | 'retrying'
  playbackRate: number
  onTogglePlay: () => void
  onSeekRelative: (sec: number) => void
  onRateChange: (rate: number) => void
}

function formatRate(rate: number): string {
  if (!isFinite(rate) || isNaN(rate)) return '1'
  return Number(rate.toFixed(2)).toString()
}

const SEEK_BUTTON = 'p-1.5 rounded-full enabled:hover:bg-ink/10 dark:enabled:hover:bg-paper/10 transition-colors text-ink dark:text-paper disabled:cursor-not-allowed disabled:opacity-30'


export default function FloatingPlayerDeck({
  currentTime,
  duration,
  playing,
  audioState = 'available',
  playbackRate,
  onTogglePlay,
  onSeekRelative,
  onRateChange,
}: FloatingPlayerDeckProps) {
  const available = audioState === 'available'
  const playLabel = audioState === 'failed' ? "Couldn't load the audio. Retry and play"
    : `${playing ? 'Pause' : 'Play'}${audioState === 'retrying' ? ' (loading the audio)' : ''}`
  const nextRate = () => {
    const currentIdx = PLAYBACK_RATES.findIndex((rate) => rate === playbackRate)
    const nextIdx = currentIdx === -1 ? 2 : (currentIdx + 1) % PLAYBACK_RATES.length
    onRateChange(PLAYBACK_RATES[nextIdx])
  }

  return (
    <div className="absolute bottom-6 left-1/2 z-50 w-[min(600px,calc(100%-2rem))] -translate-x-1/2 rounded-2xl border border-border bg-panel/45 px-5 py-3 shadow-float backdrop-blur-md">
      <div className="flex items-center justify-between">
        {/* Left: Time display */}
        <div className="font-mono text-xs select-none min-w-[80px]">
          <span className="text-trust-blue">{formatClockTime(currentTime, 'always')}</span>
          <span className="text-muted dark:text-paper/40"> / {formatClockTime(duration, 'always')}</span>
        </div>

        {/* Center: Transport controls */}
        <div className="flex items-center gap-3">
          {/* Rewind -5s */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => onSeekRelative(-5)}
                disabled={!available}
                className={SEEK_BUTTON}
                aria-label="Rewind 5 seconds"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="19,20 9,12 19,4" />
                  <line x1="5" y1="19" x2="5" y2="5" />
                </svg>
              </button>
            </TooltipTrigger>
            <TooltipContent>Rewind 5 seconds</TooltipContent>
          </Tooltip>

          {/* Play / Pause */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="primary"
                size="icon"
                onClick={onTogglePlay}
                className="rounded-full"
                // Stays pressable during a retry: some browsers load the audio
                // only once Play is pressed again.
                aria-label={playLabel}
              >
                {!available ? (
                  <RotateCw aria-hidden="true" strokeWidth={2.75} className={cn('h-[18px] w-[18px]', audioState === 'retrying' && 'animate-spin')} />
                ) : playing ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="4" width="4" height="16" rx="1" />
                    <rect x="14" y="4" width="4" height="16" rx="1" />
                  </svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                    <polygon points="8,5 20,12 8,19" />
                  </svg>
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{playLabel}</TooltipContent>
          </Tooltip>

          {/* Forward +5s */}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => onSeekRelative(5)}
                disabled={!available}
                className={SEEK_BUTTON}
                aria-label="Forward 5 seconds"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="5,4 15,12 5,20" />
                  <line x1="19" y1="5" x2="19" y2="19" />
                </svg>
              </button>
            </TooltipTrigger>
            <TooltipContent>Forward 5 seconds</TooltipContent>
          </Tooltip>
        </div>

        {/* Right: Playback rate */}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={nextRate}
              className="font-mono text-xs px-2.5 py-1 rounded-lg bg-ink/5 dark:bg-paper/5 hover:bg-ink/10 dark:hover:bg-paper/10 text-ink dark:text-paper transition-colors min-w-[60px] text-center"
              aria-label="Change playback rate"
            >
              {formatRate(playbackRate)}x
            </button>
          </TooltipTrigger>
          <TooltipContent>Change playback rate</TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}
