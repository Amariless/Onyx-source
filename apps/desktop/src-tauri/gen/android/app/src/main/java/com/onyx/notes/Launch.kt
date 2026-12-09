package com.onyx.notes

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.core.content.IntentCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Lo que se le pide a Onyx desde fuera: los atajos del icono, el botón de los
 * ajustes rápidos y «Compartir con Onyx». Se traduce a un JSON que la página
 * recoge (`OnyxAndroid.takeAction()` o el evento `onyx-action`):
 * `{kind: "new" | "today" | "search" | "share", subject?, text?, files?}`.
 * Los archivos compartidos se copian antes a la caché (la página no puede leer
 * URIs `content://`); de ahí los copia al proyecto `ingest_path`.
 */
object Launch {
  const val NEW_PAGE = "com.onyx.notes.NEW_PAGE"
  const val TODAY = "com.onyx.notes.TODAY"
  const val SEARCH = "com.onyx.notes.SEARCH"

  /** null si el intent no pide nada (abrir la app sin más). Copia archivos: fuera del hilo principal. */
  fun read(ctx: Context, intent: Intent?): String? {
    val out = JSONObject()
    when (intent?.action) {
      NEW_PAGE -> out.put("kind", "new")
      TODAY -> out.put("kind", "today")
      SEARCH -> out.put("kind", "search")
      Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
        out.put("kind", "share")
        intent.getStringExtra(Intent.EXTRA_SUBJECT)?.takeIf { it.isNotBlank() }?.let { out.put("subject", it) }
        intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.takeIf { it.isNotBlank() }?.let { out.put("text", it) }
        val uris: List<Uri> =
          if (intent.action == Intent.ACTION_SEND) listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
          else IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) ?: emptyList()
        val files = JSONArray()
        val dir = File(ctx.cacheDir, "shared").apply { deleteRecursively(); mkdirs() }
        uris.forEachIndexed { i, uri -> copy(ctx, uri, dir, i)?.let { files.put(it.absolutePath) } }
        if (files.length() > 0) out.put("files", files)
        if (!out.has("text") && !out.has("files")) return null
      }
      else -> return null
    }
    return out.toString()
  }

  private fun copy(ctx: Context, uri: Uri, dir: File, index: Int): File? {
    return try {
      val name = displayName(ctx, uri)?.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_")?.takeIf { it.isNotBlank() }
        ?: "compartido-${index + 1}"
      val dest = File(dir, name)
      val input = ctx.contentResolver.openInputStream(uri) ?: return null
      input.use { i -> dest.outputStream().use { i.copyTo(it) } }
      dest
    } catch (_: Exception) {
      null
    }
  }

  private fun displayName(ctx: Context, uri: Uri): String? =
    ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
      if (c.moveToFirst()) c.getString(0) else null
    } ?: uri.lastPathSegment
}
