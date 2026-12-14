package app.stockbot

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews

class QuickScanWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, widgetIds: IntArray) {
    val launch = Intent(Intent.ACTION_VIEW, Uri.parse("stockbot://quick-scan"), context, MainActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val tap = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE)
    val views = RemoteViews(context.packageName, R.layout.stockbot_quick_scan_widget)
    views.setOnClickPendingIntent(R.id.stockbot_quick_scan_button, tap)
    manager.updateAppWidget(widgetIds, views)
  }
}
