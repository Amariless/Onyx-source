package com.onyx.notes

import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Android 15+ obliga a dibujar de borde a borde: la app queda debajo de la
 * barra de estado, la cámara frontal y la barra de navegación. El webview no
 * siempre da `env(safe-area-inset-*)`, así que aquí se miden esas zonas y la
 * página las lee (`window.OnyxAndroid.insets()`, y el evento `onyx-insets`
 * cuando cambian, p. ej. al girar el teléfono). Los iconos de la barra de
 * estado siguen al tema de la app (`setLightBars`).
 */
class MainActivity : TauriActivity() {
  @Volatile private var insetsJson = """{"top":0,"right":0,"bottom":0,"left":0}"""
  private var web: WebView? = null
  @Volatile private var installOnLeave = false

  companion object {
    /** La actividad que se ve ahora (para avisar a la página del estado de la actualización). */
    @Volatile private var current: MainActivity? = null
    @Volatile var visible = false
      private set

    /** Avisa a la página: evento `onyx-update` con `{status, message}`. */
    fun updateStatus(status: String, message: String) {
      val act = current ?: return
      val detail = org.json.JSONObject().put("status", status).put("message", message).toString()
      act.web?.post {
        act.web?.evaluateJavascript("window.dispatchEvent(new CustomEvent('onyx-update',{detail:$detail}))", null)
      }
    }
  }

  override fun onStart() {
    super.onStart()
    current = this
    visible = true
  }

  override fun onStop() {
    visible = false
    // se sale de Onyx: buen momento para instalar sin interrumpir (si no hace falta preguntar)
    if (installOnLeave && SelfUpdate.silent(this)) {
      installOnLeave = false
      SelfUpdate.install(this, quiet = true)
    }
    super.onStop()
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, insets ->
      val zone = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val d = resources.displayMetrics.density
      val json = """{"top":${zone.top / d},"right":${zone.right / d},"bottom":${zone.bottom / d},"left":${zone.left / d}}"""
      if (json != insetsJson) {
        insetsJson = json
        web?.post {
          web?.evaluateJavascript("window.dispatchEvent(new CustomEvent('onyx-insets',{detail:$json}))", null)
        }
      }
      ViewCompat.onApplyWindowInsets(view, insets)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    web = webView
    webView.addJavascriptInterface(Bridge(), "OnyxAndroid")
  }

  inner class Bridge {
    /** Zonas ocupadas por el sistema, en píxeles CSS (JSON). */
    @JavascriptInterface
    fun insets(): String = insetsJson

    /**
     * Instala la versión nueva ya descargada (ver SelfUpdate.kt). Devuelve
     * "permission" si antes hay que dejar que Onyx instale apps (se abre ese
     * ajuste), "started" si empezó y "missing" si no hay nada descargado.
     */
    @JavascriptInterface
    fun installUpdate(): String {
      if (!SelfUpdate.apk(this@MainActivity).exists()) return "missing"
      if (!SelfUpdate.allowed(this@MainActivity)) {
        runOnUiThread { SelfUpdate.askPermission(this@MainActivity) }
        return "permission"
      }
      SelfUpdate.install(this@MainActivity, quiet = false)
      return "started"
    }

    /** ¿Se instalaría sin preguntar? (entonces puede hacerlo sola al salir de la app) */
    @JavascriptInterface
    fun canUpdateSilently(): Boolean = SelfUpdate.silent(this@MainActivity)

    /** Instalar la versión descargada en cuanto el usuario salga de Onyx. */
    @JavascriptInterface
    fun installOnLeave(on: Boolean) {
      installOnLeave = on
    }

    /** Tema claro: iconos oscuros en las barras del sistema (y al revés). */
    @JavascriptInterface
    fun setLightBars(light: Boolean) {
      runOnUiThread {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = light
        controller.isAppearanceLightNavigationBars = light
      }
    }
  }
}
