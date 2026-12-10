#!/usr/bin/env node
// Evalúa JavaScript en la página de Onyx que corre en un emulador o teléfono
// conectado por adb (protocolo de DevTools del WebView) y escribe el resultado.
//
//   node scripts/android-eval.mjs 'document.title'
//   ANDROID_SERIAL=emulator-5570 node scripts/android-eval.mjs '({h: innerHeight})'
//
// Necesita `adb` (ANDROID_HOME o ~/Android/Sdk) y la app abierta.
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

const adb = join(process.env.ANDROID_HOME ?? join(homedir(), 'Android/Sdk'), 'platform-tools/adb')
const run = (...args) => execFileSync(adb, args, { encoding: 'utf8' }).trim()
const PORT = 9333

const pid = run('shell', 'pidof', 'com.onyx.notes')
if (!pid) {
  console.error('Onyx no está abierto en el dispositivo')
  process.exit(1)
}
run('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`)

const targets = await (await fetch(`http://localhost:${PORT}/json`)).json()
const page = targets.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve) => ws.addEventListener('open', resolve))
ws.addEventListener('message', (m) => {
  const data = JSON.parse(m.data)
  if (data.id !== 1) return
  const { result, exceptionDetails } = data.result ?? {}
  if (exceptionDetails) {
    console.error(exceptionDetails.exception?.description ?? JSON.stringify(exceptionDetails))
    process.exit(1)
  }
  console.log(typeof result?.value === 'string' ? result.value : JSON.stringify(result?.value, null, 1))
  process.exit(0)
})
ws.send(
  JSON.stringify({
    id: 1,
    method: 'Runtime.evaluate',
    params: { expression: process.argv[2] ?? 'document.title', awaitPromise: true, returnByValue: true, userGesture: true },
  }),
)
