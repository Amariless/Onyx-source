/*
 * ¿El webview del sistema es demasiado antiguo para Onyx? Va antes que la
 * app y en JavaScript antiguo (ES5) para poder ejecutarse en cualquiera:
 * si la app no llegara ni a arrancar, al menos queda dicho qué actualizar.
 *  - Sin lo que la app usa de JavaScript (≈ Chrome 97 / Safari 15.4): no arranca
 *    y se explica por qué (window.__onyxTooOld).
 *  - Sin color-mix() en CSS (≈ Chrome 111 / Safari 16.2): arranca, pero con
 *    colores de menos; un aviso que se puede cerrar.
 */
(function () {
  var ua = navigator.userAgent || ''
  var en = !/^es\b/i.test(navigator.language || 'es')
  var android = /Android/i.test(ua)
  var windows = /Windows/i.test(ua)

  var js = typeof Array.prototype.findLast === 'function' && typeof Object.hasOwn === 'function' && typeof Array.prototype.at === 'function'
  var css = false
  try {
    css = !!(window.CSS && CSS.supports && CSS.supports('color', 'color-mix(in srgb, red, blue)'))
  } catch (e) {
    css = false
  }
  if (js && css) return

  var how = android
    ? en
      ? 'Update “Android System WebView” (or Chrome) from Google Play, then open Onyx again.'
      : 'Actualiza «Android System WebView» (o Chrome) desde Google Play y vuelve a abrir Onyx.'
    : windows
      ? en
        ? 'Update Microsoft Edge WebView2 (Windows Update, or microsoft.com/edge/webview2), then open Onyx again.'
        : 'Actualiza Microsoft Edge WebView2 (Windows Update, o microsoft.com/edge/webview2) y vuelve a abrir Onyx.'
      : en
        ? 'Update Onyx (or your system’s WebKitGTK), then open it again.'
        : 'Actualiza Onyx (o el WebKitGTK del sistema) y vuelve a abrirlo.'

  function box(text, sub, closable) {
    var el = document.createElement('div')
    el.setAttribute('role', 'alert')
    el.style.cssText = closable
      ? 'position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;padding:12px 14px;border-radius:10px;background:#2b2b30;color:#f2f2f2;font:14px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);display:flex;gap:12px;align-items:flex-start'
      : 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:99999;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:10px;padding:24px;text-align:center;background:#1c1c20;color:#f2f2f2;font:15px/1.5 system-ui,sans-serif'
    var body = document.createElement('div')
    var strong = document.createElement('strong')
    strong.textContent = text
    var p = document.createElement('div')
    p.style.cssText = 'opacity:.8;max-width:34em'
    p.textContent = sub
    body.appendChild(strong)
    body.appendChild(p)
    el.appendChild(body)
    if (closable) {
      var x = document.createElement('button')
      x.type = 'button'
      x.textContent = '×'
      x.setAttribute('aria-label', en ? 'Close' : 'Cerrar')
      x.style.cssText = 'margin-left:auto;background:none;border:0;color:inherit;font-size:20px;line-height:1;cursor:pointer;padding:0 4px'
      x.onclick = function () {
        el.parentNode && el.parentNode.removeChild(el)
      }
      el.appendChild(x)
    }
    document.body.appendChild(el)
  }

  function show() {
    if (!js) {
      window.__onyxTooOld = true
      box(en ? 'This system’s web view is too old for Onyx' : 'El visor web de este sistema es demasiado antiguo para Onyx', how, false)
    } else {
      box(en ? 'Some colours may look wrong' : 'Puede que algunos colores no se vean bien', how, true)
    }
  }
  if (document.body) show()
  else document.addEventListener('DOMContentLoaded', show)
})()
