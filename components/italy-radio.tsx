'use client'
// Open Backup UI v1.5.0

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'

export function ItalyRadio() {
  const { t } = useI18n()
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    const player = audio.current
    return () => player?.pause()
  }, [])

  function playbackError() {
    setPlaying(false)
    toast.error(t('Could not play the radio. Try again.'), { id: 'italy-radio' })
  }

  function toggle() {
    const player = audio.current
    if (!player) return
    if (!player.paused && !player.error) {
      player.pause()
      player.currentTime = 0
      return
    }
    if (!player.src || player.error) {
      player.src = '/audio/opera-csitaly.mp3'
      player.volume = 0.35
    }
    void player.play().catch((error: Error) => {
      // Stopping while the file is loading cancels the pending play request.
      if (audio.current === player && error.name !== 'AbortError' && !player.error) playbackError()
    })
  }

  return <>
    <Button type="button" size="icon" variant="ghost" className="group aria-pressed:bg-accent"
      aria-label={t('Italy radio')} aria-pressed={playing}
      title={playing ? t('Stop Italy radio') : t('Play Italy radio')} onClick={toggle}>
      <svg viewBox="0 0 32 26" className="size-7" aria-hidden="true">
        <path d="M5 8 23 2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <rect x="2" y="8" width="28" height="15" rx="3" fill="#735036" stroke="#cba575" strokeWidth="1.2" />
        <rect x="4.5" y="10.5" width="14" height="10" rx="1.2" fill="#352c25" />
        <path d="M6 13h11M6 15.5h11M6 18h11" stroke="#d4b58c" strokeWidth="1.1" />
        <rect x="21" y="11" width="6.5" height="2.5" rx=".6" fill="#302c27" className="group-aria-pressed:fill-amber-300" />
        <path d="M24 11v2.5" stroke="#dfb778" />
        <circle cx="24.2" cy="17.8" r="2.3" fill="#e3c89e" />
        <path d="m24.2 17.8 1-1.3" stroke="#5d4635" strokeLinecap="round" />
      </svg>
    </Button>
    <audio ref={audio} loop preload="none" onError={playbackError}
      onPlay={event => setPlaying(!event.currentTarget.paused)}
      onPause={event => setPlaying(!event.currentTarget.paused)} />
  </>
}
