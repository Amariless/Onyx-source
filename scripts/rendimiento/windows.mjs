// Rendimiento de Onyx en Windows (solo para medir; no va en el paquete). Lo lanza a mano el workflow
// «Rendimiento en Windows»: mismo proyecto inventado y mismas acciones que en Linux, con todos los núcleos y
// con dos, y la tabla en el resumen de la ejecución.
// La app tiene que estar compilada con `--features perfil` (abre el puerto de depuración de WebView2).
// Escribe en %APPDATA%\com.onyx.notes del usuario que lo lanza: por eso solo corre en CI (máquina de usar y tirar).
// Uso: node scripts/rendimiento/windows.mjs <Onyx.exe>
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'

if (!process.env.CI) throw new Error('solo en CI: cambia la configuración de Onyx del usuario que lo lanza')
const exe = process.argv[2]
if (!exe) throw new Error('falta la ruta de Onyx.exe')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PORT = 9334
const work = join(tmpdir(), 'onyx-medir')
const vault = join(work, 'boveda')
const config = join(process.env.APPDATA, 'com.onyx.notes')

// ── Proyecto inventado: 5000 notas, la de 10 MB y la de 13 000 enlaces ──
rmSync(work, { recursive: true, force: true })
mkdirSync(work, { recursive: true })
execFileSync('python', [join(import.meta.dirname, 'proyecto.py'), vault], { stdio: 'inherit' })
execFileSync('git', ['init', '-q', '--bare', join(work, 'remoto.git')])

// ── Procesos (la app y sus msedgewebview2) ──
const powershell = (command) => execFileSync('powershell', ['-NoProfile', '-Command', command], { maxBuffer: 1 << 26 }).toString()
function tree(root) {
  const all = JSON.parse(powershell('Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,KernelModeTime,UserModeTime,PrivatePageCount,WorkingSetSize | ConvertTo-Json -Compress'))
  const ids = new Set([root])
  for (let grew = true; grew; ) {
    grew = false
    for (const p of all) if (ids.has(p.ParentProcessId) && !ids.has(p.ProcessId)) (ids.add(p.ProcessId), (grew = true))
  }
  return all.filter((p) => ids.has(p.ProcessId))
}
const sum = (list, f) => list.reduce((a, p) => a + Number(f(p)), 0)
const memory = (root) => {
  const t = tree(root)
  return `${Math.round(sum(t, (p) => p.PrivatePageCount) / 1048576)} MB privada, ${Math.round(sum(t, (p) => p.WorkingSetSize) / 1048576)} MB en uso, ${t.length} procesos`
}
// % de un núcleo (los tiempos vienen en unidades de 100 ns)
async function cpu(root, seconds) {
  const times = () => new Map(tree(root).map((p) => [p.ProcessId, Number(p.KernelModeTime) + Number(p.UserModeTime)]))
  const a = times()
  const start = Date.now()
  await sleep(seconds * 1000)
  const b = times()
  let used = 0
  for (const [id, v] of b) used += v - (a.get(id) ?? v)
  return `${Math.round((used / 1e5 / ((Date.now() - start) / 1000)) * 10) / 10} % de un núcleo`
}

// ── La página, por el puerto de depuración ──
async function connect(app, output) {
  let url = null
  for (const end = Date.now() + 90_000; Date.now() < end && !url && app.exitCode === null; ) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(3000) })).json()
      url = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl
    } catch {}
    if (!url) await sleep(50)
  }
  if (!url) {
    const why = `la app no abrió el puerto de depuración (código de salida ${app.exitCode ?? 'sigue en marcha'})`
    const report = `## ${why}\n\n\`\`\`\n${output.join('').slice(-6000) || '(sin salida)'}\n\`\`\`\n`
    console.log(report)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
    throw new Error(why)
  }
  const ws = new WebSocket(url)
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)))
  let id = 0
  const waiting = new Map()
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    waiting.get(m.id)?.(m)
    waiting.delete(m.id)
  }
  const run = (expression, ms = 300_000) =>
    new Promise((ok, no) => {
      const n = ++id
      const limit = setTimeout(() => no(new Error(`sin respuesta: ${expression.slice(0, 80)}`)), ms)
      waiting.set(n, (m) => {
        clearTimeout(limit)
        const r = m.result
        r?.exceptionDetails || !r ? no(new Error(r?.exceptionDetails?.exception?.description ?? JSON.stringify(m.error))) : ok(r.result.value)
      })
      ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
    })
  const until = async (expression, ms = 120_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await run(expression).catch(() => false)) return Date.now()
    throw new Error(`sin condición: ${expression}`)
  }
  return { run, until, close: () => ws.close() }
}

// ── Las acciones (las mismas que en Linux) ──
const INVOKE = 'window.__TAURI_INTERNALS__.invoke'
const OPEN = `(name, min) => new Promise((res) => { const t = performance.now();
  [...document.querySelectorAll(".tree .tree-title")].find((e) => e.textContent === name).click();
  const f = () => { const w = document.querySelector(".editor-wrap.is-ready"); const i = document.querySelector(".note-title-input");
    if (w && i && i.value === name && w.querySelector(".ProseMirror").childElementCount >= min)
      requestAnimationFrame(() => requestAnimationFrame(() => res(Math.round(performance.now() - t))));
    else setTimeout(f, 20) }; f() })`
// ms hasta el cuadro siguiente a cada letra
const TYPE = `async (n) => { const ed = document.querySelector(".ProseMirror").editor; ed.commands.focus("end"); const out = [];
  for (let i = 0; i < n; i++) { const before = ed.state.doc.content.size; const t = performance.now(); document.execCommand("insertText", false, "x");
    if (ed.state.doc.content.size === before) ed.view.dispatch(ed.state.tr.insertText("x"));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); out.push(Math.round(performance.now() - t));
    await new Promise((r) => setTimeout(r, 100)) } return out.join(", ") }`
const SEARCH = `async (q) => { const t = performance.now(); const hits = await ${INVOKE}("search_notes", { query: q, limit: 30 }); return Math.round(performance.now() - t) + " ms, " + hits.length + " resultados" }`
const DIALOG = `async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  await new Promise((r) => setTimeout(r, 300)); const input = document.querySelector(".search-dialog input, [role=dialog] input");
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; const t = performance.now();
  for (const q of ["m", "mo", "mon", "mont", "monta", "montañ", "montaña"]) { set.call(input, q); input.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))) }
  await new Promise((r) => setTimeout(r, 400)); const ms = Math.round(performance.now() - t);
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return ms }`
// cuándo aparece y, en sus primeros 5 s, el peor cuadro y los cuadros por segundo
const GRAPH = `async () => { const t = performance.now(); window.dispatchEvent(new KeyboardEvent("keydown", { key: "g", ctrlKey: true, bubbles: true }));
  await new Promise((r) => { const f = () => document.querySelector("canvas") ? r() : setTimeout(f, 20); f() });
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const shown = Math.round(performance.now() - t);
  let last = performance.now(), worst = 0, frames = 0; const end = last + 5000;
  await new Promise((r) => { const f = (n) => { worst = Math.max(worst, n - last); last = n; frames++; n < end ? requestAnimationFrame(f) : r() }; requestAnimationFrame(f) });
  return "aparece en " + shown + " ms; luego " + Math.round(frames / 5) + " cuadros/s, el peor de " + Math.round(worst) + " ms" }`
const SYNC = `async (url) => { const t0 = performance.now(); await ${INVOKE}("sync_init"); await ${INVOKE}("sync_set_remote", { url });
  const t1 = performance.now(); await ${INVOKE}("sync_now"); return "preparar " + Math.round(t1 - t0) + " ms, subir todo " + Math.round(performance.now() - t1) + " ms" }`
const AGAIN = `async () => { const t = performance.now(); await ${INVOKE}("sync_now"); return Math.round(performance.now() - t) + " ms" }`

// ── Una pasada ──
async function measure(cores) {
  const r = {}
  const all = availableParallelism()
  // lo que se lance desde aquí hereda los núcleos de este proceso
  const affinity = (n) => powershell(`(Get-Process -Id ${process.pid}).ProcessorAffinity = [IntPtr]${2 ** n - 1}`)
  if (cores) affinity(cores)
  rmSync(config, { recursive: true, force: true })
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'onyx.json'), JSON.stringify({ vault, recent: [vault] }))
  let app, page
  const launch = async () => {
    const t0 = Date.now()
    const output = []
    app = spawn(exe, [], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ONYX_PERFIL_PUERTO: String(PORT), RUST_BACKTRACE: '1' } })
    for (const s of [app.stdout, app.stderr]) s.on('data', (d) => output.push(String(d)))
    page = await connect(app, output)
    const shown = await page.until("document.querySelectorAll('.tree .tree-title').length > 0")
    const index = await page.until(`${INVOKE}('index_status')`)
    return `árbol ${shown - t0} ms, índice listo ${index - t0} ms`
  }
  const quit = async () => {
    page?.close()
    try {
      execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' })
    } catch {}
    app.stdout.destroy()
    app.stderr.destroy()
    await sleep(3000)
  }
  const step = async (name, action) => {
    try {
      r[name] = await action()
    } catch (e) {
      r[name] = `error: ${String(e.message).slice(0, 200)}`
    }
    console.log(name, '→', r[name])
  }
  try {
    await step('primera vez (cachés de WebView2 vacías)', launch)
    // sin buscar versiones nuevas durante la medida
    await page.run("localStorage.setItem('onyx.updates.mode', 'off')").catch(() => {})
    await quit()
    // arranque en frío: sin el índice del proyecto, y con un temporal viejo de un guardado cortado
    rmSync(join(config, 'vaults'), { recursive: true, force: true })
    const stale = join(vault, 'carpeta 00', '.nota.md.onyx-tmp')
    writeFileSync(stale, 'a medias')
    const old = new Date(Date.now() - 3600_000)
    utimesSync(stale, old, old)
    await step('arranque en frío (sin índice)', launch)
    await step('temporal viejo borrado al abrir', async () => {
      for (let i = 0; i < 100 && existsSync(stale); i++) await sleep(100)
      return existsSync(stale) ? 'error: sigue ahí' : 'sí'
    })
    await quit()
    await step('arranque en caliente', launch)
    await sleep(8000)
    await step('memoria en reposo', () => memory(app.pid))
    await step('reposo con la ventana visible (30 s)', () => cpu(app.pid, 30))
    await step('reposo minimizada (30 s)', async () => {
      await page.run(`${INVOKE}('plugin:window|minimize', { label: 'main' }).then(() => 1)`)
      await sleep(2000)
      const hidden = await page.run('document.hidden')
      return `${await cpu(app.pid, 30)} (document.hidden=${hidden})`
    })
    await page.run(`${INVOKE}('plugin:window|unminimize', { label: 'main' }).then(() => 1)`).catch(() => {})
    await sleep(2000)
    for (const note of ['enorme', 'enlaces']) {
      await step(`abrir ${note}`, async () => `${await page.run(`(${OPEN})('${note}', 50)`)} ms`)
      const file = join(vault, `${note}.md`)
      const m0 = statSync(file).mtimeMs
      await step(`escribir 5 letras en ${note} (ms por letra)`, () => page.run(`(${TYPE})(5)`))
      await step(`  guardado tras la última letra (incluye 700 ms de espera)`, async () => {
        const t = Date.now()
        while (statSync(file).mtimeMs === m0 && Date.now() - t < 60_000) await sleep(50)
        return statSync(file).mtimeMs === m0 ? 'error: no se guardó' : `${Date.now() - t} ms`
      })
      await sleep(1000)
      await step(`memoria con ${note} abierta`, () => memory(app.pid))
    }
    for (const q of ['montaña', 'camino ciudad', 'tag:piedra', 'río*']) await step(`buscar «${q}» (núcleo)`, () => page.run(`(${SEARCH})('${q}')`))
    await step('buscar «montaña» letra a letra en el diálogo (con 400 ms de espera)', async () => `${await page.run(`(${DIALOG})()`)} ms`)
    await step('grafo', () => page.run(`(${GRAPH})()`))
    await step('reposo con el grafo abierto (20 s)', () => cpu(app.pid, 20))
    await step('sincronizar la primera vez', () => page.run(`(${SYNC})(${JSON.stringify(join(work, 'remoto.git'))})`))
    await step('sincronizar con una nota cambiada', async () => {
      const dir = join(vault, 'carpeta 03')
      appendFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith('nota 00300 '))), '\notra línea\n')
      await sleep(1000)
      return page.run(`(${AGAIN})()`)
    })
    await step('reposo con la sincronización puesta (30 s)', () => cpu(app.pid, 30))
    await step('memoria al final', () => memory(app.pid))
  } finally {
    if (app) await quit()
    if (cores) affinity(all)
  }
  return r
}

const runs = [
  [`Todos los núcleos (${availableParallelism()})`, await measure(0)],
  ['2 núcleos', await measure(2)],
]
const names = Object.keys(runs[0][1])
const table = [
  '## Rendimiento de Onyx en Windows (sin gráfica)',
  '',
  `| Medida | ${runs.map((r) => r[0]).join(' | ')} |`,
  `|---|${runs.map(() => '---').join('|')}|`,
  ...names.map((n) => `| ${n} | ${runs.map((r) => String(r[1][n] ?? '')).join(' | ')} |`),
].join('\n')
console.log(`\n${table}`)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`)
if (runs.some((r) => Object.values(r[1]).some((v) => String(v).startsWith('error')))) process.exitCode = 1
