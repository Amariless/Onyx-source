/** Lo escrito en el campo de enlace: `example.com` → `https://example.com`. */
export function linkHref(raw: string): string {
  const href = raw.trim()
  // con esquema (https:, mailto:…), ancla, ruta o nada: tal cual
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || /^[#/.]/.test(href)) return href
  return /^[^\s/]+\.[a-z]{2,}([/?#:]|$)/i.test(href) ? `https://${href}` : href
}
