/**
 * Entorno de ejecución de un plugin dentro de su Web Worker: sin DOM, sin red
 * (la CSP lo impide) y sin acceso directo al vault. Todo pasa por mensajes a
 * la app, que comprueba los permisos del manifiesto.
 *
 * La API imita la de Obsidian (`require('obsidian')` → `Plugin`, `Notice`…)
 * para que portar un plugin sencillo sea cambiar poco o nada.
 */
const RUNTIME = String.raw`'use strict';
const __pending = new Map();
let __seq = 0;
const __call = (method, ...args) =>
  new Promise((resolve, reject) => {
    const id = ++__seq;
    __pending.set(id, { resolve, reject });
    postMessage({ type: 'call', id, method, args });
  });
const __commands = new Map();
const __blocks = new Map();
let __plugin = null;
const __errText = (e) => String((e && e.message) || e);

class Notice {
  constructor(message, timeout) {
    postMessage({ type: 'notice', text: String(message), timeout: timeout ?? 4000 });
  }
  setMessage(m) { postMessage({ type: 'notice', text: String(m) }); return this; }
  hide() {}
}

/** Mini-DOM para los procesadores de bloques (el "el" de Obsidian). */
class OnyxEl {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.children = []; this.text = null; this.html = null; }
  setAttr(k, v) { this.attrs[k] = String(v); return this; }
  addClass(...c) { this.attrs.class = [this.attrs.class, ...c].filter(Boolean).join(' '); return this; }
  setText(t) { this.children = []; this.html = null; this.text = String(t); return this; }
  set textContent(t) { this.setText(t); }
  set innerText(t) { this.setText(t); }
  set innerHTML(h) { this.children = []; this.text = null; this.html = String(h); }
  empty() { this.children = []; this.text = null; this.html = null; }
  createEl(tag, o = {}) {
    const el = new OnyxEl(tag);
    if (o.text != null) el.setText(o.text);
    if (o.cls) el.addClass(...[].concat(o.cls));
    if (o.attr) for (const k in o.attr) el.setAttr(k, o.attr[k]);
    if (o.href) el.setAttr('href', o.href);
    this.children.push(el);
    return el;
  }
  createDiv(o) { return this.createEl('div', typeof o === 'string' ? { cls: o } : o || {}); }
  createSpan(o) { return this.createEl('span', typeof o === 'string' ? { cls: o } : o || {}); }
  appendText(t) { const n = new OnyxEl('#text'); n.text = String(t); this.children.push(n); }
  toHTML() {
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    if (this.tag === '#text') return esc(this.text);
    const attrs = Object.entries(this.attrs).map(([k, v]) => ' ' + k + '="' + esc(v) + '"').join('');
    const inner = this.html != null ? this.html : (this.text != null ? esc(this.text) : '') + this.children.map((c) => c.toHTML()).join('');
    return this.tag === '#root' ? inner : '<' + this.tag + attrs + '>' + inner + '</' + this.tag + '>';
  }
}

const __path = (f) => (typeof f === 'string' ? f : f && f.path);
const app = {
  vault: {
    getMarkdownFiles: () => __call('vault.list'),
    read: (file) => __call('vault.read', __path(file)),
    cachedRead: (file) => __call('vault.read', __path(file)),
    modify: (file, text) => __call('vault.modify', __path(file), String(text)),
    create: (path, text) => __call('vault.create', String(path), String(text ?? '')),
  },
  workspace: {
    getActiveFile: () => __call('workspace.active'),
    openLinkText: (link) => __call('workspace.open', String(link)),
  },
};

class Plugin {
  constructor(_app, manifest) { this.app = app; this.manifest = manifest; }
  onload() {}
  onunload() {}
  addCommand(cmd) {
    __commands.set(cmd.id, cmd);
    postMessage({ type: 'register', kind: 'command', id: String(cmd.id), name: String(cmd.name ?? cmd.id) });
    return cmd;
  }
  registerMarkdownCodeBlockProcessor(lang, fn) {
    __blocks.set(lang, fn);
    postMessage({ type: 'register', kind: 'block', lang: String(lang) });
  }
  loadData() { return __call('data.load'); }
  saveData(data) { return __call('data.save', data); }
  addStatusBarItem() {
    const id = ++__seq;
    return {
      setText: (t) => postMessage({ type: 'status', id, text: String(t) }),
      remove: () => postMessage({ type: 'status', id, text: null }),
    };
  }
  registerEvent() {}
  registerInterval(id) { return id; }
  register() {}
  addSettingTab() {}
  addRibbonIcon() { return { remove() {} }; }
}

const __api = { Plugin, Notice, PluginSettingTab: class {}, Modal: class { open() {} close() {} }, MarkdownRenderChild: class {} };
const __onyxRequire = (name) => {
  if (name === 'obsidian' || name === 'onyx') return __api;
  throw new Error('módulo no disponible en los plugins de Onyx: ' + name);
};
const __onyxModule = { exports: {} };

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'result') {
    const p = __pending.get(m.id);
    if (!p) return;
    __pending.delete(m.id);
    m.error ? p.reject(new Error(m.error)) : p.resolve(m.value);
  } else if (m.type === 'command') {
    const c = __commands.get(m.id);
    try { await (c.callback ? c.callback() : c.editorCallback && c.editorCallback()); }
    catch (err) { postMessage({ type: 'error', message: __errText(err) }); }
  } else if (m.type === 'block') {
    const fn = __blocks.get(m.lang);
    const root = new OnyxEl('#root');
    try {
      const out = await fn(m.source, root, { sourcePath: m.path });
      postMessage({ type: 'blockResult', id: m.id, html: typeof out === 'string' ? out : root.toHTML() });
    } catch (err) {
      postMessage({ type: 'blockResult', id: m.id, error: __errText(err) });
    }
  } else if (m.type === 'unload') {
    try { await (__plugin && __plugin.onunload()); } catch {}
    close();
  }
};

function __onyxStart(manifest) {
  const exported = __onyxModule.exports;
  const Klass = exported && (exported.default || exported);
  if (typeof Klass !== 'function') {
    postMessage({ type: 'error', message: 'main.js debe exportar una clase que extienda Plugin' });
    return;
  }
  try { __plugin = new Klass(app, manifest); }
  catch (err) { postMessage({ type: 'error', message: __errText(err) }); return; }
  Promise.resolve()
    .then(() => __plugin.onload())
    .then(() => postMessage({ type: 'ready' }), (err) => postMessage({ type: 'error', message: __errText(err) }));
}
`

/** Código completo del worker: entorno + `main.js` del plugin (CommonJS). */
export function workerSource(manifest: object, code: string): string {
  return `${RUNTIME}
;(function (require, module, exports) {
${code}
})(__onyxRequire, __onyxModule, __onyxModule.exports);
__onyxStart(${JSON.stringify(manifest)});
`
}
