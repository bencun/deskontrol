package com.deskontrol.motion

import android.annotation.SuppressLint
import android.app.Notification
import android.app.Service
import android.bluetooth.BluetoothManager
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

class DeskMoveService : Service() {
  private class ActiveMove(val request: PresetMove, val wakeLock: PowerManager.WakeLock) {
    val deadline = PresetDeadline()
    lateinit var job: Job
    @Volatile var gatt: DeskGatt? = null
    var result: String? = null
  }

  private val main = Handler(Looper.getMainLooper())
  private val bluetooth = Dispatchers.IO.limitedParallelism(1)
  private val scope = CoroutineScope(SupervisorJob() + bluetooth)
  private var running: ActiveMove? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (running != null) return START_NOT_STICKY

    val move = DeskMoveRuntime.request
    if (move == null || intent?.getIntExtra(DeskMoveRuntime.REQUEST_ID, -1) != move.id) {
      stopSelf()
      return START_NOT_STICKY
    }

    val wakeLock = getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Deskontrol:PresetMove")
      .apply { setReferenceCounted(false) }
    val active = ActiveMove(move, wakeLock)
    running = active
    active.job = scope.launch(start = CoroutineStart.LAZY) { moveDesk(active) }
    active.job.invokeOnCompletion { finish(active) }
    active.deadline.start(MOVE_DEADLINE_MS) { finish(active, timedOut = true) }
    DeskMoveRuntime.cancelMove = { active.job.cancel() }

    try {
      DeskMoveRuntime.createChannel(this)
      val notice = notification(move.id)
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIFICATION_ID, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
      } else {
        startForeground(NOTIFICATION_ID, notice)
      }
    } catch (error: RuntimeException) {
      active.result = error.message ?: "Android could not start the preset move."
      active.job.cancel()
      return START_NOT_STICKY
    }

    if (active.deadline.isFinished) {
      runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
    } else if (DeskMoveRuntime.cancelled) {
      active.job.cancel()
    } else {
      active.job.start()
    }
    return START_NOT_STICKY
  }

  @SuppressLint("MissingPermission")
  private suspend fun moveDesk(active: ActiveMove) {
    val move = active.request
    try {
      check(DeskMoveRuntime.notificationsAvailable(this)) { "Enable notifications to use preset moves." }
      active.job.ensureActive()
      active.wakeLock.acquire(MOVE_DEADLINE_MS + 5_000)
      active.job.ensureActive()
      val foregroundReleased = withTimeoutOrNull(5_000) {
        while (DeskMoveRuntime.uiLease != null) delay(50)
        true
      }
      check(foregroundReleased == true) { "Deskontrol could not release its previous Bluetooth connection." }

      val adapter = checkNotNull(getSystemService(BluetoothManager::class.java).adapter) {
        "Bluetooth is unavailable."
      }
      check(adapter.isEnabled) { "Turn on Bluetooth to move the desk." }
      val gatt = DeskGatt(applicationContext, adapter.getRemoteDevice(move.address), bluetooth)
      active.gatt = gatt
      active.job.ensureActive()
      active.result = NativePresetMove.execute(gatt, move.height) { height ->
        main.post { DeskMoveRuntime.reportHeight(this, move, height) }
      }
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      active.result = error.message ?: "The desk could not move to this preset."
    } finally {
      releaseWakeLock(active)
    }
  }

  @SuppressLint("MissingPermission")
  private fun finish(active: ActiveMove, timedOut: Boolean = false) {
    if (!active.deadline.finish()) return
    val result = if (timedOut) "The preset move timed out and was disconnected." else active.result
    if (timedOut) {
      active.job.cancel()
      active.gatt?.detach()?.let { client ->
        // A blocked BLE call cannot hold up the service or wake lock shutdown.
        CoroutineScope(Dispatchers.IO).launch { runCatching { client.close() } }
      }
    }
    releaseWakeLock(active)
    runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
    runCatching { stopSelf() }
    main.post {
      if (running === active) running = null
      DeskMoveRuntime.finish(this, active.request, result)
      DeskMoveRuntime.showWidgetError(this, active.request, result)
    }
  }

  private fun releaseWakeLock(active: ActiveMove) {
    runCatching { if (active.wakeLock.isHeld) active.wakeLock.release() }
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
    scope.cancel()
    super.onDestroy()
  }

  private companion object {
    const val NOTIFICATION_ID = 6041
    const val MOVE_DEADLINE_MS = 60_000L
  }
}
