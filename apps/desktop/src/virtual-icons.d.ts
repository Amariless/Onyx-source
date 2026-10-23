/** Juegos de iconos compactados al compilar (ver build/iconPacks.ts). */
declare module 'virtual:icons/*' {
  const pack: Record<string, [string, string] | [string, string, string]>
  export default pack
}
