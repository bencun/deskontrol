package com.deskontrol.motion

import android.app.KeyguardManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.widget.RemoteViews
import android.widget.Toast

class DeskPresetWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    ids.forEach { manager.updateAppWidget(it, views(context)) }
  }

  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      DeskMoveRuntime.STOP_ACTION -> DeskMoveRuntime.stop(intent.getIntExtra(DeskMoveRuntime.REQUEST_ID, -1))
      PRESET_ACTION -> {
        if (DeskMoveRuntime.request != null ||
            context.getSystemService(KeyguardManager::class.java).isDeviceLocked) return
        val slot = intent.getIntExtra(SLOT, -1)
        val address = SavedPresets(context).lastDesk ?: return
        try {
          DeskMoveRuntime.start(context, address, slot, fromWidget = true)
        } catch (error: IllegalArgumentException) {
          Toast.makeText(context, error.message, Toast.LENGTH_SHORT).show()
        } catch (error: IllegalStateException) {
          Toast.makeText(context, error.message, Toast.LENGTH_SHORT).show()
        }
      }
      else -> super.onReceive(context, intent)
    }
  }

  companion object {
    private const val PRESET_ACTION = "com.deskontrol.motion.PRESET"
    private const val SLOT = "slot"
    private val buttons = intArrayOf(
      R.id.desk_widget_preset_one, R.id.desk_widget_preset_two, R.id.desk_widget_preset_three,
    )
    private const val INTENT_FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT

    fun refresh(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(ComponentName(context, DeskPresetWidget::class.java))
      if (ids.isNotEmpty()) manager.updateAppWidget(ids, views(context))
    }

    fun stopIntent(context: Context, moveId: Int): PendingIntent = PendingIntent.getBroadcast(
      context, moveId, Intent(context, DeskPresetWidget::class.java).setAction(DeskMoveRuntime.STOP_ACTION)
        .putExtra(DeskMoveRuntime.REQUEST_ID, moveId), INTENT_FLAGS,
    )

    fun openIntent(context: Context): PendingIntent? =
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
        PendingIntent.getActivity(context, 11, it, INTENT_FLAGS)
      }

    private fun views(context: Context): RemoteViews {
      val prefs = SavedPresets(context)
      val move = DeskMoveRuntime.request
      if (move != null) {
        return RemoteViews(context.packageName, R.layout.desk_preset_widget_moving).apply {
          val label = context.getString(R.string.profile_moving_to, prefs.profileName(move.slot))
          setTextViewText(R.id.desk_widget_destination, label)
          setOnClickPendingIntent(R.id.desk_widget_stop, stopIntent(context, move.id))
        }
      }

      return RemoteViews(context.packageName, R.layout.desk_preset_widget).apply {
        buttons.forEachIndexed { index, id ->
          val saved = prefs.lastDesk?.let { prefs.height(it, index) }
          val enabled = saved != null
          val label = prefs.profileName(index)
          setTextViewText(id, label)
          setContentDescription(id, label)
          setTextColor(id, Color.parseColor(if (enabled) "#EDF6EC" else "#A3B5A7"))
          setBoolean(id, "setEnabled", enabled)
          val action = if (enabled) PendingIntent.getBroadcast(
            context, index, Intent(context, DeskPresetWidget::class.java).setAction(PRESET_ACTION)
              .putExtra(SLOT, index), INTENT_FLAGS,
          ) else null
          setOnClickPendingIntent(id, action)
        }
      }
    }
  }
}
