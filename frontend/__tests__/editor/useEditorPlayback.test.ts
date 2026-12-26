import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useEditorPlayback } from '../../app/(app)/editor/[id]/hooks/useEditorPlayback'

import { toast } from '@/components/ui/toaster'

vi.mock('@/components/ui/toaster', () => ({ toast: vi.fn() }))

function createPlayer(overrides: Partial<Record<string, Mock>> = {}) {
  return {
    togglePlay: vi.fn(),
    seekRelative: vi.fn(),
    setPlaybackRate: vi.fn(),
    seekToMs: vi.fn(),
    seekToFraction: vi.fn(),
    getCurrentTime: vi.fn(() => 12),
    getDuration: vi.fn(() => 60),
    isReady: vi.fn(() => true),
    isPlaying: vi.fn(() => false),
    pause: vi.fn(),
    play: vi.fn(),
    reload: vi.fn(),
    beginScrub: vi.fn(),
    scrubToFraction: vi.fn(),
    endScrub: vi.fn(),
    getAudioElement: vi.fn(() => null),
    ...overrides,
  }
}

function setup(overrides?: Partial<Parameters<typeof useEditorPlayback>[0]>) {
  const setAudioSrc = vi.fn()
  const retryAudio = vi.fn()
  const onAudioTick = vi.fn(() => undefined)
  const startSeek = vi.fn()
  const previewSeek = vi.fn(() => undefined)
  const commitSeek = vi.fn(() => undefined)
  const onWordSeek = vi.fn()
  const onSegmentSeek = vi.fn()
  const setWaveformCollapsed = vi.fn()
  const shouldCollapseWaveform = vi.fn(() => true)

  const props = {
    transcriptId: 'p1',
    audioSrc: 'audio.mp3',
    setAudioSrc,
    retryAudio,
    onAudioTick,
    startSeek,
    previewSeek,
    commitSeek,
    onWordSeek,
    onSegmentSeek,
    setWaveformCollapsed,
    shouldCollapseWaveform,
    startingRate: 1 as number | null,
    ...overrides,
  }

  const hook = renderHook((currentProps) => useEditorPlayback(currentProps), {
    initialProps: props,
  })

  return {
    ...hook,
    props,
    retryAudio,
    onAudioTick,
    startSeek,
    previewSeek,
    commitSeek,
    onWordSeek,
    onSegmentSeek,
    setWaveformCollapsed,
    shouldCollapseWaveform,
  }
}

describe('the speed a transcript opens at', () => {
  it('is the one chosen in Settings, even when that is known only after the player', () => {
    expect(setup({ startingRate: 1.5 }).result.current.playbackRate).toBe(1.5)

    const { result, rerender, props } = setup({ startingRate: null })
    const player = createPlayer()
    act(() => result.current.handleAudioPlayerRef(player as never))
    rerender({ ...props, startingRate: 1.25 })
    expect(result.current.playbackRate).toBe(1.25)
    expect(player.setPlaybackRate).toHaveBeenCalledWith(1.25)
  })

  it('never replaces a speed already in use', () => {
    const open = setup({ startingRate: 1.5 })
    open.rerender({ ...open.props, startingRate: 2 })
    expect(open.result.current.playbackRate).toBe(1.5)

    const picked = setup({ startingRate: null })
    act(() => picked.result.current.onRateChange(0.75))
    picked.rerender({ ...picked.props, startingRate: 2 })
    expect(picked.result.current.playbackRate).toBe(0.75)
  })
})

describe('useEditorPlayback', () => {
  it('commits the current player position after mini scrub ends', () => {
    const { result, commitSeek, setWaveformCollapsed, shouldCollapseWaveform } = setup()
    const player = createPlayer()

    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleMiniScrubStart()
      result.current.handleMiniScrubEnd()
    })

    expect(player.endScrub).toHaveBeenCalledTimes(1)
    expect(shouldCollapseWaveform).toHaveBeenCalledTimes(1)
    expect(commitSeek).toHaveBeenCalledWith(12000)
    expect(setWaveformCollapsed).toHaveBeenCalledWith(true)
  })

  it('commits the current player position after player drag ends', () => {
    const { result, commitSeek, setWaveformCollapsed, shouldCollapseWaveform, startSeek } = setup()
    const player = createPlayer()

    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handlePlayerDragStart()
    })

    expect(result.current.expandedPlayerScrubbing).toBe(true)

    act(() => {
      result.current.handlePlayerDragEnd()
    })

    expect(startSeek).toHaveBeenCalledTimes(1)
    expect(shouldCollapseWaveform).toHaveBeenCalledTimes(1)
    expect(commitSeek).toHaveBeenCalledWith(12000)
    expect(setWaveformCollapsed).toHaveBeenCalledWith(true)
    expect(result.current.expandedPlayerScrubbing).toBe(false)
  })

  it('keeps the expanded player pinned while the expanded waveform is being scrubbed', () => {
    const { result } = setup()
    const player = createPlayer()

    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleExpandedScrubStart()
    })

    expect(result.current.expandedPlayerScrubbing).toBe(true)
    expect(player.beginScrub).toHaveBeenCalledTimes(1)

    act(() => {
      result.current.handleExpandedScrubEnd()
    })

    expect(result.current.expandedPlayerScrubbing).toBe(false)
  })

  it('does not pin the expanded player for mini-player scrubs', () => {
    const { result } = setup()
    const player = createPlayer()

    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleMiniScrubStart()
    })

    expect(result.current.expandedPlayerScrubbing).toBe(false)
  })

  it('ignores mini scrub gestures before the player is ready', () => {
    const { result, startSeek, commitSeek } = setup()

    act(() => {
      result.current.handleMiniScrubStart()
      result.current.handleMiniScrubEnd()
    })

    expect(startSeek).not.toHaveBeenCalled()
    expect(commitSeek).not.toHaveBeenCalled()
  })

  it('closes teardown with the retained preview even if the player ref has gone', () => {
    const { result, commitSeek } = setup()
    const player = createPlayer({ isPlaying: vi.fn(() => true) })
    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleExpandedScrubStart()
      result.current.handleMiniScrub(0.75)
      result.current.handleAudioPlayerRef(null)
      result.current.handleExpandedScrubEnd(0.75, 'teardown')
    })
    expect(player.endScrub).toHaveBeenCalledTimes(1)
    expect(player.play).not.toHaveBeenCalled()
    expect(commitSeek).toHaveBeenCalledWith(45000)
    expect(result.current.expandedPlayerScrubbing).toBe(false)
    act(() => result.current.handleExpandedScrubEnd(0.75, 'teardown'))
    expect(commitSeek).toHaveBeenCalledTimes(1)
  })

  it('closes a plain fractional seek immediately without beginning or pausing an audio scrub', () => {
    const { result, startSeek, commitSeek } = setup()
    const player = createPlayer({ isPlaying: vi.fn(() => true) })
    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleMiniSeek(0.5)
    })
    expect(player.seekToFraction).toHaveBeenCalledWith(0.5)
    expect(player.beginScrub).not.toHaveBeenCalled()
    expect(player.pause).not.toHaveBeenCalled()
    expect(startSeek).toHaveBeenCalledTimes(1)
    expect(commitSeek).toHaveBeenCalledWith(30000, { lockSeek: false })
  })

  it('retains the pointer seek through the press-to-drag threshold without committing or nesting seeking mode', () => {
    const { result, commitSeek, startSeek, previewSeek } = setup()
    let time = 12
    const player = createPlayer({
      getCurrentTime: vi.fn(() => time),
      isPlaying: vi.fn(() => true),
      seekToFraction: vi.fn((fraction: number) => { time = fraction * 60 }),
    })
    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleExpandedSeekStart()
      result.current.handleMiniSeek(0.5)
    })
    expect(result.current.expandedPlayerScrubbing).toBe(true)
    expect(commitSeek).not.toHaveBeenCalled()
    expect(previewSeek).toHaveBeenCalledWith(30000)
    expect(player.pause).not.toHaveBeenCalled()
    act(() => result.current.handleExpandedScrubStart())
    expect(startSeek).toHaveBeenCalledTimes(1)
    expect(player.pause).toHaveBeenCalledTimes(1)
    act(() => {
      result.current.handleExpandedScrubEnd(0.5, 'release')
      result.current.handleMiniSeekEnd(0.5, 'release')
    })
    expect(commitSeek).toHaveBeenCalledTimes(1)
    expect(result.current.expandedPlayerScrubbing).toBe(false)
    expect(player.play).toHaveBeenCalledTimes(1)
  })

  it('closes a plain pointer press without pausing, flushing a drag, or replaying audio', () => {
    const { result, commitSeek } = setup()
    const player = createPlayer({ isPlaying: vi.fn(() => true) })
    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleExpandedSeekStart()
      result.current.handleMiniSeek(0.5)
      result.current.handleMiniSeekEnd(0.5)
    })
    expect(commitSeek).toHaveBeenCalledWith(12000, { lockSeek: false })
    expect(player.pause).not.toHaveBeenCalled()
    expect(player.endScrub).not.toHaveBeenCalled()
    expect(player.play).not.toHaveBeenCalled()
    expect(result.current.expandedPlayerScrubbing).toBe(false)
  })

  it('updates the active segment before seeking when a word is clicked', () => {
    const { result, onWordSeek } = setup()
    const player = createPlayer()

    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleAudioReady()
      result.current.onWordClick('s2', 7500)
    })

    expect(onWordSeek).toHaveBeenCalledWith('s2')
    expect(player.seekToMs).toHaveBeenCalledWith(7500)
  })

  it('updates editor duration state when the player resolves a late duration hint', () => {
    const { result } = setup()
    const player = createPlayer({
      getCurrentTime: vi.fn(() => 12),
      getDuration: vi.fn(() => 48),
    })

    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleAudioDurationChange(48)
    })

    expect(result.current.audioDuration).toBe(48)
    expect(result.current.audioProgress).toBe(25)
  })

  it('moves the playback clock on seeks and, once moved, on time updates', () => {
    const { result } = setup()
    let seconds = 12
    const player = createPlayer({ getCurrentTime: vi.fn(() => seconds) })

    act(() => {
      result.current.handleAudioPlayerRef(player as any)
      result.current.handleAudioReady()
      // A time update before anything has played or seeked shows nothing.
      result.current.handleTimeUpdate(seconds)
    })
    expect(result.current.playbackClock.getMs()).toBeNull()

    act(() => result.current.handleSeeked())
    expect(result.current.playbackClock.getMs()).toBe(12000)

    seconds = 13.5
    act(() => result.current.handleTimeUpdate(seconds))
    expect(result.current.playbackClock.getMs()).toBe(13500)
  })
})


describe('playback during audio recovery', () => {
  const mediaError = { code: 4 } as MediaError
  const originalFetch = global.fetch
  beforeEach(() => { vi.useFakeTimers(); vi.mocked(toast).mockClear() })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); global.fetch = originalFetch })

  function playingSource() {
    const hook = setup()
    const audio = Object.assign(new EventTarget(), { currentTime: 42, paused: false, error: null as MediaError | null, play: vi.fn(async () => {}) })
    const player = createPlayer({
      getAudioElement: vi.fn(() => audio), getCurrentTime: vi.fn(() => audio.currentTime),
      togglePlay: vi.fn(() => { if (audio.paused) void audio.play() }),
      seekToMs: vi.fn((ms: number) => { audio.currentTime = ms / 1000 }),
    })
    act(() => {
      hook.result.current.handleAudioPlayerRef(player as any)
      hook.result.current.handlePlayingChange(true)
    })
    expect(hook.result.current.playbackClock.getMs()).toBe(42000)
    return { ...hook, audio, player }
  }

  it.each(['request', 'body'] as const)('times out a hung %s and ignores its late result after Retry', async (phase) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let resolveResponse!: (response: Response) => void
    let resolveBody!: (body: { url: string }) => void
    const lateUrl = { url: 'late.mp3' }
    const fetch = vi.fn<typeof global.fetch>()
      .mockImplementationOnce(() => phase === 'request'
        ? new Promise((resolve) => { resolveResponse = resolve })
        : Promise.resolve({ ok: true, json: () => new Promise((resolve) => { resolveBody = resolve }) } as Response))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ url: 'retry.mp3' }) } as Response)
    global.fetch = fetch
    const { result, audio, props } = playingSource()
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })

    await act(async () => { vi.advanceTimersByTime(14_999) })
    expect(toast).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(result.current.playing).toBe(false)
    expect(toast).toHaveBeenCalledTimes(1)
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledTimes(1)

    await act(async () => { vi.mocked(toast).mock.calls[0][0].action?.onClick() })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(props.setAudioSrc).toHaveBeenCalledWith('retry.mp3')

    await act(async () => {
      if (phase === 'request') resolveResponse({ ok: true, json: async () => lateUrl } as Response)
      else resolveBody(lateUrl)
    })
    expect(props.setAudioSrc).toHaveBeenCalledTimes(1)
  })

  it.each([50, 58])('restores the latest seek to %is after a failed-source refresh', async (seconds) => {
    let resolveFetch!: (response: Response) => void
    global.fetch = vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve }))
    const { result, audio } = playingSource()
    act(() => result.current.handleAudioReady())
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    act(() => result.current.onWordClick('s2', 50_000))
    await act(async () => {
      resolveFetch({ ok: true, json: async () => ({ url: 'fresh.mp3' }) } as Response)
    })
    act(() => {
      audio.error = null
      audio.currentTime = 0
      audio.dispatchEvent(new Event('loadstart'))
      if (seconds === 58) result.current.onSegmentClick('s3', 58_000)
      audio.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(audio.currentTime).toBe(seconds)
    expect(result.current.playbackClock.getMs()).toBe(seconds * 1000)
  })

  it.each(['±5 s', 'scrubber', 'keyboard'] as const)('restores a %s seek made while the audio is recovering', async (control) => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'fresh.mp3' }) } as Response))
    const { result, audio, player } = playingSource()
    act(() => result.current.handleAudioReady())
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    act(() => {
      if (control === '±5 s') {
        result.current.seekRelative(5)
      } else if (control === 'scrubber') {
        result.current.handleMiniScrubStart()
        result.current.handleMiniScrub(0.5)
        result.current.handleMiniScrubEnd()
      } else {
        result.current.handleMiniSeek(0.25)
      }
    })
    // The element is reloading, so its own time is not the held position.
    expect(player.seekRelative).not.toHaveBeenCalled()
    act(() => {
      audio.error = null
      audio.currentTime = 0
      audio.dispatchEvent(new Event('loadstart'))
      audio.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(audio.currentTime).toBe({ '±5 s': 47, scrubber: 30, keyboard: 15 }[control])
  })

  it('keeps an explicit seek to zero when audio fails before seeked updates the clock', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'fresh.mp3' }) } as Response))
    const { result, audio } = playingSource()
    act(() => {
      result.current.handleAudioReady()
      result.current.onWordClick('s1', 0)
    })
    expect(audio.currentTime).toBe(0)
    expect(result.current.playbackClock.getMs()).toBe(42_000)

    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    act(() => {
      audio.error = null
      audio.dispatchEvent(new Event('loadstart'))
      audio.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(audio.currentTime).toBe(0)
    expect(result.current.playbackClock.getMs()).toBe(0)
  })

  it('says when the file behind the link failed, through each retry, until it loads', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const [first, second] = [vi.fn(), vi.fn()]
    vi.mocked(toast).mockReturnValueOnce(first).mockReturnValueOnce(second)
    let answer!: (response: Response) => void
    const ok = { ok: true, json: async () => ({ url: 'fresh.mp3' }) } as Response
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve }))
    const { result, audio, player } = playingSource()
    expect(result.current.audioState).toBe('available')

    // The automatic attempt fails, and then the one a press asks for.
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    expect(result.current.audioState).toBe('failed')
    act(() => result.current.seekRelative(5))
    expect(player.seekRelative).not.toHaveBeenCalled()
    expect(first).not.toHaveBeenCalled()
    await act(async () => { result.current.togglePlay() })
    expect(result.current.audioState).toBe('retrying')
    expect(first).toHaveBeenCalledTimes(1)
    await act(async () => { answer({ ok: false, status: 503 } as Response) })
    expect(result.current.audioState).toBe('failed')
    expect(second).not.toHaveBeenCalled()

    await act(async () => { result.current.togglePlay() })
    expect(result.current.audioState).toBe('retrying')
    await act(async () => { answer(ok) })
    act(() => {
      audio.error = null
      audio.currentTime = 0
      audio.dispatchEvent(new Event('loadstart'))
      audio.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(result.current.audioState).toBe('available')
    // Each failure's message went when the next retry began.
    expect(toast).toHaveBeenCalledTimes(2)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(audio.currentTime).toBe(42)
    act(() => result.current.seekRelative(5))
    expect(player.seekRelative).toHaveBeenCalledWith(5)
  })

  it('a new link after a failed one is not audio until the file behind it loads', () => {
    const { result, props, rerender } = setup({ audioSrc: null, linkState: 'failed' })
    expect(result.current.audioState).toBe('failed')
    rerender({ ...props, audioSrc: 'first.mp3', linkState: 'available' })
    const audio = Object.assign(new EventTarget(), { error: null })
    act(() => {
      result.current.handleAudioPlayerRef(createPlayer({ getAudioElement: vi.fn(() => audio) }) as any)
      // The player's first length is only a hint.
      result.current.handleAudioDurationChange(60)
    })
    expect(result.current.audioState).toBe('retrying')
    act(() => { audio.dispatchEvent(new Event('loadedmetadata')) })
    expect(result.current.audioState).toBe('available')
  })

  it('uses the live position after an earlier seek has completed', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'fresh.mp3' }) } as Response))
    const { result, audio } = playingSource()
    act(() => {
      result.current.handleAudioReady()
      result.current.onWordClick('s1', 0)
      result.current.handleSeeked()
    })
    audio.currentTime = 12
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    act(() => {
      audio.error = null
      audio.currentTime = 0
      audio.dispatchEvent(new Event('loadstart'))
      audio.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(audio.currentTime).toBe(12)
  })

  it('plays the healthy source immediately while a proactive URL fetch is pending', async () => {
    let resolveFetch!: (response: Response) => void
    const fetch = vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve }))
    global.fetch = fetch as unknown as typeof global.fetch
    const { result, audio, props } = playingSource()
    audio.paused = true
    act(() => {
      result.current.handlePlayingChange(false)
      vi.setSystemTime(Date.now() + 51 * 60 * 1000)
    })
    await act(async () => { audio.dispatchEvent(new Event('stalled')) })
    expect(fetch).toHaveBeenCalledTimes(1)

    act(() => result.current.togglePlay())
    expect(audio.play).toHaveBeenCalledTimes(1)
    expect(props.setAudioSrc).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveFetch({ ok: true, json: async () => ({ url: 'fresh.mp3' }) } as Response)
    })
    expect(props.setAudioSrc).toHaveBeenCalledWith('fresh.mp3')
  })

  it('reloads the player when the signer returns the current URL', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'audio.mp3' }) })) as unknown as typeof fetch
    const { audio, player, props } = playingSource()
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    expect(player.reload).toHaveBeenCalledTimes(1)
    expect(props.setAudioSrc).not.toHaveBeenCalled()
  })

  it('holds the clock across reset frames and terminal failure', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'fresh.mp3' }) })) as unknown as typeof fetch
    const { result, audio, props } = playingSource()
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    expect(props.setAudioSrc).toHaveBeenCalledWith('fresh.mp3')
    act(() => {
      audio.error = null
      audio.currentTime = 0
      audio.dispatchEvent(new Event('loadstart'))
      result.current.handleTimeUpdate(0)
      result.current.handleSeeked()
      vi.advanceTimersByTime(32)
    })
    expect(result.current.playbackClock.getMs()).toBe(42000)
    act(() => { audio.error = mediaError; audio.dispatchEvent(new Event('error')) })
    expect(result.current.playing).toBe(false)
    expect(result.current.playbackClock.getMs()).toBe(42000)
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it('holds the clock during a successful proactive swap and resumes sampling after restoration', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'fresh.mp3' }) })) as unknown as typeof fetch
    const { result, audio } = playingSource()
    act(() => { vi.setSystemTime(Date.now() + 51 * 60 * 1000) })
    await act(async () => { audio.dispatchEvent(new Event('stalled')) })
    act(() => {
      audio.currentTime = 0
      audio.dispatchEvent(new Event('loadstart'))
      vi.advanceTimersByTime(32)
    })
    expect(result.current.playbackClock.getMs()).toBe(42000)
    act(() => { audio.dispatchEvent(new Event('loadeddata')) })
    expect(audio.currentTime).toBe(42)
    act(() => { audio.currentTime = 43; vi.advanceTimersByTime(32) })
    expect(result.current.playbackClock.getMs()).toBe(43000)
  })

  it('keeps the mini scrubber at the held position until the refreshed audio is ready', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'fresh.mp3' }) } as Response))
    const { result, audio, player } = playingSource()
    act(() => result.current.handleAudioReady())
    expect(result.current.audioProgress).toBe(70)

    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    act(() => {
      audio.error = null
      audio.currentTime = 0
      audio.dispatchEvent(new Event('loadstart'))
      player.getDuration.mockReturnValue(120)
      result.current.handleAudioDurationChange(120)
    })
    expect(result.current.audioCurrentTime).toBe(42)
    expect(result.current.audioProgress).toBe(70)

    act(() => {
      audio.dispatchEvent(new Event('loadedmetadata'))
      result.current.handleAudioReady()
    })
    expect(result.current.audioDuration).toBe(120)
    expect(result.current.audioProgress).toBe(35)
  })

  it('lets Play reach a stalled source after five seconds and restores a later load', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'fresh.mp3' }) }))
    global.fetch = fetch as unknown as typeof global.fetch
    const { result, audio } = playingSource()
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    act(() => {
      audio.dispatchEvent(new Event('abort'))
      audio.error = null
      audio.currentTime = 0
      audio.paused = true
      result.current.handlePlayingChange(false)
      audio.dispatchEvent(new Event('emptied'))
      audio.dispatchEvent(new Event('loadstart'))
    })
    act(() => {
      vi.advanceTimersByTime(4999)
      result.current.togglePlay()
    })
    expect(audio.play).not.toHaveBeenCalled()

    act(() => { vi.advanceTimersByTime(1); result.current.togglePlay() })
    expect(audio.play).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(toast).not.toHaveBeenCalled()
    expect(result.current.playbackClock.getMs()).toBe(42000)

    act(() => { audio.dispatchEvent(new Event('loadeddata')) })
    expect(audio.currentTime).toBe(42)
    expect(audio.play).toHaveBeenCalledTimes(1)
  })

  it.each(['fails', 'times out'] as const)('keeps playing when a healthy stale refresh %s', async (outcome) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    global.fetch = outcome === 'fails'
      ? vi.fn(async () => ({ ok: false, status: 503 } as Response))
      : vi.fn(() => new Promise<Response>(() => {}))
    const { result, audio } = playingSource()
    act(() => { vi.setSystemTime(Date.now() + 51 * 60 * 1000) })
    await act(async () => { audio.dispatchEvent(new Event('stalled')) })
    await act(async () => { vi.advanceTimersByTime(15_000) })
    await act(async () => { audio.dispatchEvent(new Event('stalled')) })
    expect(global.fetch).toHaveBeenCalledTimes(1)
    act(() => { audio.currentTime = 43; vi.advanceTimersByTime(32) })
    expect(result.current.playing).toBe(true)
    expect(result.current.playbackClock.getMs()).toBe(43000)
    expect(toast).not.toHaveBeenCalled()
  })

  /** Someone clicks a word and presses Play before there is any audio; then the player mounts. */
  function askedBeforeTheAudio(refused = false) {
    const hook = setup({ audioSrc: null })
    act(() => {
      hook.result.current.onWordClick('s2', 7_500)
      hook.result.current.togglePlay()
    })
    expect(hook.retryAudio).toHaveBeenCalledTimes(1)
    const audio = Object.assign(new EventTarget(), {
      currentTime: 0, paused: true, error: null as MediaError | null,
      // Like an element, it counts as playing from the call, while it still loads.
      play: vi.fn(async () => { if (refused) throw new Error('NotAllowedError'); audio.paused = false }),
    })
    const player = createPlayer({
      getAudioElement: vi.fn(() => audio), getCurrentTime: vi.fn(() => audio.currentTime),
      isPlaying: vi.fn(() => !audio.paused),
      togglePlay: vi.fn(() => { void audio.play().catch(() => hook.result.current.handlePlayingChange(false)) }),
      seekToMs: vi.fn((ms: number) => { audio.currentTime = ms / 1000 }),
    })
    const mount = () => {
      hook.rerender({ ...hook.props, audioSrc: 'first.mp3' })
      act(() => hook.result.current.handleAudioPlayerRef(player as any))
    }
    return { ...hook, audio, player, mount }
  }

  it('plays without waiting for the audio to be ready, and goes to the word clicked once it is', () => {
    const { result, audio, mount } = askedBeforeTheAudio()
    mount()
    expect(audio.play).toHaveBeenCalledTimes(1)
    act(() => result.current.handleAudioReady())
    expect(audio.currentTime).toBe(7.5)
    expect(audio.play).toHaveBeenCalledTimes(1)
  })

  it('moves a waiting seek with ±5 seconds, never below the start', () => {
    const { result, audio, player, mount } = askedBeforeTheAudio()
    act(() => { result.current.seekRelative(-5); result.current.seekRelative(-5) })
    mount()
    act(() => result.current.seekRelative(5))
    expect(player.seekRelative).not.toHaveBeenCalled()
    act(() => result.current.handleAudioReady())
    expect(audio.currentTime).toBe(5)
    act(() => result.current.seekRelative(5))
    expect(player.seekRelative).toHaveBeenCalledWith(5)
  })

  it('keeps ±5 seconds pressed on a waiting seek when the first source fails', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'fresh.mp3' }) } as Response))
    const { result, audio, mount } = askedBeforeTheAudio()
    await act(async () => mount())
    act(() => result.current.onSegmentClick('s1', 7_500))
    act(() => result.current.seekRelative(5))
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    await act(async () => {
      audio.error = null
      audio.dispatchEvent(new Event('loadstart'))
      audio.dispatchEvent(new Event('loadedmetadata'))
    })
    expect(audio.currentTime).toBe(12.5)
  })

  it.each([false, true])('keeps the word clicked and Play when the first source fails (play refused: %s)', async (refused) => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ url: 'fresh.mp3' }) } as Response))
    const { result, audio, mount } = askedBeforeTheAudio(refused)
    await act(async () => mount())
    audio.error = mediaError
    await act(async () => { audio.dispatchEvent(new Event('error')) })
    await act(async () => {
      audio.error = null
      audio.paused = true
      audio.dispatchEvent(new Event('loadstart'))
      audio.dispatchEvent(new Event('loadedmetadata'))
      result.current.handleAudioReady()
    })
    expect(audio.currentTime).toBe(7.5)
    // A refusal isn't tried again by itself: the control is left paused.
    expect(audio.play).toHaveBeenCalledTimes(refused ? 1 : 2)
    expect(audio.paused).toBe(refused)
    expect(result.current.playing).toBe(false)
  })
})
