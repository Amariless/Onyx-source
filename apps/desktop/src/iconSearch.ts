/**
 * Búsqueda de iconos por palabras: los juegos traen sus nombres y etiquetas
 * en inglés; las palabras en español más habituales se traducen antes de
 * buscar («casa» encuentra house y home).
 */
const ES: Record<string, string[]> = {
  abeja: ['bee'], agua: ['water', 'droplet'], alarma: ['alarm'], amor: ['heart', 'love'], animal: ['animal', 'cat', 'dog'],
  archivo: ['file', 'archive'], arbol: ['tree'], arte: ['art', 'palette', 'brush'], audio: ['audio', 'music', 'volume'],
  avion: ['plane', 'airplane'], ayuda: ['help', 'question', 'lifebuoy'], azucar: ['sugar', 'candy'], banco: ['bank', 'landmark'],
  basura: ['trash'], bebida: ['drink', 'cup', 'coffee'], bicicleta: ['bike', 'bicycle'], billete: ['money', 'banknote', 'cash'],
  bolsa: ['bag', 'shopping'], bombilla: ['lightbulb', 'bulb', 'idea'], buscar: ['search'], caja: ['box', 'package'],
  calendario: ['calendar'], cama: ['bed'], camara: ['camera'], camion: ['truck'], campana: ['bell'], candado: ['lock'],
  carpeta: ['folder'], carro: ['car'], coche: ['car'], carta: ['mail', 'letter', 'envelope'], casa: ['house', 'home'],
  chat: ['chat', 'message'], cielo: ['sky', 'cloud'], ciencia: ['science', 'flask', 'atom'], cine: ['film', 'movie', 'clapperboard'],
  ciudad: ['city', 'building'], clave: ['key'], codigo: ['code', 'terminal'], cohete: ['rocket'], comida: ['food', 'utensils', 'pizza'],
  compras: ['shopping', 'cart'], computador: ['computer', 'laptop', 'monitor'], computadora: ['computer', 'laptop'],
  contacto: ['contact', 'user', 'phone'], corazon: ['heart'], correo: ['mail', 'email', 'envelope'], cuaderno: ['notebook'],
  cumpleanos: ['cake', 'birthday', 'gift'], deporte: ['sport', 'ball', 'trophy'], diario: ['journal', 'notebook', 'calendar'],
  dibujo: ['draw', 'pencil', 'pen'], dinero: ['money', 'dollar', 'wallet', 'coins'], documento: ['document', 'file'],
  dormir: ['sleep', 'moon', 'bed'], editar: ['edit', 'pencil'], escuela: ['school', 'graduation'], estrella: ['star'],
  estudio: ['study', 'book', 'graduation'], estudiar: ['study', 'book'], etiqueta: ['tag', 'label'], examen: ['exam', 'test', 'clipboard'],
  familia: ['family', 'users'], fecha: ['date', 'calendar'], fiesta: ['party'], flor: ['flower'], foto: ['photo', 'image', 'camera'],
  fuego: ['fire', 'flame'], gato: ['cat'], perro: ['dog'], grafico: ['chart', 'graph'], guitarra: ['guitar'], herramienta: ['tool', 'wrench', 'hammer'],
  hoja: ['leaf', 'file'], hora: ['clock', 'time'], hospital: ['hospital', 'health'], idea: ['idea', 'lightbulb', 'bulb'],
  idioma: ['language', 'languages'], imagen: ['image', 'photo'], inicio: ['home', 'house'], juego: ['game', 'gamepad', 'puzzle'],
  libro: ['book'], libros: ['books', 'library'], lista: ['list'], llave: ['key'], lluvia: ['rain', 'cloud'], luna: ['moon'],
  luz: ['light', 'lightbulb', 'sun'], mapa: ['map'], mascota: ['pet', 'paw'], medicina: ['medicine', 'pill', 'health'],
  mensaje: ['message', 'chat'], mesa: ['table'], meta: ['goal', 'target', 'flag'], montana: ['mountain'], mundo: ['world', 'globe', 'earth'],
  musica: ['music', 'note'], naturaleza: ['nature', 'tree', 'leaf'], negocio: ['business', 'briefcase'], nota: ['note', 'sticky'],
  notas: ['notes', 'notebook'], nube: ['cloud'], numero: ['number', 'hash'], ojo: ['eye'], oficina: ['office', 'briefcase', 'building'],
  pagina: ['page', 'file'], pago: ['payment', 'credit', 'card'], pais: ['country', 'flag', 'globe'], papel: ['paper', 'file'],
  pelicula: ['film', 'movie'], persona: ['person', 'user'], personas: ['people', 'users'], pez: ['fish'], planta: ['plant', 'leaf', 'sprout'],
  playa: ['beach', 'palm', 'sun'], pregunta: ['question', 'help'], proyecto: ['project', 'folder', 'briefcase'], receta: ['recipe', 'chef', 'cooking'],
  regalo: ['gift', 'present'], reloj: ['clock', 'watch', 'time'], reunion: ['meeting', 'users', 'calendar'], ropa: ['shirt', 'clothes'],
  salud: ['health', 'heart', 'activity'], seguridad: ['security', 'shield', 'lock'], sol: ['sun'], tarea: ['task', 'check', 'todo'],
  tareas: ['tasks', 'list', 'checklist'], tarjeta: ['card', 'credit'], telefono: ['phone'], tiempo: ['time', 'clock', 'weather'],
  tienda: ['store', 'shop'], trabajo: ['work', 'briefcase'], tren: ['train'], universidad: ['university', 'graduation', 'school'],
  usuario: ['user'], vacaciones: ['vacation', 'palm', 'plane'], viaje: ['travel', 'plane', 'luggage'], video: ['video', 'film'],
  web: ['web', 'globe', 'world'], deportes: ['sports', 'ball'], cafe: ['coffee', 'cup'], cocina: ['kitchen', 'cooking', 'chef'],
escribir: ['write', 'pen', 'pencil'], leer: ['read', 'book'], aprender: ['learn', 'graduation', 'book'],
  ejercicio: ['exercise', 'dumbbell', 'fitness'], gimnasio: ['gym', 'dumbbell'], bandera: ['flag'], marca: ['brand', 'logo'],
  error: ['error', 'alert', 'bug'], aviso: ['alert', 'warning', 'bell'], ajustes: ['settings', 'gear'], configuracion: ['settings', 'gear', 'cog'],
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

/** Palabras que hay que buscar para lo que escribió el usuario (en inglés y tal cual). */
export function searchTerms(query: string): string[][] {
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => [word, ...(ES[word] ?? ES[word.replace(/s$/, '')] ?? [])])
}

/**
 * ¿El icono coincide? Cada palabra de la búsqueda (o una de sus
 * traducciones) tiene que aparecer en su nombre o en sus etiquetas.
 * Devuelve una puntuación (más alta = mejor) o -1.
 */
export function iconScore(terms: string[][], name: string, tags: string): number {
  if (terms.length === 0) return 0
  let score = 0
  for (const options of terms) {
    let best = -1
    for (const t of options) {
      if (name === t) best = Math.max(best, 3)
      else if (name.startsWith(t) || name.split('-').includes(t)) best = Math.max(best, 2)
      else if (name.includes(t)) best = Math.max(best, 1.5)
      else if (tags.includes(t)) best = Math.max(best, 1)
    }
    if (best < 0) return -1
    score += best
  }
  return score
}
