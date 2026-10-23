/**
 * Qué se puede incrustar de una URL web (pegar → «Incrustar»). En el archivo
 * es `![](url)`, que Obsidian también incrusta (imágenes, YouTube…).
 */
export type WebEmbed =
  | { kind: 'image' | 'video' | 'audio'; src: string }
  | { kind: 'frame'; src: string; provider: 'youtube' | 'vimeo' }

export function webEmbedOf(url: string): WebEmbed | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.replace(/^www\.|^m\./, '')
  const path = u.pathname.toLowerCase()
  if (/\.(png|jpe?g|gif|webp|avif|svg|bmp)$/.test(path)) return { kind: 'image', src: url }
  if (/\.(mp4|webm|mov|m4v|ogv)$/.test(path)) return { kind: 'video', src: url }
  if (/\.(mp3|ogg|oga|wav|flac|m4a|opus)$/.test(path)) return { kind: 'audio', src: url }
  const yt =
    host === 'youtu.be'
      ? u.pathname.slice(1)
      : host === 'youtube.com' || host === 'music.youtube.com'
        ? (u.searchParams.get('v') ?? /^\/(?:shorts|embed|live)\/([\w-]+)/.exec(u.pathname)?.[1] ?? null)
        : null
  if (yt && /^[\w-]{6,}$/.test(yt)) {
    // sin cookies: el dominio de YouTube para incrustar con privacidad
    return { kind: 'frame', provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${yt}` }
  }
  const vimeo = host === 'vimeo.com' ? /^\/(\d+)/.exec(u.pathname)?.[1] : null
  if (vimeo) return { kind: 'frame', provider: 'vimeo', src: `https://player.vimeo.com/video/${vimeo}?dnt=1` }
  return null
}
