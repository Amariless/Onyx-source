package com.onyx.notes

import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.roundToInt

/**
 * Android 15+ obliga a dibujar de borde a borde: la app queda debajo de la
 * barra de estado, la cámara frontal y la barra de navegación. El webview no
 * siempre da `env(safe-area-inset-*)`, así que aquí se miden esas zonas y la
 * página las lee (`window.OnyxAndroid.insets()`, y el evento `onyx-insets`
 * cuando cambian, p. ej. al girar el teléfono). Los iconos de la barra de
 * estado siguen al tema de la app (`setLightBars`).
 */
class MainActivity : TauriActivity() {
  @Volatile private var insetsJson = """{"top":0,"right":0,"bottom":0,"left":0,"keyboard":0}"""
  private var web: WebView? = null
  @Volatile private var installOnLeave = false
  /** Lo que se pidió al abrir (atajo, compartir…) y la página aún no recogió (ver Launch.kt) */
  @Volatile private var pendingAction: String? = null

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
    // al recrearse (girar, tema) el intent es el mismo de antes: no se repite
    if (savedInstanceState == null) handle(intent)
    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, insets ->
      val zone = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      // El teclado: de borde a borde `adjustResize` ya no encoge nada y el
      // webview (antes de Chrome 139) tampoco se entera, así que el teclado
      // tapaba diálogos y menús. Se encoge aquí la vista, como antes, y al
      // webview le llega el teclado a cero para que no lo descuente otra vez.
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      val content = findViewById<View>(android.R.id.content)
      if (content != null && content.paddingBottom != keyboard) content.setPadding(0, 0, 0, keyboard)
      val d = resources.displayMetrics.density
      // con el teclado fuera, la barra de navegación queda debajo de él
      val bottom = if (keyboard > 0) 0 else zone.bottom
      val json = """{"top":${zone.top / d},"right":${zone.right / d},"bottom":${bottom / d},"left":${zone.left / d},"keyboard":${keyboard / d}}"""
      if (json != insetsJson) {
        insetsJson = json
        web?.post {
          web?.evaluateJavascript("window.dispatchEvent(new CustomEvent('onyx-insets',{detail:$json}))", null)
        }
      }
      val rest = WindowInsetsCompat.Builder(insets).setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build()
      ViewCompat.onApplyWindowInsets(view, rest)
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handle(intent)
  }

  /** Lee el intent (copiando archivos compartidos fuera del hilo principal) y avisa a la página. */
  private fun handle(intent: Intent?) {
    Thread {
      val action = Launch.read(this, intent) ?: return@Thread
      pendingAction = action
      web?.post {
        web?.evaluateJavascript("window.dispatchEvent(new CustomEvent('onyx-action'))", null)
      }
    }.start()
  }

  override fun onWebViewCreate(webView: WebView) {
    web = webView
    webView.addJavascriptInterface(Bridge(), "OnyxAndroid")
    followFontScale(resources.configuration)
  }

  /**
   * La actividad atiende ella misma los cambios de configuración (ver el
   * manifiesto): el tamaño de letra del sistema se le pasa aquí al webview.
   */
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    followFontScale(newConfig)
  }

  private fun followFontScale(config: Configuration) {
    web?.settings?.textZoom = (config.fontScale * 100).roundToInt()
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

    /** Lo pedido desde fuera (JSON de Launch.kt), una sola vez; "" si no hay nada. */
    @JavascriptInterface
    fun takeAction(): String {
      val action = pendingAction ?: return ""
      pendingAction = null
      return action
    }

    /**
     * Vibración corta del sistema, como en las apps nativas (al abrir un menú
     * con una pulsación larga…). Sigue los ajustes de vibración del teléfono.
     */
    @JavascriptInterface
    fun haptic(kind: String) {
      val effect = if (kind == "tick") HapticFeedbackConstants.CLOCK_TICK else HapticFeedbackConstants.LONG_PRESS
      web?.post { web?.performHapticFeedback(effect) }
    }

    /**
     * Atrás sin nada a lo que volver: la app pasa al fondo, como cualquier
     * app de Android desde la 12, en vez de cerrarse. Al volver se abre al
     * instante y donde estaba.
     */
    @JavascriptInterface
    fun toBackground() {
      runOnUiThread { moveTaskToBack(true) }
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
