package com.onyx.notes

import android.content.Intent
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File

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

    /**
     * Abre el instalador de Android con la versión nueva, ya descargada por
     * `download_update` (media.rs). Siempre ese archivo, nunca uno que elija
     * la página; Android además exige que lleve la misma firma que Onyx.
     */
    @JavascriptInterface
    fun installUpdate(): Boolean {
      val apk = File(cacheDir, "onyx-update.apk")
      if (!apk.exists()) return false
      val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", apk)
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      runOnUiThread { startActivity(intent) }
      return true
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
