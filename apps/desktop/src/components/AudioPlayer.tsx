import { useEffect, useRef, useState } from 'react'
import { Music, Pause, Play, Volume2, VolumeX } from 'lucide-react'

const clock = (s: number) => {
  if (!Number.isFinite(s)) return '0:00'
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}

/** Mini reproductor de un audio de la nota: play/pausa, avance, tiempo y volumen. */
export function AudioPlayer({ url, name }: { url: string; name: string }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [muted, setMuted] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const a = audio.current
    if (!a) return
    const on = () => {
      setTime(a.currentTime)
      setDuration(a.duration)
      setPlaying(!a.paused)
    }
    const fail = () => setFailed(true)
    const events = ['timeupdate', 'loadedmetadata', 'play', 'pause', 'ended'] as const
    events.forEach((ev) => a.addEventListener(ev, on))
    a.addEventListener('error', fail)
    return () => {
      events.forEach((ev) => a.removeEventListener(ev, on))
      a.removeEventListener('error', fail)
    }
  }, [])

  const progress = duration ? (time / duration) * 100 : 0
  return (
    <span className={`audio-player ${playing ? 'is-playing' : ''}`} contentEditable={false}>
      <audio ref={audio} src={url} preload="metadata" muted={muted} />
      <button
        type="button"
        className="audio-play"
        disabled={failed}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          const a = audio.current
          if (!a) return
          if (a.paused) void a.play()
          else a.pause()
        }}
        aria-label={playing ? 'Pausa' : 'Reproducir'}
      >
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </button>
      <span className="audio-main">
        <span className="audio-name">
          <Music size={12} /> {name}
        </span>
        <input
          className="audio-seek"
          type="range"
          min={0}
          max={duration || 0}
          step={0.1}
          value={time}
          disabled={!duration}
          style={{ ['--p' as string]: `${progress}%` }}
          onChange={(e) => {
            const a = audio.current
            if (a) a.currentTime = Number(e.target.value)
          }}
        />
      </span>
      <span className="audio-time">
        {clock(time)} / {clock(duration)}
      </span>
      <button type="button" className="sb-icon-btn sb-mini" onMouseDown={(e) => e.preventDefault()} onClick={() => setMuted((m) => !m)} aria-label="Volumen">
        {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
      </button>
    </span>
  )
}
