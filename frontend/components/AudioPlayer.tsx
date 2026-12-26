'use client'

import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState, useImperativeHandle } from 'react'
import { PLAYBACK_RATES } from '@/contracts/preferences'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { formatClockTime } from '@/lib/utils'
import { useScrubGesture, type ScrubEndHandler } from '@/lib/audio/useScrubGesture'
import { isSafariBrowser } from '@/lib/recording/safariPrewarm'

/**
 * Native HTMLAudioElement-backed player.
 * Set `audioEngineOnly` when an external visualization (Waveform.tsx) owns
 * the visible scrubber — only the <audio> element is rendered, no UI state.
 */
const TIMEUPDATE_QUANTIZE_MS = 100
const SAFARI_WEBM_PRIME_TIME_SECONDS = 0.001

function isLikelyWebmSource(src: string): boolean {
  try {
    const pathname = new URL(src, typeof window === 'undefined' ? 'http://localhost' : window.location.href).pathname
    return decodeURIComponent(pathname).toLowerCase().endsWith('.webm')
  } catch {
    return src.split('?')[0]?.toLowerCase().endsWith('.webm') ?? false
  }
}

function shouldPrimeSafariWebmPlayback(src: string): boolean {
  if (typeof navigator === 'undefined') return false
  return isLikelyWebmSource(src) && isSafariBrowser(navigator.userAgent, navigator.vendor)
}

export interface AudioPlayerProps {
  /** URL of the audio file */
  src: string
  /** Called when audio is ready to play */
  onReady?: () => void
  /** Called on error loading audio */
  onError?: (error: string) => void
  /** Called on play state change */
  onPlayingChange?: (playing: boolean) => void
  /** Called on time update (current time in seconds) */
  onTimeUpdate?: (currentTime: number) => void
  /** Called when a finite duration is resolved from metadata, seekable ranges, or durationHint */
  onDurationChange?: (duration: number) => void
  /** Called when seek operation completes */
  onSeeked?: (time: number) => void
  /** Initial playback rate */
  initialPlaybackRate?: number
  /** Known transcript duration when container metadata is missing or non-finite. */
  durationHint?: number | null
  /**
   * Prefer the hint when it is longer than browser metadata. Useful for
   * MediaRecorder WebM files whose initial finite metadata can under-report.
   */
  preferLargerDurationHint?: boolean
  /** Hide transport controls (when FloatingPlayerDeck is visible) */
  hideControls?: boolean
  /**
   * Render only the underlying <audio> element — no progress bar, no controls,
   * nothing focusable. Use when an external visualization (e.g. Waveform.tsx)
   * owns the visible scrubber and we just need the audio engine.
   */
  audioEngineOnly?: boolean
  /** Hold pointer seeking open before the drag threshold, without pausing. */
  onSeekStart?: () => void
  /** Close pointer seeking, including ordinary clicks and taps. */
  onSeekEnd?: ScrubEndHandler
  /** Called with the target time in seconds for a fallback slider keyboard seek. */
  onKeyboardSeek?: (seconds: number) => void
  /** Called when the user starts dragging the progress bar */
  onDragStart?: () => void
  /** Called when the user ends dragging the progress bar */
  onDragEnd?: ScrubEndHandler
  /** Disable the fallback scrubber when its enclosing waveform is hidden. */
  interactive?: boolean
  /** Called with the immediate preview time while scrubbing */
  onScrubPreview?: (currentTime: number) => void
  /** Called with the immediate preview fraction while scrubbing */
  onScrubPreviewFraction?: (fraction: number) => void
}

export interface AudioPlayerRef {
  play: () => void
  pause: () => void
  reload: () => void
  togglePlay: () => void
  seekToMs: (ms: number) => void
  beginScrub: () => void
  scrubToFraction: (fraction: number) => void
  seekToFraction: (fraction: number) => void
  scrubToMs: (ms: number) => void
  endScrub: () => void
  seekRelative: (seconds: number) => void
  setPlaybackRate: (rate: number) => void
  getCurrentTime: () => number
  getDuration: () => number
  isPlaying: () => boolean
  isReady: () => boolean
  /** Get the underlying audio element for session recovery */
  getAudioElement: () => HTMLAudioElement | null
}

const AudioPlayer = forwardRef<AudioPlayerRef, AudioPlayerProps>(function AudioPlayer({
  src,
  onReady,
  onError,
  onPlayingChange,
  onTimeUpdate,
  onDurationChange,
  onSeeked,
  initialPlaybackRate = 1.0,
  durationHint,
  preferLargerDurationHint = false,
  hideControls = false,
  audioEngineOnly = false,
  onSeekStart,
  onSeekEnd,
  onKeyboardSeek,
  onDragStart,
  onDragEnd,
  interactive = true,
  onScrubPreview,
  onScrubPreviewFraction,
}: AudioPlayerProps, ref) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackRate, setPlaybackRateState] = useState(initialPlaybackRate)
  const readyRef = useRef(false)
  const pendingSeekRef = useRef<number | null>(null)
  const wasPlayingBeforeDragRef = useRef(false)
  const pointerSeekActiveRef = useRef(false)
  const isScrubbingRef = useRef(false)
  const rafRef = useRef<number | null>(null)
  const latestScrubTimeRef = useRef(0)
  const pendingScrubFractionRef = useRef<number | null>(null)
  const lastEmittedTimeRef = useRef(-Infinity)
  const lastEmittedDurationRef = useRef(0)
  const didPrimeSafariWebmRef = useRef(false)
  const [previewFraction, setPreviewFraction] = useState<number | null>(null)

  const clampFraction = useCallback((nextFraction: number) => {
    if (!Number.isFinite(nextFraction)) return 0
    return Math.max(0, Math.min(nextFraction, 1))
  }, [])

  const cancelPendingScrubFrame = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [])

  const clampTime = useCallback((nextTime: number, maxDuration = duration) => {
    const maxTime = Number.isFinite(maxDuration) ? maxDuration : 0
    return Math.max(0, Math.min(nextTime, maxTime))
  }, [duration])

  const clearPendingScrubFraction = useCallback(() => {
    pendingScrubFractionRef.current = null
    setPreviewFraction(null)
  }, [])

  const resolveDuration = useCallback((audio: HTMLAudioElement) => {
    const mediaDurations: number[] = []
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      mediaDurations.push(audio.duration)
    }
    if (audio.seekable.length > 0) {
      const seekableEnd = audio.seekable.end(audio.seekable.length - 1)
      if (Number.isFinite(seekableEnd) && seekableEnd > 0) {
        mediaDurations.push(seekableEnd)
      }
    }
    const mediaDuration = mediaDurations.length > 0 ? Math.max(...mediaDurations) : 0
    const hasDurationHint = durationHint != null && Number.isFinite(durationHint) && durationHint > 0
    if (preferLargerDurationHint && hasDurationHint) {
      return Math.max(mediaDuration, durationHint)
    }
    if (mediaDuration > 0) {
      return mediaDuration
    }
    if (durationHint != null && Number.isFinite(durationHint) && durationHint > 0) {
      return durationHint
    }
    return 0
  }, [durationHint, preferLargerDurationHint])

  const getResolvedDuration = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return duration
    return resolveDuration(audio)
  }, [duration, resolveDuration])

  const primeSafariWebmPlayback = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return
    if (didPrimeSafariWebmRef.current) return
    if (!shouldPrimeSafariWebmPlayback(src)) return

    didPrimeSafariWebmRef.current = true
    if (audio.currentTime > 0) return

    try {
      const resolvedDuration = resolveDuration(audio)
      if (resolvedDuration > 0 && resolvedDuration <= SAFARI_WEBM_PRIME_TIME_SECONDS) return
      audio.currentTime = SAFARI_WEBM_PRIME_TIME_SECONDS
    } catch (err) {
      console.warn('[AudioPlayer] Safari WebM playback prime failed:', err)
    }
  }, [resolveDuration, src])

  const commitDuration = useCallback((resolvedDuration: number) => {
    if (!Number.isFinite(resolvedDuration) || resolvedDuration <= 0) {
      return false
    }

    setDuration(resolvedDuration)
    if (Math.abs(resolvedDuration - lastEmittedDurationRef.current) > 0.001) {
      lastEmittedDurationRef.current = resolvedDuration
      onDurationChange?.(resolvedDuration)
    }
    return true
  }, [onDurationChange])

  const queuePendingScrubFraction = useCallback((nextFraction: number) => {
    const clamped = clampFraction(nextFraction)
    pendingScrubFractionRef.current = clamped
    pendingSeekRef.current = null
    latestScrubTimeRef.current = 0
    setPreviewFraction(clamped)
    onScrubPreviewFraction?.(clamped)
  }, [clampFraction, onScrubPreviewFraction])

  const flushScrubSeek = useCallback(() => {
    cancelPendingScrubFrame()
    const audio = audioRef.current
    if (!audio) return
    const clamped = clampTime(latestScrubTimeRef.current, resolveDuration(audio))
    latestScrubTimeRef.current = clamped
    audio.currentTime = clamped
    setCurrentTime(clamped)
  }, [cancelPendingScrubFrame, clampTime, resolveDuration])

  const beginScrub = useCallback(() => {
    isScrubbingRef.current = true
  }, [])

  const scrubToTime = useCallback((nextTime: number, maxDuration = duration) => {
    const audio = audioRef.current
    if (!audio) return
    const clamped = clampTime(nextTime, maxDuration)
    clearPendingScrubFraction()
    latestScrubTimeRef.current = clamped
    setCurrentTime(clamped)
    if (maxDuration > 0) {
      onScrubPreviewFraction?.(clamped / maxDuration)
    }
    onScrubPreview?.(clamped)
    cancelPendingScrubFrame()
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      const latest = clampTime(latestScrubTimeRef.current, maxDuration)
      latestScrubTimeRef.current = latest
      if (audioRef.current) {
        audioRef.current.currentTime = latest
      }
    })
  }, [cancelPendingScrubFrame, clampTime, clearPendingScrubFraction, duration, onScrubPreview, onScrubPreviewFraction])

  const scrubToFraction = useCallback((fraction: number, resolvedDuration?: number) => {
    const audio = audioRef.current
    const clampedFraction = clampFraction(fraction)
    const nextDuration = resolvedDuration
      ?? (audio ? resolveDuration(audio) : duration)

    if (nextDuration > 0) {
      scrubToTime(clampedFraction * nextDuration, nextDuration)
      return
    }

    queuePendingScrubFraction(clampedFraction)
  }, [clampFraction, duration, queuePendingScrubFraction, resolveDuration, scrubToTime])

  const endScrub = useCallback(() => {
    flushScrubSeek()
    isScrubbingRef.current = false
  }, [flushScrubSeek])

  const seekToFraction = useCallback((fraction: number, onTarget?: (seconds: number) => void) => {
    const audio = audioRef.current
    if (!audio) return
    const resolvedDuration = resolveDuration(audio)
    pendingSeekRef.current = null
    if (resolvedDuration <= 0) {
      queuePendingScrubFraction(fraction)
      return
    }
    clearPendingScrubFraction()
    const nextTime = clampFraction(fraction) * resolvedDuration
    onTarget?.(nextTime)
    latestScrubTimeRef.current = nextTime
    audio.currentTime = nextTime
    setCurrentTime(nextTime)
    if (pointerSeekActiveRef.current) onScrubPreview?.(nextTime)
    else onTimeUpdate?.(nextTime)
  }, [onScrubPreview, resolveDuration, queuePendingScrubFraction, clearPendingScrubFraction, clampFraction, onTimeUpdate])

  const resetSource = useCallback(() => {
    readyRef.current = false
    setReady(false)
    setCurrentTime(0)
    setDuration(0)
    lastEmittedDurationRef.current = 0
    didPrimeSafariWebmRef.current = false
    pendingSeekRef.current = null
    latestScrubTimeRef.current = 0
    lastEmittedTimeRef.current = -Infinity
    clearPendingScrubFraction()
    isScrubbingRef.current = false
    cancelPendingScrubFrame()
    wasPlayingBeforeDragRef.current = false
  }, [cancelPendingScrubFrame, clearPendingScrubFraction])

  // Expose imperative methods
  useImperativeHandle(ref, () => ({
    play: () => audioRef.current?.play(),
    pause: () => audioRef.current?.pause(),
    reload: () => {
      resetSource()
      audioRef.current?.load()
    },
    togglePlay: () => {
      const audio = audioRef.current
      if (!audio) return
      if (audio.paused) {
        void audio.play().catch(() => {
          setPlaying(false)
          onPlayingChange?.(false)
        })
      } else {
        audio.pause()
      }
    },
    seekToMs: (ms: number) => {
      const audio = audioRef.current
      if (!audio) return
      if (!readyRef.current) {
        pendingSeekRef.current = ms
        return
      }
      const resolvedDuration = getResolvedDuration()
      const clampedSec = Math.max(
        0,
        Math.min(ms / 1000, resolvedDuration > 0 ? resolvedDuration : Infinity)
      )
      audio.currentTime = clampedSec
    },
    beginScrub,
    seekToFraction,
    scrubToFraction: (fraction: number) => {
      scrubToFraction(fraction)
    },
    scrubToMs: (ms: number) => {
      scrubToTime(ms / 1000)
    },
    endScrub,
    seekRelative: (seconds: number) => {
      const audio = audioRef.current
      if (!audio) return
      const resolvedDuration = getResolvedDuration()
      const newTime = Math.max(
        0,
        Math.min(audio.currentTime + seconds, resolvedDuration > 0 ? resolvedDuration : Infinity)
      )
      audio.currentTime = newTime
    },
    setPlaybackRate: (rate: number) => {
      if (audioRef.current) {
        audioRef.current.playbackRate = rate
        setPlaybackRateState(rate)
      }
    },
    getCurrentTime: () => audioRef.current?.currentTime || 0,
    getDuration: getResolvedDuration,
    isPlaying: () => !audioRef.current?.paused,
    isReady: () => readyRef.current,
    getAudioElement: () => audioRef.current,
  }), [onPlayingChange, beginScrub, endScrub, getResolvedDuration, seekToFraction, scrubToFraction, scrubToTime, resetSource])

  // Audio event handlers
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    const handleLoadedMetadata = () => {
      const resolvedDuration = resolveDuration(audio)
      commitDuration(resolvedDuration)
      const pendingFraction = pendingScrubFractionRef.current
      if (pendingFraction !== null && resolvedDuration > 0) {
        scrubToFraction(pendingFraction, resolvedDuration)
      }
    }

    const handleReady = () => {
      if (!readyRef.current) {
        readyRef.current = true
        setReady(true)
        audio.playbackRate = playbackRate
        primeSafariWebmPlayback()
        onReady?.()
        // Process pending seek if any
        if (pendingSeekRef.current !== null) {
          const seekMs = pendingSeekRef.current
          pendingSeekRef.current = null
          audio.currentTime = Math.max(0, seekMs / 1000)
        }
      }
    }

    const handleDurationChange = () => {
      const resolvedDuration = resolveDuration(audio)
      commitDuration(resolvedDuration)
    }

    const handleTimeUpdate = () => {
      if (isScrubbingRef.current) return
      const t = audio.currentTime
      // Quantize to ~10Hz so we don't re-render on sub-100ms ticks.
      if (Math.abs(t - lastEmittedTimeRef.current) * 1000 < TIMEUPDATE_QUANTIZE_MS) return
      lastEmittedTimeRef.current = t
      if (!audioEngineOnly) setCurrentTime(t)
      onTimeUpdate?.(t)
    }

    const handlePlay = () => {
      setPlaying(true)
      onPlayingChange?.(true)
    }

    const handlePause = () => {
      setPlaying(false)
      onPlayingChange?.(false)
    }

    const handleSeeked = () => {
      onSeeked?.(audio.currentTime)
    }

    const handleError = () => {
      const errorMsg = audio.error?.message || 'Failed to load audio'
      onError?.(errorMsg)
    }

    audio.addEventListener('loadedmetadata', handleLoadedMetadata)
    audio.addEventListener('durationchange', handleDurationChange)
    audio.addEventListener('canplay', handleReady)
    audio.addEventListener('canplaythrough', handleReady)
    audio.addEventListener('timeupdate', handleTimeUpdate)
    audio.addEventListener('play', handlePlay)
    audio.addEventListener('pause', handlePause)
    audio.addEventListener('seeked', handleSeeked)
    audio.addEventListener('error', handleError)

    return () => {
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata)
      audio.removeEventListener('durationchange', handleDurationChange)
      audio.removeEventListener('canplay', handleReady)
      audio.removeEventListener('canplaythrough', handleReady)
      audio.removeEventListener('timeupdate', handleTimeUpdate)
      audio.removeEventListener('play', handlePlay)
      audio.removeEventListener('pause', handlePause)
      audio.removeEventListener('seeked', handleSeeked)
      audio.removeEventListener('error', handleError)
    }
  }, [audioEngineOnly, onReady, onError, onPlayingChange, onTimeUpdate, onSeeked, playbackRate, resolveDuration, scrubToFraction, commitDuration, primeSafariWebmPlayback])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    const resolvedDuration = resolveDuration(audio)
    if (resolvedDuration <= 0) return

    commitDuration(resolvedDuration)
    const pendingFraction = pendingScrubFractionRef.current
    if (pendingFraction !== null) {
      scrubToFraction(pendingFraction, resolvedDuration)
    }
  }, [durationHint, resolveDuration, scrubToFraction, commitDuration])

  const startPointerSeek = useCallback(() => {
    pointerSeekActiveRef.current = true
    onSeekStart?.()
  }, [onSeekStart])

  const finishPointerSeek = useCallback<ScrubEndHandler>((fraction, reason) => {
    pointerSeekActiveRef.current = false
    onSeekEnd?.(fraction, reason)
  }, [onSeekEnd])

  const startFallbackScrub = useCallback(() => {
    const audio = audioRef.current
    wasPlayingBeforeDragRef.current = !!audio && !audio.paused
    if (wasPlayingBeforeDragRef.current) audio?.pause()
    beginScrub()
    onDragStart?.()
  }, [beginScrub, onDragStart])

  const finishFallbackScrub = useCallback<ScrubEndHandler>((fraction, reason) => {
    const resume = wasPlayingBeforeDragRef.current && reason !== 'teardown'
    wasPlayingBeforeDragRef.current = false
    endScrub()
    onDragEnd?.(fraction, reason)
    if (resume) audioRef.current?.play()
  }, [endScrub, onDragEnd])

  const scrub = useScrubGesture({
    duration, fraction: previewFraction ?? (duration > 0 ? currentTime / duration : 0),
    sourceKey: src, interactive: interactive && !audioEngineOnly,
    onSeek: (fraction) => seekToFraction(fraction, pointerSeekActiveRef.current ? undefined : onKeyboardSeek),
    onSeekStart: startPointerSeek, onSeekEnd: finishPointerSeek, onScrub: scrubToFraction,
    onScrubStart: startFallbackScrub, onScrubEnd: finishFallbackScrub,
  })
  const isDragging = scrub.isDragging

  // A visualization swap retains the audio engine and its readiness cycle.
  // Refresh the fallback display from live audio when that UI returns.
  useLayoutEffect(() => {
    if (!audioEngineOnly && audioRef.current) setCurrentTime(audioRef.current.currentTime)
  }, [audioEngineOnly])

  // A source change and an explicit reload both start a new readiness cycle.
  useEffect(() => {
    resetSource()
  }, [resetSource, src])

  useEffect(() => () => {
    cancelPendingScrubFrame()
  }, [cancelPendingScrubFrame])

  const progress = previewFraction !== null
    ? previewFraction * 100
    : duration > 0 ? (currentTime / duration) * 100 : 0

  return (
    <>
      {/* Keep this node in the same position when waveform peaks arrive. */}
      <audio ref={audioRef} src={src} preload="metadata" />
      {!audioEngineOnly && (
        <div className="space-y-3">
          {/* Progress bar container */}
          <div
            className="relative h-12 bg-ink/10 dark:bg-paper/10 rounded-sm cursor-pointer select-none outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-trust-blue data-[scrub-pointer-focus=true]:focus-visible:outline-none"
            {...scrub.sliderProps}
            aria-valuenow={scrub.sliderProps['aria-valuenow']}
            style={{ touchAction: 'pan-y pinch-zoom' }}
            role="slider"
            aria-label="Audio progress"
            title="Audio progress"
          >
            {/* Background track */}
            <div className="absolute inset-0 bg-ink/5 dark:bg-paper/5 rounded-sm" />

            {/* Progress fill */}
            <div
              className={`absolute inset-y-0 left-0 bg-trust-blue rounded-l ${isDragging ? 'transition-none' : 'transition-all duration-75'}`}
              style={{ width: `${progress}%` }}
            />

            {/* Scrubber handle */}
            <div
              className={`absolute top-1/2 -translate-y-1/2 w-3 h-3 bg-paper dark:bg-ink rounded-full shadow-lg ${isDragging ? 'transition-none' : 'transition-all duration-75'}`}
              style={{ left: `calc(${progress}% - 6px)` }}
            />
          </div>

          {/* Time display */}
          <div className="flex items-center justify-between text-sm text-muted font-mono">
            <span>{formatClockTime(currentTime, 'never')}</span>
            <span>{formatClockTime(duration, 'never')}</span>
          </div>

          {/* Controls — hidden when FloatingPlayerDeck is active */}
          {!hideControls && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!ready}
                onClick={() => audioRef.current && (audioRef.current.paused ? audioRef.current.play() : audioRef.current.pause())}
                title={playing ? 'Pause' : 'Play'}
              >
                {playing ? 'Pause' : 'Play'}
              </Button>
              <button
                type="button"
                className="px-3 py-1.5 rounded-sm bg-surface-alt hover:bg-ink/10 dark:hover:bg-paper/10 transition-colors"
                onClick={() => {
                  if (audioRef.current) {
                    audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 2)
                  }
                }}
                title="Rewind 2 seconds"
              >
                -2s
              </button>
              <button
                type="button"
                className="px-3 py-1.5 rounded-sm bg-surface-alt hover:bg-ink/10 dark:hover:bg-paper/10 transition-colors"
                onClick={() => {
                  if (audioRef.current && duration) {
                    audioRef.current.currentTime = Math.min(duration, audioRef.current.currentTime + 2)
                  }
                }}
                title="Forward 2 seconds"
              >
                +2s
              </button>
              <div className="ml-2 flex items-center gap-1">
                <Label className="text-sm text-muted">Rate</Label>
                <Select
                  value={String(playbackRate)}
                  onValueChange={(v) => {
                    const rate = parseFloat(v)
                    if (audioRef.current) {
                      audioRef.current.playbackRate = rate
                    }
                    setPlaybackRateState(rate)
                  }}
                >
                  <SelectTrigger className="h-auto w-auto border border-border rounded-sm px-2 py-1 text-sm bg-surface" aria-label="Playback rate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PLAYBACK_RATES.map(r => (
                      <SelectItem key={r} value={String(r)}>{r.toFixed(2)}x</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  )
})

export default AudioPlayer
