package com.deskontrol.motion

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.bluetooth.BluetoothAdapter
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.widget.Toast
import java.util.concurrent.CopyOnWriteArraySet

internal data class PresetMove(
  val id: Int, val address: String, val slot: Int, val height: Double, val fromWidget: Boolean,
)

// All state changes and BLE ownership handoffs run on Android's main thread.
internal object DeskMoveRuntime {
  const val CHANNEL_ID = "desk-preset-moves"
  const val STOP_ACTION = "com.deskontrol.motion.STOP"
  const val REQUEST_ID = "request_id"
  private var nextId = 0
  private var revision = 0
  var request: PresetMove? = null
    private set
  @Volatile var uiLease: Int? = null
    private set
  private var closeUi: (() -> Unit)? = null
  var cancelled = false
    private set
  var cancelMove: (() -> Unit)? = null
  private var height: Double? = null
  private var message: String? = null
  val listeners = CopyOnWriteArraySet<(Map<String, Any?>) -> Unit>()

  fun snapshot(): Map<String, Any?> = mapOf(
    "revision" to revision,
    "active" to (request != null),
    "heightCm" to height,
    "message" to message,
  )

  fun acquireUi(close: () -> Unit): Int? {
    if (request != null || uiLease != null) return null
    closeUi = close
    return (++nextId).also { uiLease = it }
  }

  fun releaseUi(lease: Int) {
    if (uiLease == lease) {
      closeUi = null
      uiLease = null
    }
  }

  fun notificationsAvailable(context: Context): Boolean {
    val manager = context.getSystemService(NotificationManager::class.java)
    return manager.areNotificationsEnabled() && (
      Build.VERSION.SDK_INT < 26 ||
        manager.getNotificationChannel(CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE
      )
  }

  fun start(context: Context, address: String, slot: Int, fromWidget: Boolean = false) {
    check(request == null) { "A preset move is already in progress." }
    require(BluetoothAdapter.checkBluetoothAddress(address)) { "Select a paired desk in Deskontrol." }
    val target = SavedPresets(context).height(address, slot)
    requireNotNull(target) { "Save a height in this preset in Deskontrol." }
    check(Build.VERSION.SDK_INT < 31 ||
      context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED) {
      "Allow Nearby devices in Deskontrol."
    }
    check(notificationsAvailable(context)) { "Allow Deskontrol notifications to use Stop during a preset move." }

    val move = PresetMove(++nextId, address, slot, target, fromWidget)
    request = move
    cancelled = false
    height = null
    message = null
    publish(context, refreshWidgets = true)
    try {
      val intent = Intent(context, DeskMoveService::class.java).putExtra(REQUEST_ID, move.id)
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
      else context.startService(intent)
    } catch (error: RuntimeException) {
      finish(context, move, "Android could not start the preset move.")
      throw IllegalStateException("Android could not start the preset move.", error)
    }
    closeUi?.invoke()
  }

  fun stop(id: Int? = null) {
    val active = request ?: return
    if (id != null && id != active.id) return
    cancelled = true
    cancelMove?.invoke()
  }

  fun reportHeight(context: Context, move: PresetMove, currentHeight: Double) {
    if (request != move || height == currentHeight) return
    height = currentHeight
    publish(context)
  }

  fun finish(context: Context, move: PresetMove, result: String?) {
    if (request != move) return
    request = null
    cancelled = false
    cancelMove = null
    message = result
    publish(context, refreshWidgets = true)
  }

  fun showWidgetError(context: Context, move: PresetMove, message: String?) {
    if (move.fromWidget && message != null) Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
  }

  fun createChannel(context: Context) {
    if (Build.VERSION.SDK_INT >= 26) {
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Desk preset moves", NotificationManager.IMPORTANCE_LOW)
          .apply { lockscreenVisibility = Notification.VISIBILITY_PRIVATE }
      )
    }
  }

  private fun publish(context: Context, refreshWidgets: Boolean = false) {
    revision += 1
    val state = snapshot()
    listeners.forEach { listener -> runCatching { listener(state) } }
    if (refreshWidgets) runCatching { DeskPresetWidget.refresh(context) }
  }
}
