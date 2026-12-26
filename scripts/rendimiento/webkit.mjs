// Cliente mínimo del inspector remoto de WebKitGTK, para medir la app REAL (solo para medir; no va en el paquete).
// Arrancar Onyx (con un HOME de prueba, nunca sobre los datos de nadie) con WEBKIT_INSPECTOR_HTTP_SERVER=127.0.0.1:9223 y:
//   node scripts/rendimiento/webkit.mjs eval "expresión"              → muestra el resultado (las promesas se esperan)
//   node scripts/rendimiento/webkit.mjs esperar "expresión"           → espera a que dé verdadero y escribe la hora
//   node scripts/rendimiento/webkit.mjs perfil pilas.txt "expresión"  → muestrea el JavaScript mientras corre la
//        expresión y escribe las pilas («js;raíz;…;hoja veces», ~1 ms por muestra) para scripts/rendimiento/llamas.py
// INSPECTOR=host:puerto cambia la dirección.
import { writeFileSync } from 'node:fs'

const server = process.env.INSPECTOR || '127.0.0.1:9223'
// la app puede estar arrancando: se espera a que el inspector tenga la página (hasta 60 s)
let socket = null
for (let i = 0; i < 1200 && !socket; i++) {
  const listing = await fetch(`http://${server}/`).then((r) => r.text(), () => '')
  socket = listing.match(/\/socket\/\d+\/\d+\/WebPage/)?.[0]
  if (!socket) await new Promise((r) => setTimeout(r, 50))
}
if (!socket) throw new Error(`no hay ninguna página en ${server}`)
const ws = new WebSocket(`ws://${server}${socket}`)
let id = 0
let target = null
const pending = new Map()
const listeners = []
const handle = (m) => {
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m)
    pending.delete(m.id)
  } else if (m.method) listeners.forEach((l) => l(m))
}
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data)
  if (m.method === 'Target.targetCreated' && !m.params.targetInfo.isProvisional) target = m.params.targetInfo.targetId
  if (m.method === 'Target.dispatchMessageFromTarget') handle(JSON.parse(m.params.message))
  else handle(m)
}
await new Promise((r) => (ws.onopen = r))
await new Promise((r) => setTimeout(r, 150))

function send(method, params = {}) {
  const inner = { id: ++id, method, params }
  const p = new Promise((res) => pending.set(inner.id, res))
  if (target) ws.send(JSON.stringify({ id: ++id, method: 'Target.sendMessageToTarget', params: { targetId: target, message: JSON.stringify(inner) } }))
  else ws.send(JSON.stringify(inner))
  return p
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: false })
  if (r.error || r.result?.wasThrown) return r
  const obj = r.result.result
  if (obj.type === 'object' && obj.className === 'Promise') {
    return send('Runtime.awaitPromise', { promiseObjectId: obj.objectId, returnByValue: true })
  }
  if (obj.objectId) return send('Runtime.callFunctionOn', { objectId: obj.objectId, functionDeclaration: 'function(){return this}', returnByValue: true })
  return r
}

const value = (r) => (r.error ? { error: r.error } : r.result?.wasThrown ? { thrown: r.result.result } : r.result?.result?.value)

const [cmd, ...args] = process.argv.slice(2)
if (cmd === 'eval') {
  console.log(JSON.stringify(value(await evaluate(args[0])), null, 1))
} else if (cmd === 'esperar') {
  // repite la expresión cada 25 ms hasta que dé verdadero; escribe la hora (ms desde 1970) en que lo dio
  for (;;) {
    const v = value(await evaluate(args[0]))
    if (v && !v.error && !v.thrown) break
    await new Promise((r) => setTimeout(r, 25))
  }
  console.log(Date.now())
} else if (cmd === 'perfil') {
  const done = new Promise((res) => listeners.push((m) => m.method === 'ScriptProfiler.trackingComplete' && res(m.params)))
  await send('ScriptProfiler.startTracking', { includeSamples: true })
  const result = value(await evaluate(args[1]))
  await send('ScriptProfiler.stopTracking')
  const { samples } = await done
  const counts = new Map()
  for (const trace of samples?.stackTraces ?? []) {
    const frames = trace.stackFrames
      .map((f) => `${f.name || '(anónima)'} ${(f.url || '').split('/').pop()}:${f.line}`.replace(/;/g, ':'))
      .reverse()
    const key = ['js', ...frames].join(';')
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  writeFileSync(args[0], [...counts].map(([k, n]) => `${k} ${n}`).join('\n') + '\n')
  console.log(JSON.stringify({ result, samples: samples?.stackTraces?.length ?? 0 }))
} else {
  console.error('uso: webkit.mjs eval EXPR | perfil SALIDA EXPR')
  process.exit(2)
}
ws.close()
