package com.deskontrol.motion

import android.annotation.SuppressLint
import android.app.Notification
import android.app.Service
import android.bluetooth.BluetoothManager
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

class DeskMoveService : Service() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
  private var running: Job? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (running != null) return START_NOT_STICKY

    val move = DeskMoveRuntime.request
    if (move == null || intent?.getIntExtra(DeskMoveRuntime.REQUEST_ID, -1) != move.id) {
      stopSelf()
      return START_NOT_STICKY
    }

    try {
      DeskMoveRuntime.createChannel(this)
      val notice = notification(move.id)
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIFICATION_ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
      } else {
        startForeground(NOTIFICATION_ID, notice)
      }
    } catch (error: RuntimeException) {
      val message = error.message ?: "Android could not start the preset move."
      DeskMoveRuntime.finish(this, move, message)
      stopSelf()
      DeskMoveRuntime.showWidgetError(this, move, message)
      return START_NOT_STICKY
    }

    val job = scope.launch(start = CoroutineStart.LAZY) { moveDesk(move) }
    running = job
    DeskMoveRuntime.cancelMove = { job.cancel() }
    job.start()
    return START_NOT_STICKY
  }

  @SuppressLint("MissingPermission")
  private suspend fun moveDesk(move: PresetMove) {
    val wakeLock = getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Deskontrol:PresetMove")
    var message: String? = null
    try {
      if (DeskMoveRuntime.cancelled) throw CancellationException()
      check(DeskMoveRuntime.notificationsAvailable(this)) { "Enable notifications to use preset moves." }
      wakeLock.acquire(60_000)
      val foregroundReleased = withTimeoutOrNull(5_000) {
        while (DeskMoveRuntime.uiLease != null) delay(50)
        true
      }
      check(foregroundReleased == true) { "Deskontrol could not release its previous Bluetooth connection." }

      val adapter = checkNotNull(getSystemService(BluetoothManager::class.java).adapter) {
        "Bluetooth is unavailable."
      }
      check(adapter.isEnabled) { "Turn on Bluetooth to move the desk." }
      val device = adapter.getRemoteDevice(move.address)
      message = NativePresetMove.execute(DeskGatt(this, device), move.height) {
        DeskMoveRuntime.reportHeight(this, move, it)
      }
    } catch (_: CancellationException) {
      // The motion closes GATT and attempts Stop before cancellation leaves it.
    } catch (error: Exception) {
      message = error.message ?: "The desk could not move to this preset."
    } finally {
      if (wakeLock.isHeld) wakeLock.release()
      running = null
      stopForeground(STOP_FOREGROUND_REMOVE)
      DeskMoveRuntime.finish(this, move, message)
      stopSelf()
      DeskMoveRuntime.showWidgetError(this, move, message)
    }
  }

  @Suppress("DEPRECATION")
  private fun notification(moveId: Int): Notification {
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, DeskMoveRuntime.CHANNEL_ID)
      else Notification.Builder(this).setPriority(Notification.PRIORITY_LOW)
    return builder
      .setSmallIcon(R.drawable.desk_move_notification)
      .setContentTitle("Moving desk")
      .setContentText("Tap Stop to cancel the preset move.")
      .setContentIntent(DeskPresetWidget.openIntent(this))
      .addAction(Notification.Action.Builder(null, getString(R.string.profile_stop), DeskPresetWidget.stopIntent(this, moveId)).build())
      .setOnlyAlertOnce(true)
      .setOngoing(true)
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .build()
  }

  override fun onDestroy() {
    if (scope.isActive) scope.cancel()
    super.onDestroy()
  }

  private companion object {
    const val NOTIFICATION_ID = 6041
  }
}
