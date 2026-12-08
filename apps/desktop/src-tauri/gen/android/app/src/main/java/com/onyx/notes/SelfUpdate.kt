package com.onyx.notes

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.File

/**
 * Onyx se actualiza a sí misma con el APK que descargó `download_update`
 * (media.rs), siempre ese archivo de la caché, nunca uno que elija la página.
 *
 * Usa una sesión de PackageInstaller: la primera vez Android pide confirmar
 * (y permiso para instalar apps desde Onyx); desde Android 12, cuando Onyx ya
 * instaló la versión anterior, las siguientes se instalan sin preguntar. Así
 * puede instalarse sola al salir de la app, como Windows al cerrarla.
 * Android además exige que el APK lleve la misma firma que la app instalada.
 */
object SelfUpdate {
  private const val FILE = "onyx-update.apk"

  fun apk(context: Context) = File(context.cacheDir, FILE)

  /** ¿Puede Onyx instalar apps? (Ajustes › Instalar apps desconocidas) */
  fun allowed(context: Context): Boolean =
    Build.VERSION.SDK_INT < 26 || context.packageManager.canRequestPackageInstalls()

  /** ¿Se instalará sin preguntar? Android 12+, con permiso y si Onyx instaló la versión actual. */
  fun silent(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < 31 || !allowed(context)) return false
    return try {
      val info = context.packageManager.getInstallSourceInfo(context.packageName)
      val owner = if (Build.VERSION.SDK_INT >= 34) info.updateOwnerPackageName else null
      info.installingPackageName == context.packageName || owner == context.packageName
    } catch (e: Exception) {
      false
    }
  }

  /** Abre el ajuste para dejar que Onyx instale apps. */
  fun askPermission(context: Context) {
    val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
  }

  /** Instala el APK descargado. `quiet`: sin la app delante, no se pide nada al usuario. */
  fun install(context: Context, quiet: Boolean): Boolean {
    val apk = apk(context)
    if (!apk.exists()) return false
    val app = context.applicationContext
    Thread {
      try {
        val installer = app.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
          setAppPackageName(app.packageName)
          if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
          if (Build.VERSION.SDK_INT >= 34) setRequestUpdateOwnership(true)
        }
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
          session.openWrite("onyx.apk", 0, apk.length()).use { out ->
            apk.inputStream().use { it.copyTo(out) }
            session.fsync(out)
          }
          val intent = Intent(app, UpdateReceiver::class.java).putExtra(UpdateReceiver.QUIET, quiet)
          val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
          session.commit(PendingIntent.getBroadcast(app, id, intent, flags).intentSender)
        }
      } catch (e: Exception) {
        MainActivity.updateStatus("failed", e.message ?: e.toString())
      }
    }.start()
    return true
  }
}

/** Respuesta de Android a la instalación: pedir confirmación, error o (si sale bien) nada: Onyx se reinicia. */
class UpdateReceiver : BroadcastReceiver() {
  companion object {
    const val QUIET = "quiet"
  }

  override fun onReceive(context: Context, intent: Intent) {
    when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        // sin la app delante no se abre nada encima de otra: se preguntará al volver
        if (intent.getBooleanExtra(QUIET, false) || !MainActivity.visible) {
          MainActivity.updateStatus("pending", "")
          return
        }
        @Suppress("DEPRECATION")
        val confirm = (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        else intent.getParcelableExtra(Intent.EXTRA_INTENT)) ?: return
        context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        MainActivity.updateStatus("confirm", "")
      }
      PackageInstaller.STATUS_SUCCESS -> MainActivity.updateStatus("done", "")
      PackageInstaller.STATUS_FAILURE_ABORTED -> MainActivity.updateStatus("cancelled", "")
      else -> MainActivity.updateStatus("failed", intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "error $status")
    }
  }
}
