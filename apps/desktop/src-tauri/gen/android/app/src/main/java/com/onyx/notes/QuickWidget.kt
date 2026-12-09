package com.onyx.notes

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

/** Widget de la pantalla de inicio: «Nueva página» y «Diario de hoy» (como los de Notesnook). */
class QuickWidget : AppWidgetProvider() {
  override fun onUpdate(ctx: Context, manager: AppWidgetManager, ids: IntArray) {
    val views = RemoteViews(ctx.packageName, R.layout.widget_quick)
    views.setOnClickPendingIntent(R.id.widget_new, open(ctx, Launch.NEW_PAGE, 1))
    views.setOnClickPendingIntent(R.id.widget_today, open(ctx, Launch.TODAY, 2))
    for (id in ids) manager.updateAppWidget(id, views)
  }

  private fun open(ctx: Context, action: String, code: Int): PendingIntent {
    val intent = Intent(ctx, MainActivity::class.java)
      .setAction(action)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return PendingIntent.getActivity(ctx, code, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }
}
