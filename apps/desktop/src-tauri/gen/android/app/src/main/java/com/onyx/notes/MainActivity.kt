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
