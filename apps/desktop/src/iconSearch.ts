/**
 * Búsqueda de iconos por palabras: los juegos traen sus nombres y etiquetas
 * en inglés; las palabras en español se traducen antes de buscar («casa»
 * encuentra house y home). También vale el principio de una palabra
 * («calend» → calendario) y el plural.
 */
const ES: Record<string, string[]> = {
  // personas y cuerpo
  persona: ['person', 'user'], personas: ['people', 'users', 'group'], usuario: ['user'], usuarios: ['users'], gente: ['people', 'users'],
  hombre: ['man', 'male', 'user'], mujer: ['woman', 'female', 'user'], nino: ['child', 'baby'], bebe: ['baby'], familia: ['family', 'users'],
  amigo: ['friend', 'users'], equipo: ['team', 'users', 'group'], grupo: ['group', 'users'], contacto: ['contact', 'user', 'phone'],
  perfil: ['profile', 'user', 'id'], cara: ['face', 'smile'], sonrisa: ['smile', 'happy'], feliz: ['happy', 'smile'], triste: ['sad', 'frown'],
  enojado: ['angry'], ojo: ['eye'], ojos: ['eye', 'eyes'], oreja: ['ear'], mano: ['hand'], manos: ['hands'], dedo: ['finger', 'pointer'],
  pie: ['foot'], huella: ['fingerprint', 'footprint', 'paw'], cerebro: ['brain'], corazon: ['heart'], hueso: ['bone'], diente: ['tooth'],
  boca: ['mouth', 'lips'], pelo: ['hair'], cuerpo: ['body', 'person'], salud: ['health', 'heart', 'activity'], enfermedad: ['virus', 'sick'],
  // casa y objetos
  casa: ['house', 'home'], hogar: ['home', 'house'], inicio: ['home', 'house'], puerta: ['door'], ventana: ['window'], cama: ['bed'],
  sofa: ['sofa', 'couch'], silla: ['chair'], mesa: ['table'], lampara: ['lamp', 'light'], bombilla: ['lightbulb', 'bulb', 'idea'],
  llave: ['key'], clave: ['key', 'password'], candado: ['lock', 'padlock'], cerrar: ['lock', 'close', 'x'], abrir: ['open', 'unlock'],
  caja: ['box', 'package'], paquete: ['package', 'box'], bolsa: ['bag', 'shopping'], mochila: ['backpack'], maleta: ['luggage', 'suitcase'],
  reloj: ['clock', 'watch', 'time'], alarma: ['alarm', 'bell'], campana: ['bell'], espejo: ['mirror'], vela: ['candle'], regalo: ['gift', 'present'],
  globo: ['balloon', 'globe'], tijeras: ['scissors'], martillo: ['hammer'], herramienta: ['tool', 'wrench', 'hammer'], herramientas: ['tools', 'wrench'],
  llave_inglesa: ['wrench'], destornillador: ['screwdriver'], escoba: ['broom'], basura: ['trash', 'garbage'], papelera: ['trash', 'bin'],
  cubo: ['bucket', 'cube'], escalera: ['ladder', 'stairs'], ropa: ['shirt', 'clothes'], camisa: ['shirt'], camiseta: ['shirt', 'tshirt'],
  zapato: ['shoe'], zapatos: ['shoes'], gafas: ['glasses'], gorra: ['cap', 'hat'], sombrero: ['hat'], corona: ['crown'], anillo: ['ring'],
  diamante: ['diamond', 'gem'], joya: ['gem', 'jewel', 'diamond'], paraguas: ['umbrella'], bandera: ['flag'], banderas: ['flags'],
  // oficina, estudio y trabajo
  archivo: ['file', 'archive'], archivos: ['files', 'folder'], documento: ['document', 'file'], documentos: ['documents', 'files'],
  carpeta: ['folder'], carpetas: ['folders'], pagina: ['page', 'file'], paginas: ['pages', 'files'], hoja: ['sheet', 'file', 'leaf'],
  papel: ['paper', 'file'], nota: ['note', 'sticky'], notas: ['notes', 'notebook'], cuaderno: ['notebook'], libreta: ['notebook'],
  libro: ['book'], libros: ['books', 'library'], biblioteca: ['library', 'books'], lectura: ['read', 'book'], leer: ['read', 'book'],
  escribir: ['write', 'pen', 'pencil'], lapiz: ['pencil'], boligrafo: ['pen'], pluma: ['pen', 'feather'], marcador: ['marker', 'bookmark', 'highlighter'],
  borrador: ['eraser', 'draft'], regla: ['ruler'], clip: ['paperclip', 'clip'], adjunto: ['attachment', 'paperclip'], grapa: ['stapler'],
  impresora: ['printer'], imprimir: ['print', 'printer'], escaner: ['scan', 'scanner'], oficina: ['office', 'briefcase', 'building'],
  trabajo: ['work', 'briefcase'], negocio: ['business', 'briefcase'], empresa: ['company', 'building', 'briefcase'], reunion: ['meeting', 'users', 'calendar'],
  presentacion: ['presentation', 'slides'], proyecto: ['project', 'folder', 'briefcase'], proyectos: ['projects', 'folders'], tarea: ['task', 'check', 'todo'],
  tareas: ['tasks', 'list', 'checklist', 'todo'], pendiente: ['todo', 'pending', 'clock'], hecho: ['done', 'check'], lista: ['list'], listas: ['list'],
  checklist: ['checklist', 'list'], objetivo: ['target', 'goal'], meta: ['goal', 'target', 'flag'], metas: ['goals', 'target'], plan: ['plan', 'map', 'calendar'],
  idea: ['idea', 'lightbulb', 'bulb'], ideas: ['idea', 'lightbulb'], estudio: ['study', 'book', 'graduation'], estudiar: ['study', 'book'],
  escuela: ['school', 'graduation'], colegio: ['school'], universidad: ['university', 'graduation', 'school'], clase: ['class', 'school', 'presentation'],
  curso: ['course', 'graduation', 'book'], examen: ['exam', 'test', 'clipboard'], tesis: ['thesis', 'book', 'file'], investigacion: ['research', 'search', 'flask'],
  aprender: ['learn', 'graduation', 'book'], profesor: ['teacher', 'presentation'], alumno: ['student', 'graduation'], diploma: ['certificate', 'award'],
  premio: ['award', 'trophy', 'prize'], trofeo: ['trophy'], medalla: ['medal', 'award'], certificado: ['certificate', 'award'],
  firma: ['signature', 'pen'], contrato: ['contract', 'file', 'signature'], ley: ['law', 'scale', 'gavel'], justicia: ['justice', 'scale', 'gavel'],
  // tiempo y calendario
  calendario: ['calendar'], fecha: ['date', 'calendar'], dia: ['day', 'calendar', 'sun'], semana: ['week', 'calendar'], mes: ['month', 'calendar'],
  ano: ['year', 'calendar'], hoy: ['today', 'calendar'], manana: ['tomorrow', 'sunrise'], noche: ['night', 'moon'], tiempo: ['time', 'clock', 'weather'],
  hora: ['clock', 'time', 'hour'], horario: ['schedule', 'clock', 'calendar'], historia: ['history', 'clock', 'book'], historial: ['history'],
  diario: ['journal', 'notebook', 'calendar'], agenda: ['agenda', 'calendar', 'notebook'], evento: ['event', 'calendar'], cumpleanos: ['cake', 'birthday', 'gift'],
  fiesta: ['party', 'confetti'], vacaciones: ['vacation', 'palm', 'plane', 'beach'], cronometro: ['timer', 'stopwatch'], temporizador: ['timer', 'hourglass'],
  reloj_arena: ['hourglass'], recordatorio: ['reminder', 'bell', 'alarm'],
  // comunicación y tecnología
  mensaje: ['message', 'chat'], mensajes: ['messages', 'chat'], chat: ['chat', 'message'], correo: ['mail', 'email', 'envelope'], carta: ['mail', 'letter', 'envelope'],
  sobre: ['envelope', 'mail'], telefono: ['phone'], movil: ['phone', 'mobile', 'smartphone'], celular: ['phone', 'mobile', 'smartphone'],
  llamada: ['call', 'phone'], video: ['video', 'film'], camara: ['camera'], foto: ['photo', 'image', 'camera'], fotos: ['photos', 'images', 'gallery'],
  imagen: ['image', 'photo'], imagenes: ['images', 'gallery'], galeria: ['gallery', 'images'], microfono: ['microphone', 'mic'], altavoz: ['speaker', 'volume'],
  sonido: ['sound', 'volume', 'audio'], volumen: ['volume'], audio: ['audio', 'music', 'volume'], auriculares: ['headphones'], cascos: ['headphones'],
  musica: ['music', 'note'], cancion: ['song', 'music'], radio: ['radio'], television: ['tv', 'television'], tele: ['tv'], pantalla: ['screen', 'monitor', 'display'],
  computador: ['computer', 'laptop', 'monitor'], computadora: ['computer', 'laptop'], ordenador: ['computer', 'laptop'], portatil: ['laptop'],
  teclado: ['keyboard'], raton: ['mouse'], tableta: ['tablet'], reloj_inteligente: ['watch', 'smartwatch'], bateria: ['battery'], enchufe: ['plug', 'power'],
  electricidad: ['electricity', 'zap', 'bolt'], energia: ['energy', 'zap', 'battery', 'power'], rayo: ['bolt', 'zap', 'lightning'], senal: ['signal', 'wifi'],
  internet: ['internet', 'globe', 'wifi'], red: ['network', 'wifi', 'share'], wifi: ['wifi'], nube: ['cloud'], servidor: ['server'], base_datos: ['database'],
  datos: ['data', 'database', 'chart'], codigo: ['code', 'terminal'], programacion: ['code', 'terminal', 'braces'], programar: ['code', 'terminal'],
  terminal: ['terminal', 'console'], error: ['error', 'alert', 'bug'], fallo: ['bug', 'error'], bicho: ['bug'], robot: ['robot', 'bot'], inteligencia: ['brain', 'sparkles', 'ai'],
  ia: ['ai', 'sparkles', 'brain', 'bot'], magia: ['magic', 'wand', 'sparkles'], chispa: ['sparkles', 'spark'], enlace: ['link'], enlaces: ['links', 'link'],
  compartir: ['share'], descargar: ['download'], subir: ['upload'], guardar: ['save', 'disk'], buscar: ['search'], busqueda: ['search'], lupa: ['search', 'zoom'],
  ajustes: ['settings', 'gear', 'sliders'], configuracion: ['settings', 'gear', 'cog'], engranaje: ['gear', 'cog'], filtro: ['filter'], ordenar: ['sort'],
  menu: ['menu'], inicio_sesion: ['login'], salir: ['logout', 'exit'], usuario_nuevo: ['user-plus'], notificacion: ['notification', 'bell'], aviso: ['alert', 'warning', 'bell'],
  advertencia: ['warning', 'alert'], peligro: ['danger', 'alert', 'skull'], info: ['info'], informacion: ['info'], ayuda: ['help', 'question', 'lifebuoy'],
  pregunta: ['question', 'help'], respuesta: ['answer', 'reply'], comentario: ['comment', 'message'], comentarios: ['comments', 'messages'],
  editar: ['edit', 'pencil'], borrar: ['delete', 'trash', 'eraser'], eliminar: ['delete', 'trash', 'remove'], anadir: ['add', 'plus'], agregar: ['add', 'plus'],
  mas: ['plus', 'add', 'more'], menos: ['minus'], copiar: ['copy'], pegar: ['paste', 'clipboard'], cortar: ['cut', 'scissors'], deshacer: ['undo'], rehacer: ['redo'],
  actualizar: ['refresh', 'update'], sincronizar: ['sync', 'refresh'], seguridad: ['security', 'shield', 'lock'], escudo: ['shield'], privado: ['private', 'lock'],
  contrasena: ['password', 'key', 'lock'], ver: ['view', 'eye'], oculto: ['hidden', 'eye-off'], mapa: ['map'], ubicacion: ['location', 'map-pin', 'pin'],
  direccion: ['address', 'map-pin', 'location'], brujula: ['compass'], navegacion: ['navigation', 'compass'], gps: ['gps', 'location', 'navigation'],
  // dinero y compras
  dinero: ['money', 'dollar', 'wallet', 'coins', 'cash'], billete: ['money', 'banknote', 'cash', 'ticket'], moneda: ['coin', 'currency'], monedas: ['coins'],
  cartera: ['wallet'], billetera: ['wallet'], banco: ['bank', 'landmark'], pago: ['payment', 'credit', 'card'], pagos: ['payments', 'card'], tarjeta: ['card', 'credit'],
  factura: ['invoice', 'receipt', 'bill'], recibo: ['receipt'], precio: ['price', 'tag', 'dollar'], oferta: ['sale', 'discount', 'tag'], descuento: ['discount', 'percent'],
  compras: ['shopping', 'cart'], comprar: ['buy', 'cart', 'shopping'], carrito: ['cart', 'shopping'], tienda: ['store', 'shop'], mercado: ['market', 'store', 'shop'],
  ahorro: ['savings', 'piggy'], ahorros: ['savings', 'piggy'], hucha: ['piggy'], inversion: ['investment', 'chart', 'trending'], finanzas: ['finance', 'chart', 'wallet'],
  presupuesto: ['budget', 'calculator', 'wallet'], calculadora: ['calculator'], grafico: ['chart', 'graph'], graficos: ['charts'], estadisticas: ['statistics', 'chart'],
  crecimiento: ['growth', 'trending', 'chart'], venta: ['sale', 'tag'], ventas: ['sales', 'chart'], porcentaje: ['percent'], cripto: ['bitcoin', 'crypto'],
  // comida y bebida
  comida: ['food', 'utensils', 'pizza'], comer: ['eat', 'utensils'], cocina: ['kitchen', 'cooking', 'chef'], cocinar: ['cooking', 'chef'], receta: ['recipe', 'chef', 'cooking'],
  recetas: ['recipes', 'chef'], restaurante: ['restaurant', 'utensils'], desayuno: ['breakfast', 'coffee', 'egg'], almuerzo: ['lunch', 'utensils'], cena: ['dinner', 'utensils'],
  cafe: ['coffee', 'cup'], te: ['tea', 'cup'], bebida: ['drink', 'cup', 'glass'], agua: ['water', 'droplet'], vino: ['wine', 'glass'], cerveza: ['beer'], coctel: ['cocktail', 'martini'],
  leche: ['milk'], pan: ['bread'], pizza: ['pizza'], hamburguesa: ['burger', 'hamburger'], fruta: ['fruit', 'apple'], frutas: ['fruits', 'apple'], manzana: ['apple'],
  platano: ['banana'], uva: ['grape'], uvas: ['grapes'], cereza: ['cherry'], limon: ['lemon', 'citrus'], naranja: ['orange', 'citrus'], verdura: ['vegetable', 'carrot', 'salad'],
  verduras: ['vegetables', 'salad', 'carrot'], zanahoria: ['carrot'], ensalada: ['salad'], huevo: ['egg'], queso: ['cheese'], carne: ['meat', 'beef'], pollo: ['chicken', 'drumstick'],
  pescado: ['fish'], helado: ['ice-cream', 'icecream'], pastel: ['cake'], tarta: ['cake', 'pie'], galleta: ['cookie'], dulce: ['candy', 'sweet'], azucar: ['sugar', 'candy'],
  chocolate: ['chocolate', 'candy'], sopa: ['soup'], cuchara: ['spoon'], tenedor: ['fork'], cuchillo: ['knife'], plato: ['plate', 'dish'], vaso: ['glass', 'cup'], taza: ['mug', 'cup', 'coffee'],
  // naturaleza y tiempo atmosférico
  naturaleza: ['nature', 'tree', 'leaf'], arbol: ['tree'], arboles: ['trees', 'forest'], bosque: ['forest', 'trees'], planta: ['plant', 'leaf', 'sprout'], plantas: ['plants', 'leaf'],
  flor: ['flower'], flores: ['flowers'], rosa: ['rose', 'flower'], hojas: ['leaves', 'leaf'], semilla: ['seed', 'sprout'], jardin: ['garden', 'flower', 'shovel'],
  montana: ['mountain'], montanas: ['mountains'], rio: ['river', 'waves'], lago: ['lake', 'waves'], mar: ['sea', 'waves', 'ocean'], oceano: ['ocean', 'waves'], playa: ['beach', 'palm', 'sun'],
  isla: ['island', 'palm'], desierto: ['desert', 'cactus'], cactus: ['cactus'], piedra: ['stone', 'rock'], tierra: ['earth', 'globe', 'world'], mundo: ['world', 'globe', 'earth'],
  planeta: ['planet', 'globe', 'orbit'], espacio: ['space', 'rocket', 'planet'], estrella: ['star'], estrellas: ['stars', 'sparkles'], sol: ['sun'], luna: ['moon'],
  cielo: ['sky', 'cloud'], nubes: ['clouds', 'cloud'], lluvia: ['rain', 'cloud'], tormenta: ['storm', 'lightning', 'cloud'], nieve: ['snow', 'snowflake'], frio: ['cold', 'snowflake', 'thermometer'],
  calor: ['hot', 'sun', 'thermometer', 'flame'], viento: ['wind'], clima: ['weather', 'cloud', 'sun'], temperatura: ['temperature', 'thermometer'], arcoiris: ['rainbow'],
  fuego: ['fire', 'flame'], llama: ['flame', 'fire'], gota: ['drop', 'droplet'], hielo: ['ice', 'snowflake'], ola: ['wave', 'waves'], volcan: ['volcano', 'mountain'],
  // animales
  animal: ['animal', 'cat', 'dog', 'paw'], animales: ['animals', 'paw'], mascota: ['pet', 'paw'], mascotas: ['pets', 'paw'], perro: ['dog'], gato: ['cat'], pajaro: ['bird'],
  ave: ['bird'], pez: ['fish'], peces: ['fish'], caballo: ['horse'], vaca: ['cow'], cerdo: ['pig', 'piggy'], conejo: ['rabbit'], raton_animal: ['rat', 'mouse'], oso: ['bear'],
  leon: ['lion'], tigre: ['tiger'], mono: ['monkey'], elefante: ['elephant'], serpiente: ['snake'], tortuga: ['turtle'], rana: ['frog'], abeja: ['bee'], mariposa: ['butterfly'],
  arana: ['spider'], insecto: ['bug', 'insect'], hormiga: ['ant'], pato: ['duck'], buho: ['owl'], aguila: ['eagle', 'bird'], ballena: ['whale'], delfin: ['dolphin'], tiburon: ['shark'],
  pulpo: ['octopus'], cangrejo: ['crab'], dinosaurio: ['dinosaur'], dragon: ['dragon'], unicornio: ['unicorn'], pata: ['paw'], huellas: ['paw', 'footprints'],
  // transporte y viajes
  viaje: ['travel', 'plane', 'luggage'], viajes: ['travel', 'plane', 'map'], viajar: ['travel', 'plane'], avion: ['plane', 'airplane'], aeropuerto: ['airport', 'plane'],
  coche: ['car'], carro: ['car'], auto: ['car'], automovil: ['car'], taxi: ['taxi', 'car'], autobus: ['bus'], bus: ['bus'], tren: ['train'], metro: ['subway', 'train'],
  barco: ['ship', 'boat'], bicicleta: ['bike', 'bicycle'], bici: ['bike', 'bicycle'], moto: ['motorcycle', 'bike'], motocicleta: ['motorcycle'], camion: ['truck'],
  cohete: ['rocket'], gasolina: ['fuel', 'gas'], estacionamiento: ['parking'], semaforo: ['traffic-light'], carretera: ['road'], camino: ['road', 'route', 'path'],
  ruta: ['route', 'map', 'navigation'], hotel: ['hotel', 'bed'], tienda_campana: ['tent'], acampar: ['camping', 'tent'], pasaporte: ['passport'], ticket: ['ticket'], entrada: ['ticket', 'entrance'],
  // lugares
  ciudad: ['city', 'building'], edificio: ['building'], edificios: ['buildings', 'city'], hospital: ['hospital', 'health'], farmacia: ['pharmacy', 'pill'], iglesia: ['church'],
  museo: ['museum', 'landmark'], castillo: ['castle'], fabrica: ['factory'], almacen: ['warehouse', 'store'], parque: ['park', 'tree'], estadio: ['stadium'], gimnasio: ['gym', 'dumbbell'],
  pais: ['country', 'flag', 'globe'], paises: ['countries', 'globe'],
  // salud y deporte
  medicina: ['medicine', 'pill', 'health'], pastilla: ['pill'], pastillas: ['pills'], medico: ['doctor', 'stethoscope'], doctor: ['doctor', 'stethoscope'], vacuna: ['vaccine', 'syringe'],
  jeringa: ['syringe'], venda: ['bandage'], ambulancia: ['ambulance'], dieta: ['diet', 'apple', 'salad'], ejercicio: ['exercise', 'dumbbell', 'fitness', 'activity'],
  deporte: ['sport', 'ball', 'trophy'], deportes: ['sports', 'ball'], correr: ['run', 'running'], caminar: ['walk'], nadar: ['swim', 'waves'], futbol: ['soccer', 'football', 'ball'],
  baloncesto: ['basketball'], tenis: ['tennis'], beisbol: ['baseball'], golf: ['golf'], pelota: ['ball'], balon: ['ball'], pesas: ['dumbbell', 'weight'], yoga: ['yoga'],
  meditacion: ['meditation', 'yoga', 'brain'], sueno: ['sleep', 'moon', 'bed'], dormir: ['sleep', 'moon', 'bed'], descanso: ['rest', 'coffee', 'bed'], cama_hospital: ['bed'],
  // ocio y arte
  juego: ['game', 'gamepad', 'puzzle', 'dice'], juegos: ['games', 'gamepad'], videojuego: ['gamepad', 'game', 'joystick'], videojuegos: ['gamepad', 'games'], dados: ['dice'],
  ajedrez: ['chess'], cartas: ['cards'], rompecabezas: ['puzzle'], pelicula: ['film', 'movie'], peliculas: ['films', 'movie', 'clapperboard'], cine: ['film', 'movie', 'clapperboard'],
  serie: ['tv', 'series', 'film'], series: ['tv', 'series'], teatro: ['theater', 'drama', 'masks'], arte: ['art', 'palette', 'brush'], pintura: ['paint', 'palette', 'brush'],
  pincel: ['brush'], dibujo: ['draw', 'pencil', 'pen'], dibujar: ['draw', 'pencil'], diseno: ['design', 'pen-tool', 'palette'], color: ['color', 'palette'], colores: ['colors', 'palette'],
  paleta: ['palette'], escultura: ['sculpture'], guitarra: ['guitar'], piano: ['piano', 'keyboard'], bateria_musical: ['drum'], tambor: ['drum'], violin: ['violin'], fotografia: ['photography', 'camera'],
  baile: ['dance', 'music'], fiesta_musica: ['party'], podcast: ['podcast', 'microphone'], blog: ['blog', 'pen', 'rss'], noticias: ['news', 'newspaper'], periodico: ['newspaper'],
  revista: ['magazine', 'book'], escritura: ['writing', 'pen'], poema: ['poem', 'feather', 'pen'], historia_cuento: ['book'], cuento: ['story', 'book'],
  // formas y símbolos
  circulo: ['circle'], cuadrado: ['square'], triangulo: ['triangle'], rombo: ['diamond'], estrella_fugaz: ['shooting-star', 'sparkles'], corazones: ['hearts', 'heart'],
  flecha: ['arrow'], flechas: ['arrows'], arriba: ['up', 'arrow-up'], abajo: ['down', 'arrow-down'], izquierda: ['left', 'arrow-left'], derecha: ['right', 'arrow-right'],
  numero: ['number', 'hash'], numeros: ['numbers', 'hash'], almohadilla: ['hash'], etiqueta: ['tag', 'label'], etiquetas: ['tags', 'labels'], simbolo: ['symbol'],
  infinito: ['infinity'], check: ['check'], marca: ['brand', 'logo', 'check'], cruz: ['cross', 'x', 'plus'], punto: ['dot', 'circle'], puntos: ['dots'], linea: ['line'],
  forma: ['shape'], formas: ['shapes'], cubo_forma: ['cube', 'box'], capa: ['layer', 'layers'], capas: ['layers'], cuadricula: ['grid'], tabla: ['table', 'grid'], tablero: ['board', 'kanban', 'layout'],
  columna: ['column', 'columns'], columnas: ['columns'], fila: ['row', 'rows'], filas: ['rows'], diagrama: ['diagram', 'workflow', 'chart'], arbol_genealogico: ['tree', 'network'],
  // ciencia
  ciencia: ['science', 'flask', 'atom'], quimica: ['chemistry', 'flask', 'beaker'], fisica: ['physics', 'atom'], biologia: ['biology', 'dna', 'leaf'], matematicas: ['math', 'calculator', 'sigma', 'function'],
  atomo: ['atom'], adn: ['dna'], microscopio: ['microscope'], telescopio: ['telescope'], laboratorio: ['lab', 'flask', 'beaker'], iman: ['magnet'], experimento: ['flask', 'beaker'],
  // otros verbos y adjetivos útiles
  amor: ['heart', 'love'], gustar: ['like', 'heart', 'thumbs-up'], me_gusta: ['like', 'thumbs-up'], favorito: ['favorite', 'star', 'heart'], favoritos: ['favorites', 'star'],
  importante: ['important', 'star', 'alert'], urgente: ['urgent', 'alert', 'flame'], nuevo: ['new', 'sparkles', 'plus'], rapido: ['fast', 'zap', 'rocket'], lento: ['slow', 'turtle'],
  grande: ['large', 'maximize'], pequeno: ['small', 'minimize'], completo: ['complete', 'check'], vacio: ['empty', 'circle'], lleno: ['full'], limpio: ['clean', 'sparkles'],
  caliente: ['hot', 'flame'], oscuro: ['dark', 'moon'], claro: ['light', 'sun'], luz: ['light', 'lightbulb', 'sun'], sombra: ['shadow'], silencio: ['mute', 'volume-x'],
  pausa: ['pause'], reproducir: ['play'], jugar: ['play', 'gamepad'], parar: ['stop'], grabar: ['record', 'mic'], siguiente: ['next', 'skip'], anterior: ['previous', 'back'],
  volver: ['back', 'undo', 'return'], ir: ['go', 'arrow'], enviar: ['send'], recibir: ['receive', 'inbox'], bandeja: ['inbox', 'tray'], entrada_correo: ['inbox'],
  web: ['web', 'globe', 'world'], pagina_web: ['web', 'globe', 'browser'], navegador: ['browser', 'globe'], idioma: ['language', 'languages'], idiomas: ['languages'],
  traduccion: ['translate', 'languages'], traducir: ['translate'], voz: ['voice', 'mic'], hablar: ['speak', 'mic', 'message'], escuchar: ['listen', 'headphones', 'ear'],
  pensar: ['think', 'brain', 'thought'], pensamiento: ['thought', 'brain'], sueno_idea: ['dream', 'moon', 'cloud'], suerte: ['luck', 'clover'], trebol: ['clover'],
  religion: ['religion', 'church'], paz: ['peace', 'dove'], guerra: ['war', 'sword'], espada: ['sword'], arma: ['sword', 'weapon'], calavera: ['skull'], fantasma: ['ghost'],
  navidad: ['christmas', 'tree', 'gift'], halloween: ['halloween', 'ghost', 'pumpkin'], calabaza: ['pumpkin'], pascua: ['egg', 'rabbit'], boda: ['wedding', 'ring', 'heart'],
  bebe_nino: ['baby'], juguete: ['toy'], osito: ['teddy', 'bear'], mama: ['mother', 'woman'], papa: ['father', 'man'],
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

const KEYS = Object.keys(ES)

/** Traducciones de una palabra (exacta, sin plural, o por el principio si es larga). */
function translate(word: string): string[] {
  const exact = ES[word] ?? ES[word.replace(/es$/, '')] ?? ES[word.replace(/s$/, '')]
  if (exact) return exact
  if (word.length < 3) return []
  const out = new Set<string>()
  for (const k of KEYS) {
    if (k.startsWith(word)) for (const t of ES[k]) out.add(t)
    if (out.size > 12) break
  }
  return [...out]
}

/** Palabras que hay que buscar para lo que escribió el usuario (en inglés y tal cual). */
export function searchTerms(query: string): string[][] {
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => [word, ...translate(word)])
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
